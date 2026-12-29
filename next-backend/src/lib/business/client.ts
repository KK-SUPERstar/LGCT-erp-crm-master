/**
 * 客户删除守卫：被销售/退货/发票/报价/收款/商机引用时禁止删除，
 * 避免历史单据的客户引用悬空。
 *
 * 多租户：本文件所有查询与写入均带 tenant_id 条件，租户来自 JWT（resolveTenant）。
 */
import type { NextResponse } from 'next/server';
import { queryOne, execute } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { ok, fail } from '@/lib/http/response';
import type { Ctx } from '@/lib/http/crudHandler';

const REFS: { table: string; label: string }[] = [
  { table: 'sales', label: '销售单' },
  { table: 'salesreturns', label: '销售退货单' },
  { table: 'invoices', label: '发票' },
  { table: 'quotes', label: '报价单' },
  { table: 'payments', label: '收款记录' },
  { table: 'opportunities', label: '商机' },
];

export async function remove(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const row = await queryOne<any>(
    `SELECT "_id" FROM "clients" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2`,
    [id, tenant]
  );
  if (!row) return fail('未找到该客户', 404);

  const hits: string[] = [];
  for (const r of REFS) {
    const c = await queryOne<{ c: string }>(
      `SELECT COUNT(*) AS c FROM "${r.table}" WHERE "client" = $1 AND "removed" = false AND "tenant_id" = $2`,
      [id, tenant]
    );
    if (Number(c?.c) > 0) hits.push(r.label);
  }
  if (hits.length) return fail(`该客户已有${hits.join('、')}，无法删除；如确需删除请先处理关联单据`, 400);

  await execute(
    `UPDATE "clients" SET "removed" = true, "updated" = now() WHERE "_id" = $1 AND "tenant_id" = $2`,
    [id, tenant]
  );
  return ok(null, '客户已删除');
}