/**
 * 报价单业务逻辑：审核状态机 + 转发票（修复旧版 convert 500 断点）。
 */
import { NextResponse } from 'next/server';
import { queryOne, execute, withTransaction } from '@/lib/db/pool';
import { allocateNumber } from '@/lib/db/counter';
import { genId, round2, round4 } from '@/lib/db/num';
import { ok, fail, notFound } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import type { Ctx } from '@/lib/http/crudHandler';

export async function create(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const { client, items, date, note, validType, validFrom, validTo } = body;
  if (!client) return fail('请选择客户');
  if (!items || !Array.isArray(items) || items.length === 0) return fail('报价明细不能为空');

  const totalAmount = round2(
    (items as any[]).reduce((s, it) => s + round4(Number(it.quantity) || 0) * (Number(it.price) || 0), 0)
  );

  try {
    return await withTransaction(async (tx) => {
      const last = await tx.query(`SELECT "number" FROM "quotes" ORDER BY "number" DESC NULLS LAST LIMIT 1`);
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
         ("_id","removed","number","client","date","items","totalAmount","validType","validFrom","validTo","status","note","createdBy","submittedAt","updated","created")
         VALUES ($1,false,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,'pending',$10,$11,now(),now(),now())`,
        [quoteId, number, client, date ? new Date(date) : new Date(), JSON.stringify(itemsJson), totalAmount,
         validType || 'temporary', validFrom ? new Date(validFrom) : new Date(), validTo ? new Date(validTo) : null,
         note?.trim() || null, ctx.admin._id]
      );

      const created = await tx.query(`SELECT * FROM "quotes" WHERE "_id" = $1`, [quoteId]);
      return ok(created.rows[0], '报价单创建成功');
    });
  } catch (err: any) {
    return fail(err.message || '创建报价单失败', err.status || 500);
  }
}

export async function review(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const status = body.status === 'rejected' ? 'rejected' : 'approved';
  await execute(
    `UPDATE "quotes" SET "status" = $2, "reviewedBy" = $3, "reviewedAt" = now(), "reviewNote" = $4, "updated" = now()
     WHERE "_id" = $1 AND "removed" = false`,
    [id, status, ctx.admin._id, body.note || null]
  );
  const row = await queryOne(`SELECT * FROM "quotes" WHERE "_id" = $1`, [id]);
  return ok(row, status === 'approved' ? '报价已通过' : '报价已驳回');
}

export async function convert(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  try {
    return await withTransaction(async (tx) => {
      const r = await tx.query(`SELECT * FROM "quotes" WHERE "_id" = $1 AND "removed" = false LIMIT 1 FOR UPDATE`, [id]);
      const quote = r.rows[0];
      if (!quote) throw Object.assign(new Error('未找到该报价单'), { status: 404 });
      if (quote.status !== 'approved') throw Object.assign(new Error('仅已通过的报价单可转发票'), { status: 400 });

      // 幂等：同一张报价单重复点击时直接返回已生成的发票，不重复开票
      const existing = await tx.query(
        `SELECT * FROM "invoices" WHERE "removed" = false AND "converted"->>'quote' = $1 LIMIT 1`,
        [id]
      );
      if (existing.rows[0]) return ok(existing.rows[0], '该报价单已转为发票，已为你打开原发票');

      const items = (quote.items || []).map((it: any) => ({
        itemName: it.name || '',
        quantity: Number(it.quantity) || 0,
        price: Number(it.price) || 0,
        total: round2((Number(it.quantity) || 0) * (Number(it.price) || 0)),
      }));
      const subTotal = round2(items.reduce((s: number, it: any) => s + it.total, 0));

      const last = await tx.query(`SELECT "number" FROM "invoices" ORDER BY "number" DESC NULLS LAST LIMIT 1`);
      const number = await allocateNumber('invoice', Number(last.rows[0]?.number) || 0);
      const invoiceId = genId();

      await tx.query(
        `INSERT INTO "invoices"
         ("_id","removed","createdBy","number","year","date","expiredDate","client","converted","items","taxRate","subTotal","taxTotal","total","currency","credit","discount","payment","paymentStatus","status","updated","created")
         VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,0,$10,0,$10,'NA',0,0,'[]'::jsonb,'unpaid','pending',now(),now())`,
        [invoiceId, ctx.admin._id, number, new Date().getFullYear(), new Date(), new Date(Date.now() + 30 * 24 * 3600 * 1000), quote.client,
         JSON.stringify({ from: 'quote', quote: id }), JSON.stringify(items), subTotal]
      );

      const invoice = (await tx.query(`SELECT * FROM "invoices" WHERE "_id" = $1`, [invoiceId])).rows[0];
      return ok(invoice, '报价已转换为发票');
    });
  } catch (err: any) {
    return fail(err.message || '转换失败', err.status || 500);
  }
}
