/**
 * 发票业务逻辑：create / update 时按明细计算 subTotal → taxTotal → total。
 *
 * 计算口径（与前端一致，折扣按百分比）：
 *   subTotal  = Σ(quantity × price)
 *   taxTotal  = subTotal × taxRate / 100
 *   discount  = subTotal × discount% / 100   （存百分比，计算时折算金额）
 *   total     = subTotal + taxTotal − 折扣金额
 *
 * 通用 CRUD 不会算金额，所以发票必须走这里，否则 total 恒为 0。
 */
import { NextResponse } from 'next/server';
import { withTransaction } from '@/lib/db/pool';
import { allocateNumber } from '@/lib/db/counter';
import { genId, round2 } from '@/lib/db/num';
import { resolveTenant } from '@/lib/db/tenant';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { runBusinessTransaction, buildBusinessTxMeta } from '@/lib/business-integrity/transaction';
import { assertDocumentTransition } from '@/lib/business-integrity/domain-invariants/document';
import type { Ctx } from '@/lib/http/crudHandler';

interface InvoiceItem {
  itemName?: string;
  name?: string;
  quantity?: number | string;
  price?: number | string;
}

/** 规范化明细并计算合计 */
function normalizeItems(items: InvoiceItem[]) {
  return (items || []).map((it) => {
    const quantity = Number(it.quantity) || 0;
    const price = Number(it.price) || 0;
    return {
      itemName: it.itemName ?? it.name ?? '',
      quantity,
      price,
      total: round2(quantity * price),
    };
  });
}

/** 明细校验：数量与单价必须为非负有限数字，避免负数明细算出负总额 */
function itemError(items: InvoiceItem[]): string | null {
  for (let i = 0; i < (items || []).length; i++) {
    const it = items[i] || {};
    const q = Number(it.quantity);
    const p = Number(it.price);
    if (!Number.isFinite(q) || q < 0) return `第${i + 1}行 数量无效`;
    if (!Number.isFinite(p) || p < 0) return `第${i + 1}行 单价无效`;
  }
  return null;
}

/** 税率/折扣（百分比）校验：税率不能为负，折扣只能在 0~100 */
function taxDiscountError(taxRateRaw: any, discountRaw: any): string | null {
  const tax = Number(taxRateRaw ?? 0);
  const discount = Number(discountRaw ?? 0);
  if (!Number.isFinite(tax) || tax < 0) return '税率无效';
  if (!Number.isFinite(discount) || discount < 0 || discount > 100) return '折扣无效（应为 0~100 的百分比）';
  return null;
}

const INVOICE_PAY_STATUS = new Set(['unpaid', 'partially', 'paid']);
const INVOICE_STATUS = new Set(['draft', 'pending', 'sent', 'paid', 'overdue', 'cancelled']);

/** 按明细 + 税率 + 折扣百分比计算金额 */
function calcTotals(items: InvoiceItem[], taxRateRaw: any, discountRaw: any) {
  const taxRate = Number(taxRateRaw) || 0;
  const discountPct = Number(discountRaw) || 0;

  const subTotal = round2(
    (items || []).reduce((s, it) => s + (Number(it.quantity) || 0) * (Number(it.price) || 0), 0)
  );
  const taxTotal = round2((subTotal * taxRate) / 100);
  const discountAmount = round2((subTotal * discountPct) / 100);
  const total = round2(subTotal + taxTotal - discountAmount);

  return { subTotal, taxTotal, discountAmount, total, taxRate, discountPct };
}

