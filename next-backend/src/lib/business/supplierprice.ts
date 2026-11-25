/**
 * 供应商报价审核：通过后把报价落到商品成本价，并写一条调价历史。
 */
import { NextResponse } from 'next/server';
import { query, queryOne, execute } from '@/lib/db/pool';
import { genId, round2 } from '@/lib/db/num';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import type { Ctx } from '@/lib/http/crudHandler';

/**
 * 报价通过后的价格落地（供 review 与审批中心共用，避免两条路径口径不一致）：
 *   - 报价成本价 > 0 → 更新商品 costPrice
 *   - 报价建议零售价 > 0 → 更新商品 retailPrice
 *   - 每次落地都写 pricechanges 历史，可在「调价记录」里追溯
 */
export async function applyApprovedPrice(
  quoteId: string,
  adminId: string,
  tx?: { query: (sql: string, params?: any[]) => Promise<any> }
) {
  // 事务内走同一连接（审批中心调用），否则走连接池（review 直连路径），保证两条路径口径一致
  const run = async (sql: string, params: any[] = []) =>
    tx ? (await tx.query(sql, params)).rows : await query(sql, params);

  const quoteList = await run(
    `SELECT * FROM "supplierprices" WHERE "_id" = $1 AND "removed" = false LIMIT 1`,
    [quoteId]
  );
  const quote: any = quoteList[0];
  if (!quote?.product) return null;

  const productList = await run(
    `SELECT "_id", "name", "costPrice", "retailPrice" FROM "products" WHERE "_id" = $1 AND "removed" = false`,
    [quote.product]
  );
  const product: any = productList[0];
  if (!product) return null;

  const cost = round2(quote.costPrice);
  const retail = round2(quote.retailPrice);
  if (cost <= 0 && retail <= 0) return null;

  const changes: { field: string; oldValue: number; newValue: number }[] = [];
  if (cost > 0 && Math.abs(Number(product.costPrice || 0) - cost) > 0.0001) {
    changes.push({ field: 'costPrice', oldValue: round2(product.costPrice), newValue: cost });
  }
  if (retail > 0 && Math.abs(Number(product.retailPrice || 0) - retail) > 0.0001) {
    changes.push({ field: 'retailPrice', oldValue: round2(product.retailPrice), newValue: retail });
  }
  if (!changes.length) return null;

  const setCost = cost > 0 ? `"costPrice" = ${cost}` : '';
  const setRetail = retail > 0 ? `"retailPrice" = ${retail}, "unitPrice" = ${retail}` : '';
  const sets = [setCost, setRetail].filter(Boolean).join(', ');
  await run(`UPDATE "products" SET ${sets}, "updated" = now() WHERE "_id" = $1`, [product._id]);

  for (const ch of changes) {
    await run(
      `INSERT INTO "pricechanges" ("_id","removed","product","productName","field","oldValue","newValue","source","reason","operator","updated","created")
       VALUES ($1,false,$2,$3,$4,$5,$6,'supplierQuote',$7,$8,now(),now())`,
      [genId(), product._id, product.name || null, ch.field, ch.oldValue, ch.newValue, `供应商报价单 ${quoteId} 审核通过`, adminId]
    );
  }

  return { product: product._id, changes };
}

export async function review(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const status = body.status === 'rejected' ? 'rejected' : 'approved';
  await execute(
    `UPDATE "supplierprices" SET "auditStatus" = $2, "reviewedBy" = $3, "reviewedAt" = now(), "reviewNote" = $4, "updated" = now()
     WHERE "_id" = $1 AND "removed" = false`,
    [id, status, ctx.admin._id, body.note || null]
  );

  const landed = status === 'approved' ? await applyApprovedPrice(id, ctx.admin._id) : null;

  const row = await queryOne(`SELECT * FROM "supplierprices" WHERE "_id" = $1`, [id]);
  const msg =
    status === 'approved'
      ? landed
        ? '报价已通过，商品成本价已更新'
        : '报价已通过'
      : '报价已驳回';
  return ok({ ...row, landed }, msg);
}
