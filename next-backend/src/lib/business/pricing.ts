/**
 * 定价：批量保存零售价 / 调价（写 pricechange 历史）。
 *
 * 多租户：商品更新与调价历史均限定在当前租户。
 */
import { NextResponse } from 'next/server';
import { queryOne, execute } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { genId, round2 } from '@/lib/db/num';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import type { Ctx } from '@/lib/http/crudHandler';

export async function save(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const products: any[] = body.products || body.items || [];
  for (const p of products) {
    if (!p._id && !p.product) continue;
    const id = p._id || p.product;
    await execute(
      `UPDATE "products" SET "retailPrice" = $2, "unitPrice" = $2, "updated" = now()
       WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $3`,
      [id, round2(p.retailPrice ?? p.price), tenant]
    );
  }
  return ok(null, '定价已保存');
}

export async function adjust(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const { product, oldPrice, newPrice, reason } = body;
  if (!product) return fail('请选择商品');
  const pid = product && product._id ? product._id : product;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);

  const old = await queryOne(
    `SELECT "retailPrice", "name" FROM "products" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2`,
    [pid, tenant]
  );
  const oldVal = oldPrice !== undefined ? round2(oldPrice) : round2(old?.retailPrice);

  await execute(
    `UPDATE "products" SET "retailPrice" = $2, "unitPrice" = $2, "updated" = now()
     WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $3`,
    [pid, round2(newPrice), tenant]
  );

  // 调价历史写入 pricechanges（列名对齐旧模型 PriceChange）
  await execute(
    `INSERT INTO "pricechanges" ("_id","removed","tenant_id","product","productName","field","oldValue","newValue","source","reason","operator","updated","created")
     VALUES ($1,false,$2,$3,$4,'retailPrice',$5,$6,'adjust',$7,$8,now(),now())`,
    [genId(), tenant, pid, old?.name || null, oldVal, round2(newPrice), reason || null, ctx.admin._id]
  );

  return ok(null, '调价成功');
}