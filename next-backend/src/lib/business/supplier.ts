/**
 * 供应商删除守卫：被采购/采购退货/付款/商品/报价引用时禁止删除，
 * 与客户删除守卫保持同一口径。
 *
 * 多租户：本文件所有查询与写入均带 tenant_id 条件，租户来自 JWT（resolveTenant）。
 */
import type { NextResponse } from 'next/server';
import { queryOne, execute, withTransaction } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { ok, fail } from '@/lib/http/response';
import type { Ctx } from '@/lib/http/crudHandler';

const REFS: { table: string; label: string }[] = [
  { table: 'purchases', label: '采购单' },
  { table: 'purchasereturns', label: '采购退货单' },
  { table: 'paymentouts', label: '付款记录' },
  { table: 'products', label: '商品' },
  { table: 'supplierprices', label: '供应商报价' },
];

export async function remove(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  // 引用锁定协议（L-1）删除侧：先 FOR UPDATE 锁供应商行，再在同一事务内查引用后软删，
  // 与 product.create 等写入方的 FOR SHARE 供应商锁互斥
  return withTransaction(async (tx) => {
    const rowRes = await tx.query(
      `SELECT "_id" FROM "suppliers" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
      [id, tenant]
    );
    if (!rowRes.rows.length) return fail('未找到该供应商', 404);

    const hits: string[] = [];
    for (const r of REFS) {
      const c = await tx.query(
        `SELECT COUNT(*) AS c FROM "${r.table}" WHERE "supplier" = $1 AND "removed" = false AND "tenant_id" = $2`,
        [id, tenant]
      );
      if (Number(c.rows[0]?.c) > 0) hits.push(r.label);
    }
    if (hits.length) return fail(`该供应商已有${hits.join('、')}，无法删除；如确需删除请先处理关联单据`, 400);

    await tx.query(
      `UPDATE "suppliers" SET "removed" = true, "updated" = now() WHERE "_id" = $1 AND "tenant_id" = $2`,
      [id, tenant]
    );
    return ok(null, '供应商已删除');
  });
}