/**
 * 定价：批量保存零售价 / 调价（写 pricechange 历史）。
 */
import { NextResponse } from 'next/server';
import { query, queryOne, execute } from '@/lib/db/pool';
import { genId, round2 } from '@/lib/db/num';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import type { Ctx } from '@/lib/http/crudHandler';

export async function save(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const products: any[] = body.products || body.items || [];
  for (const p of products) {
    if (!p._id && !p.product) continue;
    const id = p._id || p.product;
    await execute(
      `UPDATE "products" SET "retailPrice" = $2, "unitPrice" = $2, "updated" = now() WHERE "_id" = $1 AND "removed" = false`,
      [id, round2(p.retailPrice ?? p.price)]
    );
  }
  return ok(null, '定价已保存');
}

export async function adjust(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const { product, oldPrice, newPrice, reason } = body;
  if (!product) return fail('请选择商品');
  const pid = product && product._id ? product._id : product;

  const old = await queryOne(`SELECT "retailPrice", "name" FROM "products" WHERE "_id" = $1`, [pid]);
  const oldVal = oldPrice !== undefined ? round2(oldPrice) : round2(old?.retailPrice);

  await execute(
    `UPDATE "products" SET "retailPrice" = $2, "unitPrice" = $2, "updated" = now() WHERE "_id" = $1 AND "removed" = false`,
    [pid, round2(newPrice)]
  );

  // 调价历史写入 pricechanges（列名对齐旧模型 PriceChange）
  await execute(
    `INSERT INTO "pricechanges" ("_id","removed","product","productName","field","oldValue","newValue","source","reason","operator","updated","created")
     VALUES ($1,false,$2,$3,'retailPrice',$4,$5,'adjust',$6,$7,now(),now())`,
    [genId(), pid, old?.name || null, oldVal, round2(newPrice), reason || null, ctx.admin._id]
  );

  return ok(null, '调价成功');
}