/** 新建发票 */
export async function create(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const client = body.client;
  const items: InvoiceItem[] = body.items;

  if (!client) return fail('请选择客户');
  if (!Array.isArray(items) || items.length === 0) return fail('发票明细不能为空');

  const itemErr = itemError(items);
  if (itemErr) return fail(itemErr, 400);
  const tdErr = taxDiscountError(body.taxRate, body.discount);
  if (tdErr) return fail(tdErr, 400);

  const { subTotal, taxTotal, total, taxRate, discountPct } = calcTotals(
    items,
    body.taxRate,
    body.discount
  );
  const normalizedItems = normalizeItems(items);

  const date = body.date ? new Date(body.date) : new Date();
  const expiredDate = body.expiredDate ? new Date(body.expiredDate) : null;
  const files = Array.isArray(body.files)
    ? body.files
        .filter((file) => typeof file?.key === 'string' && file.key)
        .map((file) => ({
          key: file.key,
          name: String(file.name || ''),
          size: Number(file.size) || 0,
          type: String(file.type || ''),
        }))
    : [];

  try {
    return await withTransaction(async (tx) => {
      const last = await tx.query(
        `SELECT "number" FROM "invoices" WHERE "tenant_id" = $1 ORDER BY "number" DESC NULLS LAST LIMIT 1`,
        [tenant]
      );
      const number = await allocateNumber('invoice', Number(last.rows[0]?.number) || 0);
      const id = genId();

      await tx.query(
        `INSERT INTO "invoices"
         ("_id","removed","tenant_id","createdBy","number","year","date","expiredDate","client","items","taxRate","subTotal","taxTotal","total","currency","credit","discount","paymentStatus","status","notes","files","updated","created")
         VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,0,$15,'unpaid','draft',$16,$17::jsonb,now(),now())`,
        [
          id,
          tenant,
          ctx.admin._id,
          number,
          date.getFullYear(),
          date,
          expiredDate,
          client,
          JSON.stringify(normalizedItems),
          taxRate,
          subTotal,
          taxTotal,
          total,
          body.currency || 'CNY',
          discountPct,
          body.notes?.trim() || null,
          JSON.stringify(files),
        ]
      );

      const created = await tx.query(
        `SELECT * FROM "invoices" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [id, tenant]
      );
      return ok(created.rows[0], `发票创建成功，合计 ${total}`);
    });
  } catch (err: any) {
    return fail(err.message || '创建发票失败', err.status || 500);
  }
}

/** 更新发票（传了 items 就重算金额） */
export async function update(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);

  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'invoice',
      action: `update:${id}`,
    }), async (tx, scope) => {
      const existing = await tx.query(
        `SELECT * FROM "invoices" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
        [id, tenant]
      );
      if (!existing.rows.length) return fail('未找到该发票', 404);
      const row = existing.rows[0];

      // DOC-01 状态机（B-064 板块二）：状态变更必须走允许的流转路径，同状态放行
      let statusTransition: { from: string; to: string } | null = null;
      if (body.status !== undefined && String(body.status) !== String(row.status || '')) {
        assertDocumentTransition('invoice', row.status, body.status, { invoiceId: id });
        statusTransition = { from: String(row.status || ''), to: String(body.status) };
      }

      const sets: string[] = [];
      const values: any[] = [id];

      const push = (col: string, val: any) => {
        values.push(val);
        sets.push(`"${col}" = $${values.length}`);
      };

      // 明细/税率/折扣三者任一变更，都重算金额
      const nextItems: InvoiceItem[] = Array.isArray(body.items) ? body.items : row.items || [];
      const nextTaxRate = body.taxRate !== undefined ? body.taxRate : row.taxRate;
      const nextDiscount = body.discount !== undefined ? body.discount : row.discount;

      const shouldRecalc =
        Array.isArray(body.items) || body.taxRate !== undefined || body.discount !== undefined;

      if (shouldRecalc) {
        const itemErr = itemError(nextItems);
        if (itemErr) return fail(itemErr, 400);
        const tdErr = taxDiscountError(nextTaxRate, nextDiscount);
        if (tdErr) return fail(tdErr, 400);

        const { subTotal, taxTotal, total } = calcTotals(nextItems, nextTaxRate, nextDiscount);
        push('items', JSON.stringify(normalizeItems(nextItems)));
        push('taxRate', Number(nextTaxRate) || 0);
        push('discount', Number(nextDiscount) || 0);
        push('subTotal', subTotal);
        push('taxTotal', taxTotal);
        push('total', total);
      }

      // 其余可更新字段（不含已处理的金额/明细）
      for (const col of ['client', 'date', 'expiredDate', 'currency', 'notes', 'status', 'paymentStatus']) {
        if (body[col] === undefined) continue;
        if (col === 'status' && !INVOICE_STATUS.has(String(body[col]))) {
          return fail('发票状态无效', 400);
        }
        if (col === 'paymentStatus' && !INVOICE_PAY_STATUS.has(String(body[col]))) {
          return fail('收款状态无效', 400);
        }
        if (col === 'date' || col === 'expiredDate') {
          push(col, body[col] ? new Date(body[col]) : null);
        } else {
          push(col, body[col]);
        }
      }

      // 未触发重算时，允许直接改总额（简单编辑场景）；金额不能为负
      if (!shouldRecalc && body.total !== undefined) {
        const totalNum = Number(body.total);
        if (!Number.isFinite(totalNum) || totalNum < 0) return fail('发票金额不能为负数', 400);
        push('total', round2(totalNum));
      }

      if (sets.length) {
        values.push(new Date());
        sets.push(`"updated" = $${values.length}`);
        values.push(tenant);
        const tenantParam = values.length;
        await tx.query(
          `UPDATE "invoices" SET ${sets.join(', ')}
           WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $${tenantParam}`,
          values
        );
      }

      if (statusTransition) {
        await scope.recordExecution('DOC-01', { invoiceId: id, from: statusTransition.from, to: statusTransition.to });
      }

      const updated = await tx.query(
        `SELECT * FROM "invoices" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [id, tenant]
      );
      return ok(updated.rows[0], '发票更新成功');
    });
  } catch (err: any) {
    return fail(err.message || '更新发票失败', err.status || 500);
  }
}
