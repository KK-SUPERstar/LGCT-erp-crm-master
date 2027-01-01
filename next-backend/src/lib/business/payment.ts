/**
 * 收款业务逻辑（原生 pg + 事务 + 原子防超收）。
 * 支持挂销售单（sale）或发票（invoice），金额防超收用单条条件 UPDATE。
 * 2026-11-19：新增 remove（收款冲销），删除收款必须同步回冲单据金额。
 */
import { NextResponse } from 'next/server';
import { allocateNumber } from '@/lib/db/counter';
import { genId, round2 } from '@/lib/db/num';
import { toCents, centsToNumber, subCents } from '@/lib/db/money';
import { resolveTenant } from '@/lib/db/tenant';
import { resolveDocumentCurrency } from '@/lib/db/currency';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { recalcSettlement } from './settlement';
import { runBusinessTransaction, buildBusinessTxMeta, extractIdempotencyKey } from '@/lib/business-integrity/transaction';
import { requestHash } from '@/lib/platform/idempotency';
import { postJournalEntry, postReversalVoucher, ACCOUNTS } from '@/lib/business-integrity/domain-invariants/finance';
import type { Ctx } from '@/lib/http/crudHandler';

export async function create(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const amountCents = toCents(body.amount);
  const amount = centsToNumber(amountCents);
  const { invoice: invoiceId, sale: saleId } = body;

  if (!amount || amount <= 0) return fail('收款金额必须大于 0');
  if (!invoiceId && !saleId) return fail('请指定收款对象（销售单或发票）');

  const rawMode = body.paymentMode;
  let paymentMode = null;
  if (rawMode) {
    const modeId = rawMode && rawMode._id ? rawMode._id : rawMode;
    if (!/^[0-9a-fA-F]{24}$/.test(String(modeId))) return fail('收款方式无效');
    paymentMode = String(modeId);
  }

  const date = body.date || new Date();
  const idemKey = extractIdempotencyKey(ctx.req);

  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'payment',
      action: 'create',
      idempotencyKey: idemKey || null,
      requestHash: requestHash(body),
    }), async (tx, scope) => {
      const last = await tx.query(
        `SELECT "number" FROM "payments" WHERE "tenant_id" = $1 ORDER BY "number" DESC NULLS LAST LIMIT 1`,
        [tenant]
      );
      const number = await allocateNumber('payment', Number(last.rows[0]?.number) || 0);

      if (saleId) {
        const sale = await tx.query(
          `SELECT * FROM "sales" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
          [saleId, tenant]
        );
        const s = sale.rows[0];
        if (!s) throw Object.assign(new Error('未找到该销售单'), { status: 404 });
        if (s.status === 'cancelled') throw Object.assign(new Error('已作废的销售单不能收款'), { status: 400 });
        if ((s.receivableStatus || 'confirmed') !== 'confirmed') {
          throw Object.assign(new Error('该销售单应收尚未经财务确认，请先确认后再收款'), { status: 400 });
        }
        // 整数分比较：不再用「+0.005 容差」这种浮点边界判断
        const outstandingCents = subCents(
          subCents(toCents(s.totalAmount), toCents(s.paidAmount)),
          toCents(s.returnDeducted)
        );
        if (amountCents > outstandingCents) {
          throw Object.assign(new Error(`本单最多可收款 ${centsToNumber(outstandingCents)} 元`), { status: 400 });
        }

        const paymentId = genId();
        const docCurrency = await resolveDocumentCurrency(body, tenant);
        await tx.query(
          `INSERT INTO "payments"
           ("_id","removed","tenant_id","createdBy","number","client","sale","date","amount","paymentMode","currency","exchangeRate","ref","description","updated","created")
           VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now(),now())`,
          [paymentId, tenant, ctx.admin._id, number, body.client || (s.client && s.client._id) || s.client, saleId, date, amount, paymentMode, docCurrency.currency, docCurrency.exchangeRate, body.ref || null, body.description || null]
        );

        // 原子累加 paidAmount（单条 UPDATE + 条件，防超收）
        const upd = await tx.query(
          `UPDATE "sales" SET
             "paidAmount" = COALESCE("paidAmount",0) + $2,
             "payments" = COALESCE("payments",'[]'::jsonb) || to_jsonb($3::text),
             "updated" = now()
           WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $4 AND "status" <> 'cancelled'
             AND COALESCE("paidAmount",0) + $2 <= COALESCE("totalAmount",0) - COALESCE("returnDeducted",0) + 0.005`,
          [saleId, amount, paymentId, tenant]
        );
        if ((upd.rowCount ?? 0) === 0) {
          await tx.query(
            `DELETE FROM "payments" WHERE "_id" = $1 AND "tenant_id" = $2`,
            [paymentId, tenant]
          );
          throw Object.assign(new Error('收款失败：该单可能已被其他收款记录占用，请刷新后重试'), { status: 400 });
        }

        const s2 = (await tx.query(
          `SELECT * FROM "sales" WHERE "_id" = $1 AND "tenant_id" = $2`,
          [saleId, tenant]
        )).rows[0];
        const paidCents = toCents(s2.paidAmount);
        const payableBaseCents = subCents(toCents(s2.totalAmount), toCents(s2.returnDeducted));
        const paymentStatus = paidCents >= payableBaseCents ? 'paid' : paidCents > 0 ? 'partially' : 'unpaid';
        await tx.query(
          `UPDATE "sales" SET "paymentStatus" = $2 WHERE "_id" = $1 AND "tenant_id" = $3`,
          [saleId, paymentStatus, tenant]
        );

        // 自动核销：收款即把「已收款」认领为「已核销」，上限 = min(应收, 已收款)。
        // 台账不再需要人工点「回款核销」，核销流水仍保留用于对账/审计。
        const settledBeforeCents = toCents(s2.settledAmount);
        const autoSettledCents = Math.min(Math.max(0, payableBaseCents), Math.max(0, paidCents));
        const autoSettled = centsToNumber(autoSettledCents);
        if (autoSettledCents > settledBeforeCents) {
          const status = autoSettledCents >= payableBaseCents ? 'settled' : 'partial';
          await tx.query(
            `UPDATE "sales" SET "settledAmount" = $2, "settlementStatus" = $3,
               "settledBy" = $4, "settledAt" = now(), "settledNote" = $5, "updated" = now()
             WHERE "_id" = $1 AND "tenant_id" = $6`,
            [saleId, autoSettled, status, ctx.admin._id, `收款自动核销 #${number}`, tenant]
          );
          await tx.query(
            `INSERT INTO "receivablesettlements"
             ("_id","removed","tenant_id","createdBy","sale","amount","note","date","updated","created")
             VALUES ($1,false,$2,$3,$4,$5,$6,now(),now(),now())`,
            [genId(), tenant, ctx.admin._id, saleId, centsToNumber(autoSettledCents - settledBeforeCents), `收款自动核销 #${number}`]
          );
        }

        // 收款过账复式凭证（FIN-01）：借 银行存款 / 贷 应收账款（B-064 板块二）
        const voucherId = await postJournalEntry(tx, {
          tenantId: tenant,
          sourceType: 'payment',
          sourceId: paymentId,
          date,
          lines: [
            { accountCode: ACCOUNTS.CASH.code, accountName: ACCOUNTS.CASH.name, debit: amount, memo: `收款 #${number}` },
            { accountCode: ACCOUNTS.AR.code, accountName: ACCOUNTS.AR.name, credit: amount, memo: '冲减应收账款' },
          ],
          memo: `收款单 #${number}`,
          createdBy: ctx.admin._id,
        });
        scope.trackVoucher(voucherId);

        const payment = (await tx.query(
          `SELECT * FROM "payments" WHERE "_id" = $1 AND "tenant_id" = $2`,
          [paymentId, tenant]
        )).rows[0];
        return ok({ ...payment, paymentStatus }, '销售单收款成功（已自动核销）');
      }

      // 发票收款
      const inv = await tx.query(
        `SELECT * FROM "invoices" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [invoiceId, tenant]
      );
      const i = inv.rows[0];
      if (!i) throw Object.assign(new Error('未找到该发票'), { status: 404 });
      const maxAmount = round2(Number(i.total) - Number(i.discount) - Number(i.credit));
      if (amount > maxAmount + 0.005) {
        throw Object.assign(new Error(`本单最多可收款 ${maxAmount} 元`), { status: 400 });
      }

      const paymentId = genId();
      const docCurrency = await resolveDocumentCurrency(body, tenant);
      await tx.query(
        `INSERT INTO "payments"
         ("_id","removed","tenant_id","createdBy","number","client","invoice","date","amount","paymentMode","currency","exchangeRate","ref","description","updated","created")
         VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now(),now())`,
        [paymentId, tenant, ctx.admin._id, number, body.client || (i.client && i.client._id) || i.client, invoiceId, date, amount, paymentMode, docCurrency.currency, docCurrency.exchangeRate, body.ref || null, body.description || null]
      );

      // 原子累加 credit + 防超收
      const upd = await tx.query(
        `UPDATE "invoices" SET
           "credit" = COALESCE("credit",0) + $2,
           "payment" = COALESCE("payment",'[]'::jsonb) || to_jsonb($3::text),
           "updated" = now()
         WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $4
           AND COALESCE("credit",0) + $2 <= COALESCE("total",0) - COALESCE("discount",0) + 0.005`,
        [invoiceId, amount, paymentId, tenant]
      );
      if ((upd.rowCount ?? 0) === 0) {
        await tx.query(
          `DELETE FROM "payments" WHERE "_id" = $1 AND "tenant_id" = $2`,
          [paymentId, tenant]
        );
        throw Object.assign(new Error('收款失败，请刷新后重试'), { status: 400 });
      }

      const i2 = (await tx.query(
        `SELECT * FROM "invoices" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [invoiceId, tenant]
      )).rows[0];
      const credit = round2(Number(i2.credit));
      const paymentStatus = round2(Number(i2.total) - Number(i2.discount)) <= credit + 0.005 ? 'paid' : credit > 0 ? 'partially' : 'unpaid';
      await tx.query(
        `UPDATE "invoices" SET "paymentStatus" = $2 WHERE "_id" = $1 AND "tenant_id" = $3`,
        [invoiceId, paymentStatus, tenant]
      );

      // 发票收款过账复式凭证（FIN-01）：借 银行存款 / 贷 应收账款（B-064 板块二）
      const invVoucherId = await postJournalEntry(tx, {
        tenantId: tenant,
        sourceType: 'payment',
        sourceId: paymentId,
        date,
        lines: [
          { accountCode: ACCOUNTS.CASH.code, accountName: ACCOUNTS.CASH.name, debit: amount, memo: `收款 #${number}` },
          { accountCode: ACCOUNTS.AR.code, accountName: ACCOUNTS.AR.name, credit: amount, memo: '冲减应收账款' },
        ],
        memo: `收款单（发票）#${number}`,
        createdBy: ctx.admin._id,
      });
      scope.trackVoucher(invVoucherId);

      const payment = (await tx.query(
        `SELECT * FROM "payments" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [paymentId, tenant]
      )).rows[0];
      return ok(payment, '发票收款成功');
    });
  } catch (err: any) {
    return fail(err.message || '收款失败', err.status || 500);
  }
}

/**
 * 收款冲销（软删）：必须同步回冲销售单 paidAmount / 发票 credit，并重算收款状态。
 * 若该笔钱已被核销，先拒绝——必须先把核销记录冲掉，否则应收账实不符。
 */
export async function remove(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'payment',
      action: `remove:${id}`,
    }), async (tx, scope) => {
      const p = await tx.query(
        `SELECT * FROM "payments" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const pay = p.rows[0];
      if (!pay) throw Object.assign(new Error('未找到该收款记录'), { status: 404 });

      const amount = round2(Number(pay.amount) || 0);
      const saleId = pay.sale && typeof pay.sale === 'string' ? pay.sale : pay.sale?._id;
      const invoiceId = pay.invoice && typeof pay.invoice === 'string' ? pay.invoice : pay.invoice?._id;

      if (saleId) {
        const s = await tx.query(
          `SELECT * FROM "sales" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
          [saleId, tenant]
        );
        const sale = s.rows[0];
        if (!sale) throw Object.assign(new Error('关联销售单不存在或已删除'), { status: 404 });

        const paid = round2(Number(sale.paidAmount) || 0);
        // 自动核销模式下不再阻止删除：删除收款同步回退核销额，负数流水由 recalcSettlement 自动补写

        const newPaid = round2(Math.max(0, paid - amount));
        const due = round2(Number(sale.totalAmount) - Number(sale.returnDeducted || 0));
        const paymentStatus = due <= 0.005 ? 'paid' : newPaid >= due - 0.005 ? 'paid' : newPaid > 0 ? 'partially' : 'unpaid';
        await tx.query(
          `UPDATE "sales" SET "paidAmount" = $2, "paymentStatus" = $3,
             "payments" = COALESCE("payments",'[]'::jsonb) - $4::text, "updated" = now()
           WHERE "_id" = $1 AND "tenant_id" = $5`,
          [saleId, newPaid, paymentStatus, id, tenant]
        );
        // 收款被冲销时回退核销额；负数流水由 recalcSettlement 自动补写（operatorId/note 留痕）
        await recalcSettlement(
          tx,
          saleId,
          {
            operatorId: ctx.admin._id,
            note: `收款冲销回退核销 #${pay.number || ''}`,
          },
          tenant
        );
      } else if (invoiceId) {
        const i = await tx.query(
          `SELECT * FROM "invoices" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
          [invoiceId, tenant]
        );
        const inv = i.rows[0];
        if (!inv) throw Object.assign(new Error('关联发票不存在或已删除'), { status: 404 });
        const credit = round2(Math.max(0, Number(inv.credit) - amount));
        const maxAmount = round2(Number(inv.total) - Number(inv.discount));
        const paymentStatus = maxAmount <= 0.005 ? 'paid' : credit >= maxAmount - 0.005 ? 'paid' : credit > 0 ? 'partially' : 'unpaid';
        await tx.query(
          `UPDATE "invoices" SET "credit" = $2, "paymentStatus" = $3,
             "payment" = COALESCE("payment",'[]'::jsonb) - $4::text, "updated" = now()
           WHERE "_id" = $1 AND "tenant_id" = $5`,
          [invoiceId, credit, paymentStatus, id, tenant]
        );
      }

      // 收款冲销过账反向凭证（FIN-02：已过账凭证只能反向冲销，B-064 板块二）
      const reversed = await postReversalVoucher(
        tx,
        { tenant_id: tenant, source_type: 'payment', source_id: id },
        { createdBy: ctx.admin._id, memo: `收款冲销 #${pay.number || id}` }
      );
      scope.trackVoucher(reversed);

      await tx.query(
        `UPDATE "payments" SET "removed" = true, "updated" = now() WHERE "_id" = $1 AND "tenant_id" = $2`,
        [id, tenant]
      );
      return ok(null, '收款已冲销，已同步回冲单据金额');
    });
  } catch (err: any) {
    return fail(err.message || '收款冲销失败', err.status || 500);
  }
}
