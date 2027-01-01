/**
 * 总账过账与财务不变量（FIN-01 / FIN-02 / FIN-03）。
 *
 * 当前 ERP 原来只有财务统计、没有复式凭证；这里补建最小但真实的总账模型：
 *   fin_accounting_periods / fin_vouchers / fin_voucher_lines
 * 数据库迁移 006 同时建立触发器兜底，业务代码不能绕过借贷平衡与关账限制。
 */
import type { PoolClient } from 'pg';
import { genId, round2 } from '@/lib/db/num';
import { BusinessIntegrityError } from '../types';

export const ACCOUNTS = {
  CASH: { code: '1002', name: '银行存款' },
  AR: { code: '1122', name: '应收账款' },
  INVENTORY: { code: '1405', name: '库存商品' },
  AP: { code: '2202', name: '应付账款' },
  REVENUE: { code: '6001', name: '主营业务收入' },
  COGS: { code: '6401', name: '主营业务成本' },
} as const;

export interface JournalLine {
  accountCode: string;
  accountName?: string;
  debit?: number;
  credit?: number;
  memo?: string;
}

export interface PostJournalInput {
  tenantId: string;
  sourceType: string;
  sourceId: string;
  date: Date | string;
  lines: JournalLine[];
  memo?: string;
  createdBy?: string | null;
}

function toDateOnly(date: Date | string): { dateOnly: string; period: string } {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) throw new BusinessIntegrityError('凭证日期无效', { status: 400, invariantCode: 'FIN-01' });
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return { dateOnly: `${y}-${m}-${day}`, period: `${y}-${m}` };
}

export function validateJournalLines(lines: JournalLine[]): { debit: number; credit: number } {
  if (!Array.isArray(lines) || lines.length < 2) {
    throw new BusinessIntegrityError('会计凭证至少需要两条分录', { status: 400, invariantCode: 'FIN-01' });
  }
  let debit = 0;
  let credit = 0;
  for (const line of lines) {
    const d = round2(Number(line.debit) || 0);
    const c = round2(Number(line.credit) || 0);
    if (d < 0 || c < 0) throw new BusinessIntegrityError('分录金额不能为负', { status: 400, invariantCode: 'FIN-01' });
    if (d === 0 && c === 0) throw new BusinessIntegrityError('分录借贷金额不能同时为 0', { status: 400, invariantCode: 'FIN-01' });
    if (!line.accountCode) throw new BusinessIntegrityError('分录缺少科目', { status: 400, invariantCode: 'FIN-01' });
    debit = round2(debit + d);
    credit = round2(credit + c);
  }
  if (Math.abs(debit - credit) > 0.0001 || debit <= 0) {
    throw new BusinessIntegrityError(`会计凭证借贷不平衡：借 ${debit} / 贷 ${credit}`, {
      status: 400,
      invariantCode: 'FIN-01',
      detail: { debit, credit },
    });
  }
  return { debit, credit };
}

export async function assertPeriodOpen(tx: PoolClient, tenantId: string, period: string): Promise<void> {
  const res = await tx.query(
    `SELECT "status" FROM "fin_accounting_periods" WHERE "tenant_id" = $1 AND "period" = $2 LIMIT 1`,
    [tenantId, period],
  );
  const status = res.rows[0]?.status;
  if (status === 'closed') {
    throw new BusinessIntegrityError(`会计期间 ${period} 已关闭，禁止记账`, {
      status: 409,
      invariantCode: 'FIN-03',
      detail: { tenantId, period },
    });
  }
}

