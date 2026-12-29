/**
 * 客户删除守卫：被销售/退货/发票/报价/收款/商机引用时禁止删除，
 * 避免历史单据的客户引用悬空。
 *
 * 多租户：本文件所有查询与写入均带 tenant_id 条件，租户来自 JWT（resolveTenant）。
 */
import type { NextResponse } from 'next/server';
import { queryOne, query, execute } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { round2 } from '@/lib/db/num';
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

/** 客户信用查询/授信（CAP-GAP-011 crm.verify_credit）：GET 查询信用余额，POST 设置信用额度。 */
export async function credit(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const id = ctx.id!;
  const method = ctx.req.nextUrl.searchParams.get('_method') || ctx.req.method;

  if (method === 'GET' || ctx.action === 'read') {
    const client = await queryOne<any>(
      `SELECT c."_id", c."name", c."creditLimit", COALESCE(c."creditDays",30) AS "creditDays",
              COALESCE(SUM(s."totalAmount" - COALESCE(s."paidAmount",0) - COALESCE(s."returnDeducted",0)),0)::numeric(18,4) AS "usedAmount"
       FROM "clients" c
       LEFT JOIN "sales" s ON s."client" = c."_id" AND s."removed" = false AND s."tenant_id" = c."tenant_id"
         AND s."status" <> 'cancelled'
       WHERE c."_id" = $1 AND c."removed" = false AND c."tenant_id" = $2
       GROUP BY c."_id", c."name", c."creditLimit", c."creditDays"`,
      [id, tenant]
    );
    if (!client) return fail('未找到该客户', 404);
    const limit = Number(client.creditLimit) || 0;
    const used = Number(client.usedAmount) || 0;
    return ok({
      clientId: client._id,
      clientName: client.name,
      creditLimit: limit,
      usedAmount: round2(used),
      available: limit > 0 ? round2(Math.max(0, limit - used)) : null,
      unlimited: limit <= 0,
      creditDays: Number(client.creditDays) || 30,
    }, '信用查询成功');
  }

  // POST：设置信用额度（0 或不传 = 不限额）
  const body = await json(ctx.req);
  const raw = Number(body.creditLimit ?? 0);
  if (!Number.isFinite(raw) || raw < 0) return fail('信用额度必须是不小于 0 的数字', 400);
  await execute(
    `UPDATE "clients" SET "creditLimit" = $2, "updated" = now() WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $3`,
    [id, round2(raw), tenant]
  );
  const updated = await queryOne(`SELECT "_id","creditLimit" FROM "clients" WHERE "_id" = $1`, [id]);
  return ok(updated, raw > 0 ? `信用额度已设置为 ${round2(raw)}` : '已取消信用限额（不限额）');
}