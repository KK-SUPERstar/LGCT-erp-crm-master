/**
 * 供应商报价审核：通过后把报价落到商品成本价，并写一条调价历史。
 *
 * 多租户：报价、商品与调价历史均限定在当前租户；审批中心调用时显式传 tenant。
 */
import { NextResponse } from 'next/server';
import { query, queryOne, execute, withTransaction } from '@/lib/db/pool';
import { resolveTenant, DEFAULT_TENANT } from '@/lib/db/tenant';
import { genId, round2 } from '@/lib/db/num';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { findUnsafeField } from '@/lib/http/inputGuard';
import { lockActiveProductsForReference } from './productReferenceLock';
import type { Ctx } from '@/lib/http/crudHandler';

/** 供应商报价可写字段（与 entities.supplierprice.writable 及表结构对齐，无 date 列） */
const WRITABLE = ['supplier', 'product', 'costPrice', 'retailPrice', 'description', 'auditStatus'];

/**
 * 供应商报价创建（专用事务接口，L-1 引用锁定协议引用侧）：
 * 写入前在事务内 FOR SHARE 锁定商品与供应商（与 product.remove/supplier.remove 的 FOR UPDATE 互斥），
 * 再校验引用存在后写入。历史实现落到通用 handleCreate 会向无 date 列的 supplierprices 注入 date 导致 500。
 */
export async function create(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const body = await json(ctx.req);
  const badField = findUnsafeField(body, WRITABLE);
  if (badField) return fail(`字段 ${badField} 包含不允许的内容（HTML 标签或路径穿越字符）`, 400);
  try {
    return await withTransaction(async (tx) => {
      const missing = await lockActiveProductsForReference(tx, tenant, [body.product]);
      if (body.product && missing.length) return fail('商品不存在或不属于当前租户', 400);
      if (body.supplier) {
        const sup = await tx.query(
          `SELECT "_id" FROM "suppliers" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR SHARE`,
          [body.supplier, tenant]
        );
        if (!sup.rows.length) return fail('供应商不存在或不属于当前租户', 400);
      }
      const data: Record<string, any> = { createdBy: ctx.admin._id };
      for (const key of WRITABLE) {
        if (body[key] !== undefined) data[key] = body[key];
      }
      for (const key of ['costPrice', 'retailPrice']) {
        if (data[key] !== undefined) data[key] = round2(data[key]);
      }
      const id = genId();
      const dataKeys = Object.keys(data);
      const cols = ['_id', 'removed', ...dataKeys];
      const values = [id, false, ...dataKeys.map((k) => data[k]), tenant];
      const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');
      const colSql = cols.map((c) => `"${c}"`).join(', ');
      await tx.query(
        `INSERT INTO "supplierprices" (${colSql}, "tenant_id")
         VALUES (${placeholders})`,
        values
      );
      const row = await tx.query(`SELECT * FROM "supplierprices" WHERE "_id" = $1 AND "tenant_id" = $2`, [id, tenant]);
      return ok(row.rows[0], '创建成功');
    });
  } catch (err: any) {
    return fail(err.message || '创建供应商报价失败', err.status || 500);
  }
}

/**
 * 报价通过后的价格落地（供 review 与审批中心共用，避免两条路径口径不一致）：
 *   - 报价成本价 > 0 → 更新商品 costPrice
 *   - 报价建议零售价 > 0 → 更新商品 retailPrice
 *   - 每次落地都写 pricechanges 历史，可在「调价记录」里追溯
 */
export async function applyApprovedPrice(
  quoteId: string,
  adminId: string,
  tx?: { query: (sql: string, params?: any[]) => Promise<any> },
  tenant: string = DEFAULT_TENANT
) {
  // 事务内走同一连接（审批中心调用），否则走连接池（review 直连路径），保证两条路径口径一致
  const run = async (sql: string, params: any[] = []) =>
    tx ? (await tx.query(sql, params)).rows : await query(sql, params);

  const quoteList = await run(
    `SELECT * FROM "supplierprices" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
    [quoteId, tenant]
  );
  const quote: any = quoteList[0];
  if (!quote?.product) return null;

  const productList = await run(
    `SELECT "_id", "name", "costPrice", "retailPrice" FROM "products"
     WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2`,
    [quote.product, tenant]
  );
  const product: any = productList[0];
  if (!product) return null;

  // 引用锁定协议（L-1）：改价落库前 FOR SHARE 锁定商品（与 product.remove 的 FOR UPDATE 互斥）。
  // 仅在事务内调用时加锁（两条调用路径 approval/review 均已传入 tx）。
  if (tx) {
    const missing = await lockActiveProductsForReference(tx, tenant, [quote.product]);
    if (missing.length) return null;
  }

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
  await run(
    `UPDATE "products" SET ${sets}, "updated" = now() WHERE "_id" = $1 AND "tenant_id" = $2`,
    [product._id, tenant]
  );

  for (const ch of changes) {
    await run(
      `INSERT INTO "pricechanges" ("_id","removed","tenant_id","createdBy","product","oldPrice","newPrice","reason","date","updated","created")
       VALUES ($1,false,$2,$3,$4,$5,$6,$7,now(),now(),now())`,
      [genId(), tenant, adminId, product._id, ch.oldValue, ch.newValue, `供应商报价单 ${quoteId} 审核通过：${ch.field}`, ]
    );
  }

  return { product: product._id, changes };
}

export async function review(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const status = body.status === 'rejected' ? 'rejected' : 'approved';
  const touched = await execute(
    `UPDATE "supplierprices" SET "auditStatus" = $2, "reviewedBy" = $3, "reviewedAt" = now(), "reviewNote" = $4, "updated" = now()
     WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $5`,
    [id, status, ctx.admin._id, body.note || null, tenant]
  );
  // TEN-01 语义：跨租户/不存在的报价一律按不存在处理（404）
  if ((touched ?? 0) === 0) return fail('未找到该报价', 404);

  const landed = status === 'approved'
    ? await withTransaction(async (tx) => applyApprovedPrice(id, ctx.admin._id, tx, tenant))
    : null;

  const row = await queryOne(
    `SELECT * FROM "supplierprices" WHERE "_id" = $1 AND "tenant_id" = $2`,
    [id, tenant]
  );
  const msg =
    status === 'approved'
      ? landed
        ? '报价已通过，商品成本价已更新'
        : '报价已通过'
      : '报价已驳回';
  return ok({ ...row, landed }, msg);
}