export async function postJournalEntry(tx: PoolClient, input: PostJournalInput): Promise<string | null> {
  const { debit, credit } = validateJournalLines(input.lines);
  const { dateOnly, period } = toDateOnly(input.date);
  await assertPeriodOpen(tx, input.tenantId, period);

  // 同一来源单据的凭证只过账一次（事务回滚时一起回滚，允许重试）
  const existing = await tx.query(
    `SELECT "_id" FROM "fin_vouchers"
      WHERE "tenant_id" = $1 AND "source_type" = $2 AND "source_id" = $3 AND "status" <> 'void' LIMIT 1`,
    [input.tenantId, input.sourceType, input.sourceId],
  );
  if (existing.rows.length) return existing.rows[0]._id;

  const voucherId = genId();
  const voucherNo = `JV-${period.replace('-', '')}-${String(voucherId).slice(-6).toUpperCase()}`;
  await tx.query(
    `INSERT INTO "fin_vouchers"
     ("_id","tenant_id","voucher_no","voucher_date","period","status","source_type","source_id","memo","created_by","created_at","updated_at")
     VALUES ($1,$2,$3,$4::date,$5,'draft',$6,$7,$8,$9,now(),now())`,
    [voucherId, input.tenantId, voucherNo, dateOnly, period, input.sourceType, input.sourceId, input.memo || null, input.createdBy || null],
  );
  let lineNo = 0;
  for (const line of input.lines) {
    lineNo++;
    await tx.query(
      `INSERT INTO "fin_voucher_lines"
       ("_id","voucher_id","tenant_id","line_no","account_code","account_name","debit","credit","memo")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        genId(), voucherId, input.tenantId, lineNo, line.accountCode, line.accountName || '',
        round2(Number(line.debit) || 0), round2(Number(line.credit) || 0), line.memo || null,
      ],
    );
  }
  await tx.query(
    `UPDATE "fin_vouchers" SET "status" = 'posted', "posted_at" = now(), "updated_at" = now() WHERE "_id" = $1`,
    [voucherId],
  );
  // 保留借方/贷方合计到审计细节由触发器与对账再校验
  void debit;
  void credit;
  return voucherId;
}

/** 已过账凭证不可修改；冲销通过方向相反的新凭证实现（FIN-02）。 */
export async function postReversalVoucher(
  tx: PoolClient,
  original: { tenant_id: string; source_type: string; source_id: string },
  opts: { date?: Date | string; createdBy?: string | null; memo?: string } = {},
): Promise<string | null> {
  const orig = await tx.query(
    `SELECT * FROM "fin_vouchers"
      WHERE "tenant_id" = $1 AND "source_type" = $2 AND "source_id" = $3 AND "status" = 'posted' LIMIT 1`,
    [original.tenant_id, original.source_type, original.source_id],
  );
  const voucher = orig.rows[0];
  if (!voucher) return null;
  const linesRes = await tx.query(
    `SELECT * FROM "fin_voucher_lines" WHERE "voucher_id" = $1 ORDER BY "line_no" ASC`,
    [voucher._id],
  );
  if (!linesRes.rows.length) return null;
  return postJournalEntry(tx, {
    tenantId: original.tenant_id,
    sourceType: `${original.source_type}_reversal`,
    sourceId: original.source_id,
    date: opts.date || new Date(),
    memo: opts.memo || `冲销凭证 ${voucher.voucher_no}`,
    createdBy: opts.createdBy || null,
    lines: linesRes.rows.map((l: any) => ({
      accountCode: l.account_code,
      accountName: l.account_name,
      debit: Number(l.credit) || 0,
      credit: Number(l.debit) || 0,
      memo: `冲销 ${voucher.voucher_no}`,
    })),
  });
}

export async function assertVoucherBalanced(tx: PoolClient, voucherIds: string[]): Promise<void> {
  if (!voucherIds.length) return;
  const res = await tx.query(
    `SELECT v."_id", v."voucher_no", v."status",
            COALESCE(SUM(l."debit"),0)::numeric AS "debit",
            COALESCE(SUM(l."credit"),0)::numeric AS "credit"
       FROM "fin_vouchers" v
       LEFT JOIN "fin_voucher_lines" l ON l."voucher_id" = v."_id"
      WHERE v."_id" = ANY($1::varchar[])
      GROUP BY v."_id", v."voucher_no", v."status"
     HAVING COALESCE(SUM(l."debit"),0) <> COALESCE(SUM(l."credit"),0) OR COALESCE(SUM(l."debit"),0) <= 0`,
    [voucherIds],
  );
  if (res.rows.length) {
    throw new BusinessIntegrityError(
      `会计凭证借贷不平衡（FIN-01）：${res.rows.map((r: any) => `${r.voucher_no || r._id} 借=${r.debit} 贷=${r.credit}`).join('；')}`,
      { status: 409, invariantCode: 'FIN-01', detail: { vouchers: res.rows } },
    );
  }
}

/** 业务过账辅助：为销售、采购、收付款生成平衡凭证。 */
export async function postSaleVoucher(tx: PoolClient, opts: { tenantId: string; saleId: string; date: Date | string; totalAmount: number; totalCost: number; createdBy?: string | null }): Promise<string | null> {
  const revenue = round2(Number(opts.totalAmount) || 0);
  const cost = round2(Number(opts.totalCost) || 0);
  if (revenue <= 0 && cost <= 0) return null;
  const lines: JournalLine[] = [];
  if (revenue > 0) {
    lines.push({ accountCode: ACCOUNTS.AR.code, accountName: ACCOUNTS.AR.name, debit: revenue, memo: '确认销售收入及应收' });
    lines.push({ accountCode: ACCOUNTS.REVENUE.code, accountName: ACCOUNTS.REVENUE.name, credit: revenue, memo: '主营业务收入' });
  }
  if (cost > 0) {
    lines.push({ accountCode: ACCOUNTS.COGS.code, accountName: ACCOUNTS.COGS.name, debit: cost, memo: '结转销售成本' });
    lines.push({ accountCode: ACCOUNTS.INVENTORY.code, accountName: ACCOUNTS.INVENTORY.name, credit: cost, memo: '发出库存商品' });
  }
  return postJournalEntry(tx, { tenantId: opts.tenantId, sourceType: 'sale', sourceId: opts.saleId, date: opts.date, lines, memo: '销售出库/收入成本确认', createdBy: opts.createdBy });
}

export async function postPurchaseVoucher(tx: PoolClient, opts: { tenantId: string; purchaseId: string; date: Date | string; totalAmount: number; createdBy?: string | null }): Promise<string | null> {
  const amount = round2(Number(opts.totalAmount) || 0);
  if (amount <= 0) return null;
  return postJournalEntry(tx, {
    tenantId: opts.tenantId,
    sourceType: 'purchase',
    sourceId: opts.purchaseId,
    date: opts.date,
    memo: '采购收货确认存货及应付',
    createdBy: opts.createdBy,
    lines: [
      { accountCode: ACCOUNTS.INVENTORY.code, accountName: ACCOUNTS.INVENTORY.name, debit: amount, memo: '存货入库' },
      { accountCode: ACCOUNTS.AP.code, accountName: ACCOUNTS.AP.name, credit: amount, memo: '应付账款' },
    ],
  });
}

export async function postPurchaseReturnVoucher(tx: PoolClient, opts: { tenantId: string; returnId: string; date: Date | string; totalAmount: number; createdBy?: string | null }): Promise<string | null> {
  const amount = round2(Number(opts.totalAmount) || 0);
  if (amount <= 0) return null;
  return postJournalEntry(tx, {
    tenantId: opts.tenantId,
    sourceType: 'purchasereturn',
    sourceId: opts.returnId,
    date: opts.date,
    memo: '采购退货冲减存货及应付',
    createdBy: opts.createdBy,
    lines: [
      { accountCode: ACCOUNTS.AP.code, accountName: ACCOUNTS.AP.name, debit: amount, memo: '冲减应付账款' },
      { accountCode: ACCOUNTS.INVENTORY.code, accountName: ACCOUNTS.INVENTORY.name, credit: amount, memo: '退货出库冲减存货' },
    ],
  });
}

export async function postSaleReturnCostVoucher(tx: PoolClient, opts: { tenantId: string; returnId: string; date: Date | string; totalCost: number; createdBy?: string | null }): Promise<string | null> {
  const cost = round2(Number(opts.totalCost) || 0);
  if (cost <= 0) return null;
  return postJournalEntry(tx, {
    tenantId: opts.tenantId,
    sourceType: 'salesreturn_cost',
    sourceId: opts.returnId,
    date: opts.date,
    memo: '销售退货回库冲减主营业务成本',
    createdBy: opts.createdBy,
    lines: [
      { accountCode: ACCOUNTS.INVENTORY.code, accountName: ACCOUNTS.INVENTORY.name, debit: cost, memo: '退货回补库存商品' },
      { accountCode: ACCOUNTS.COGS.code, accountName: ACCOUNTS.COGS.name, credit: cost, memo: '冲减主营业务成本' },
    ],
  });
}

export async function postSaleReturnRevenueVoucher(tx: PoolClient, opts: { tenantId: string; returnId: string; date: Date | string; totalAmount: number; createdBy?: string | null }): Promise<string | null> {
  const amount = round2(Number(opts.totalAmount) || 0);
  if (amount <= 0) return null;
  return postJournalEntry(tx, {
    tenantId: opts.tenantId,
    sourceType: 'salesreturn_revenue',
    sourceId: opts.returnId,
    date: opts.date,
    memo: '销售退货冲减销售收入及应收',
    createdBy: opts.createdBy,
    lines: [
      { accountCode: ACCOUNTS.REVENUE.code, accountName: ACCOUNTS.REVENUE.name, debit: amount, memo: '冲减主营业务收入' },
      { accountCode: ACCOUNTS.AR.code, accountName: ACCOUNTS.AR.name, credit: amount, memo: '冲减应收账款' },
    ],
  });
}

export async function postPaymentVoucher(tx: PoolClient, opts: { tenantId: string; paymentId: string; date: Date | string; amount: number; createdBy?: string | null }): Promise<string | null> {
  const amount = round2(Number(opts.amount) || 0);
  if (amount <= 0) return null;
  return postJournalEntry(tx, {
    tenantId: opts.tenantId,
    sourceType: 'payment',
    sourceId: opts.paymentId,
    date: opts.date,
    memo: '销售收款',
    createdBy: opts.createdBy,
    lines: [
      { accountCode: ACCOUNTS.CASH.code, accountName: ACCOUNTS.CASH.name, debit: amount, memo: '收到货款' },
      { accountCode: ACCOUNTS.AR.code, accountName: ACCOUNTS.AR.name, credit: amount, memo: '冲减应收账款' },
    ],
  });
}

export async function postPaymentoutVoucher(tx: PoolClient, opts: { tenantId: string; paymentoutId: string; date: Date | string; amount: number; createdBy?: string | null }): Promise<string | null> {
  const amount = round2(Number(opts.amount) || 0);
  if (amount <= 0) return null;
  return postJournalEntry(tx, {
    tenantId: opts.tenantId,
    sourceType: 'paymentout',
    sourceId: opts.paymentoutId,
    date: opts.date,
    memo: '采购付款',
    createdBy: opts.createdBy,
    lines: [
      { accountCode: ACCOUNTS.AP.code, accountName: ACCOUNTS.AP.name, debit: amount, memo: '冲减应付账款' },
      { accountCode: ACCOUNTS.CASH.code, accountName: ACCOUNTS.CASH.name, credit: amount, memo: '支付供应商货款' },
    ],
  });
}