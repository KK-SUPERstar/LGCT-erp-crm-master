/**
 * 报价单业务逻辑：审核状态机 + 转发票（修复旧版 convert 500 断点）。
 *
 * 多租户：报价、发票、编号查询与写入均限定在当前租户。
 */
import { NextResponse } from 'next/server';
import { queryOne, execute, withTransaction } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { allocateNumber } from '@/lib/db/counter';
import { genId, round2, round4 } from '@/lib/db/num';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { lockActiveProductsForReference } from './productReferenceLock';
import type { Ctx } from '@/lib/http/crudHandler';

export async function create(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const { client, items, date, note, validType, validFrom, validTo } = body;
  if (!client) return fail('请选择客户');
  if (!items || !Array.isArray(items) || items.length === 0) return fail('报价明细不能为空');
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);

  const totalAmount = round2(
    (items as any[]).reduce((s, it) => s + round4(Number(it.quantity) || 0) * (Number(it.price) || 0), 0)
  );

  try {
    return await withTransaction(async (tx) => {
      // 引用锁定协议（L-1）引用侧：写入报价前 FOR SHARE 锁定目标商品（与 product.remove 的 FOR UPDATE 互斥）
      const missingProducts = await lockActiveProductsForReference(
        tx,
        tenant,
        (items as any[]).map((it) => it.product)
      );
      if (missingProducts.length) {
        return fail(`商品不存在或已删除，无法引用：${missingProducts.join('、')}`, 400);
      }
      const last = await tx.query(
        `SELECT "number" FROM "quotes" WHERE "tenant_id" = $1 ORDER BY "number" DESC NULLS LAST LIMIT 1`,
        [tenant]
      );
      const number = await allocateNumber('quote', Number(last.rows[0]?.number) || 0);

      const quoteId = genId();
      const itemsJson = (items as any[]).map((it) => ({
        product: it.product || null,
        barcode: it.barcode || '',
        name: it.name || '',
        quantity: round4(Number(it.quantity) || 0),
        price: Number(it.price) || 0,
        amount: round2(round4(Number(it.quantity) || 0) * (Number(it.price) || 0)),
      }));

      await tx.query(
        `INSERT INTO "quotes"
         ("_id","removed","tenant_id","number","client","date","items","totalAmount","validType","validFrom","validTo","status","note","createdBy","submittedAt","updated","created")
         VALUES ($1,false,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,'pending',$11,$12,now(),now(),now())`,
        [quoteId, tenant, number, client, date ? new Date(date) : new Date(), JSON.stringify(itemsJson), totalAmount,
         validType || 'temporary', validFrom ? new Date(validFrom) : new Date(), validTo ? new Date(validTo) : null,
         note?.trim() || null, ctx.admin._id]
      );

      const created = await tx.query(
        `SELECT * FROM "quotes" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [quoteId, tenant]
      );
      return ok(created.rows[0], '报价单创建成功');
    });
  } catch (err: any) {
    return fail(err.message || '创建报价单失败', err.status || 500);
  }
}

export async function review(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const status = body.status === 'rejected' ? 'rejected' : 'approved';
  const touched = await execute(
    `UPDATE "quotes" SET "status" = $2, "reviewedBy" = $3, "reviewedAt" = now(), "reviewNote" = $4, "updated" = now()
     WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $5`,
    [id, status, ctx.admin._id, body.note || null, tenant]
  );
  // TEN-01 语义：跨租户/不存在的报价单一律按不存在处理（404）
  if ((touched ?? 0) === 0) return fail('未找到该报价单', 404);
  const row = await queryOne(
    `SELECT * FROM "quotes" WHERE "_id" = $1 AND "tenant_id" = $2`,
    [id, tenant]
  );
  return ok(row, status === 'approved' ? '报价已通过' : '报价已驳回');
}

export async function convert(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  try {
    return await withTransaction(async (tx) => {
      const r = await tx.query(
        `SELECT * FROM "quotes" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const quote = r.rows[0];
      if (!quote) throw Object.assign(new Error('未找到该报价单'), { status: 404 });
      if (quote.status !== 'approved') throw Object.assign(new Error('仅已通过的报价单可转发票'), { status: 400 });

      // 幂等：同一张报价单重复点击时直接返回已生成的发票，不重复开票
      const existing = await tx.query(
        `SELECT * FROM "invoices"
         WHERE "removed" = false AND "converted"->>'quote' = $1 AND "tenant_id" = $2 LIMIT 1`,
        [id, tenant]
      );
      if (existing.rows[0]) return ok(existing.rows[0], '该报价单已转为发票，已为你打开原发票');

      const items = (quote.items || []).map((it: any) => ({
        itemName: it.name || '',
        quantity: Number(it.quantity) || 0,
        price: Number(it.price) || 0,
        total: round2((Number(it.quantity) || 0) * (Number(it.price) || 0)),
      }));
      const subTotal = round2(items.reduce((s: number, it: any) => s + it.total, 0));

      const last = await tx.query(
        `SELECT "number" FROM "invoices" WHERE "tenant_id" = $1 ORDER BY "number" DESC NULLS LAST LIMIT 1`,
        [tenant]
      );
      const number = await allocateNumber('invoice', Number(last.rows[0]?.number) || 0);
      const invoiceId = genId();

      await tx.query(
        `INSERT INTO "invoices"
         ("_id","removed","tenant_id","createdBy","number","year","date","expiredDate","client","converted","items","taxRate","subTotal","taxTotal","total","currency","credit","discount","payment","paymentStatus","status","updated","created")
         VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,0,$11,0,$11,'NA',0,0,'[]'::jsonb,'unpaid','pending',now(),now())`,
        [invoiceId, tenant, ctx.admin._id, number, new Date().getFullYear(), new Date(), new Date(Date.now() + 30 * 24 * 3600 * 1000), quote.client,
         JSON.stringify({ from: 'quote', quote: id }), JSON.stringify(items), subTotal]
      );

      const invoice = (await tx.query(
        `SELECT * FROM "invoices" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [invoiceId, tenant]
      )).rows[0];
      return ok(invoice, '报价已转换为发票');
    });
  } catch (err: any) {
    return fail(err.message || '转换失败', err.status || 500);
  }
}