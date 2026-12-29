/**
 * 信用超限审批记录（CAP-GAP-023 sales.check_credit）：
 * 销售建单超客户信用额度时，凭审批入口（creditApproved + 理由）特批放行，
 * 事务内写 creditapprovals 记录（金额/已用/额度/理由/审批人）供审计。
 *
 * 多租户：所有查询带 tenant_id，租户来自 JWT（resolveTenant）。
 */
import type { NextResponse } from 'next/server';
import { query } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { ok } from '@/lib/http/response';
import type { Ctx } from '@/lib/http/crudHandler';

/** 信用审批记录列表（含销售单号/客户名）。 */
export async function list(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const rows = await query(
    `SELECT a.*, s."number" AS "saleNumber", c."name" AS "clientName"
     FROM "creditapprovals" a
     LEFT JOIN "sales" s ON s."_id" = a."sale" AND s."tenant_id" = a."tenant_id"
     LEFT JOIN "clients" c ON c."_id" = a."client" AND c."tenant_id" = a."tenant_id"
     WHERE a."removed" = false AND a."tenant_id" = $1
     ORDER BY a."created" DESC`,
    [tenant]
  );
  return ok(rows || [], '信用审批记录获取成功');
}
