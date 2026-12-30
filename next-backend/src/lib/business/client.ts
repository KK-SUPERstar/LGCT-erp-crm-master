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
import { round2, round4 } from '@/lib/db/num';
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

/** 客户信用查询/授信（CAP-GAP-011 crm.verify_credit）：GET 查询信用余额，POST 设置信用额度。
 *  B-058：已用口径与销售建单校验统一——排除 cancelled 与 draft（草稿不计入信用占用）。 */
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
          AND s."status" NOT IN ('cancelled','draft')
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

/** B-058：只读信用敞口/逾期应收账龄投影（GET /client/credit-exposure[?client=]）。
 *  统一口径（与 credit/sale 建单校验一致）：排除 cancelled 与 draft。
 *  账龄分桶按应收未收余额（totalAmount − paidAmount − returnDeducted > 0）与 dueDate：
 *  current 未到期 / overdue30 / overdue60 / overdue90 / overdue120+；只读聚合不写数据。 */
export async function exposure(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const clientFilter = String(ctx.req.nextUrl.searchParams.get('client') || '').trim();
  const params: unknown[] = [tenant];
  if (clientFilter) params.push(clientFilter);
  const clientCond = clientFilter ? 'AND c."_id" = $2' : '';
  const rows = await query<any>(
    `SELECT c."_id", c."name", c."creditLimit", COALESCE(c."creditDays",30) AS "creditDays",
            COALESCE(SUM(s."totalAmount" - COALESCE(s."paidAmount",0) - COALESCE(s."returnDeducted",0)),0)::numeric(18,4) AS "usedAmount",
            COALESCE(SUM(CASE WHEN s."totalAmount" - COALESCE(s."paidAmount",0) - COALESCE(s."returnDeducted",0) > 0
              THEN s."totalAmount" - COALESCE(s."paidAmount",0) - COALESCE(s."returnDeducted",0) ELSE 0 END),0)::numeric(18,4) AS "outstanding",
            COALESCE(SUM(CASE WHEN s."totalAmount" - COALESCE(s."paidAmount",0) - COALESCE(s."returnDeducted",0) > 0
              AND s."dueDate" IS NOT NULL AND s."dueDate" >= now() THEN s."totalAmount" - COALESCE(s."paidAmount",0) - COALESCE(s."returnDeducted",0) ELSE 0 END),0)::numeric(18,4) AS "currentAging",
            COALESCE(SUM(CASE WHEN s."totalAmount" - COALESCE(s."paidAmount",0) - COALESCE(s."returnDeducted",0) > 0
              AND s."dueDate" < now() AND s."dueDate" >= now() - interval '30 days' THEN s."totalAmount" - COALESCE(s."paidAmount",0) - COALESCE(s."returnDeducted",0) ELSE 0 END),0)::numeric(18,4) AS "overdue30",
            COALESCE(SUM(CASE WHEN s."totalAmount" - COALESCE(s."paidAmount",0) - COALESCE(s."returnDeducted",0) > 0
              AND s."dueDate" < now() - interval '30 days' AND s."dueDate" >= now() - interval '60 days' THEN s."totalAmount" - COALESCE(s."paidAmount",0) - COALESCE(s."returnDeducted",0) ELSE 0 END),0)::numeric(18,4) AS "overdue60",
            COALESCE(SUM(CASE WHEN s."totalAmount" - COALESCE(s."paidAmount",0) - COALESCE(s."returnDeducted",0) > 0
              AND s."dueDate" < now() - interval '60 days' AND s."dueDate" >= now() - interval '90 days' THEN s."totalAmount" - COALESCE(s."paidAmount",0) - COALESCE(s."returnDeducted",0) ELSE 0 END),0)::numeric(18,4) AS "overdue90",
            COALESCE(SUM(CASE WHEN s."totalAmount" - COALESCE(s."paidAmount",0) - COALESCE(s."returnDeducted",0) > 0
              AND s."dueDate" < now() - interval '90 days' THEN s."totalAmount" - COALESCE(s."paidAmount",0) - COALESCE(s."returnDeducted",0) ELSE 0 END),0)::numeric(18,4) AS "overdue120",
            COUNT(CASE WHEN s."totalAmount" - COALESCE(s."paidAmount",0) - COALESCE(s."returnDeducted",0) > 0
              AND s."dueDate" < now() THEN 1 END)::int AS "overdueCount"
     FROM "clients" c
     LEFT JOIN "sales" s ON s."client" = c."_id" AND s."removed" = false AND s."tenant_id" = c."tenant_id"
       AND s."status" NOT IN ('cancelled','draft')
     WHERE c."removed" = false AND c."tenant_id" = $1 ${clientCond}
     GROUP BY c."_id", c."name", c."creditLimit", c."creditDays"
     ORDER BY c."name"`,
    params
  );
  const out = rows.map((r) => {
    const limit = Number(r.creditLimit) || 0;
    const used = Number(r.usedAmount) || 0;
    const outstanding = Number(r.outstanding) || 0;
    const overdueAmount = round2(Number(r.overdue30) + Number(r.overdue60) + Number(r.overdue90) + Number(r.overdue120));
    return {
      clientId: r._id,
      clientName: r.name,
      creditLimit: round2(limit),
      creditDays: Number(r.creditDays) || 30,
      usedAmount: round2(used),
      available: limit > 0 ? round2(Math.max(0, limit - used)) : null,
      unlimited: limit <= 0,
      outstanding: round2(outstanding),
      aging: {
        current: round2(Number(r.currentAging)),
        overdue30: round2(Number(r.overdue30)),
        overdue60: round2(Number(r.overdue60)),
        overdue90: round2(Number(r.overdue90)),
        overdue120: round2(Number(r.overdue120)),
      },
      overdueAmount,
      overdueCount: Number(r.overdueCount) || 0,
      overdueRatio: outstanding > 0 ? round4(overdueAmount / outstanding) : 0,
    };
  });
  return ok(out, '信用敞口与逾期账龄投影获取成功');
}
