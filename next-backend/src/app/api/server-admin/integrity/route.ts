/**
 * 业务完整性内核管理接入（B-063）。
 *
 * 管理平面只能：读取注册表/覆盖率/版本、配置租户策略（core 不可关闭，DB 触发器兜底）、
 * 触发周期对账、查看违规审计与迁移脏数据问题；不能关闭 core 不变量，不能直接写 ERP 业务表。
 * 认证：server-admin 会话（requireServerAdmin），或控制平面服务令牌 X-Control-Plane-Token
 * （环境变量 ERP_INTEGRITY_CONTROL_PLANE_TOKEN，≥32 位，恒时比较；仅限本完整性路由，
 * 其他 server-admin 运维接口一律不认该令牌——最小权限）。
 */
import { NextRequest } from 'next/server';
import { requireServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, fail, unauthorized } from '@/lib/http/response';
import { getIntegrityCoverage, getIntegrityOverview, getIntegrityRegistry, listInvariantVersions } from '@/lib/business-integrity/management';
import { runReconciliation } from '@/lib/business-integrity/reconciliation';
import { setTenantPolicy, getTenantPolicies } from '@/lib/business-integrity/policies';
import { BusinessIntegrityError } from '@/lib/business-integrity/types';
import { assertSafeTenantId } from '@/lib/business-integrity/domain-invariants/tenant';
import { query } from '@/lib/db/pool';
import { timingSafeEqual } from 'node:crypto';

export const dynamic = 'force-dynamic';

/**
 * 控制平面服务令牌校验（完整性作用域）：仅当环境配置了 ERP_INTEGRITY_CONTROL_PLANE_TOKEN
 * （≥32 位）且请求头 X-Control-Plane-Token 恒时匹配时放行。
 */
function integrityServiceTokenOk(req: NextRequest): boolean {
  const expected = String(process.env.ERP_INTEGRITY_CONTROL_PLANE_TOKEN || '').trim();
  if (expected.length < 32) return false;
  const provided = (req.headers.get('x-control-plane-token') || '').trim();
  if (!provided || provided.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

export async function GET(req: NextRequest) {
  const admin = requireServerAdmin(req);
  if (!admin && !integrityServiceTokenOk(req)) return unauthorized('服务端管理登录已过期');

  const view = new URL(req.url).searchParams.get('view') || 'overview';
  try {
    switch (view) {
      case 'overview':
        return ok(await getIntegrityOverview());
      case 'registry':
        return ok(await getIntegrityRegistry());
      case 'coverage':
        return ok(await getIntegrityCoverage());
      case 'policies':
        return ok(await getTenantPolicies(assertSafeTenantId(new URL(req.url).searchParams.get('tenantId') || '')));
      case 'violations':
        return ok(await query(`SELECT * FROM "bi_audit_violations" ORDER BY "created_at" DESC LIMIT 200`));
      case 'reconciliations':
        return ok(await query(`SELECT * FROM "bi_reconciliation_runs" ORDER BY "started_at" DESC LIMIT 50`));
      case 'versions':
        return ok(await listInvariantVersions(new URL(req.url).searchParams.get('code') || undefined));
      case 'migration_issues':
        return ok(await query(`SELECT * FROM "bi_migration_issues" ORDER BY "created_at" DESC LIMIT 200`));
      default:
        return fail(`未知视图：${view}（可用：overview|registry|coverage|policies|violations|reconciliations|versions|migration_issues）`, 400);
    }
  } catch (err: any) {
    if (err instanceof BusinessIntegrityError) return fail(err.message, err.status, err.detail);
    return fail(err?.message || '读取完整性内核数据失败', 500);
  }
}

export async function POST(req: NextRequest) {
  const admin = requireServerAdmin(req);
  if (!admin && !integrityServiceTokenOk(req)) return unauthorized('服务端管理登录已过期');

  let body: any;
  try {
    body = await req.json();
  } catch {
    return fail('请求体必须是 JSON', 400);
  }
  const action = String(body?.action || '').trim();
  // actor 归因：会话取 server-admin:<id>，服务令牌通道统一记 control-plane:service-token
  //（B-069：令牌闸下 admin 为 null，直接取 admin.id 会 TypeError）。
  const actor = admin ? `server-admin:${admin.id}` : 'control-plane:service-token';
  try {
    if (action === 'reconcile') {
      const tenantId = assertSafeTenantId(String(body.tenantId || ''));
      if (!tenantId) return fail('请指定租户 tenantId', 400);
      const run = await runReconciliation({
        tenantId,
        checks: Array.isArray(body.checks) ? body.checks.map(String) : undefined,
        triggeredBy: actor,
      });
      return ok(run, run.status === 'passed' ? '对账通过' : '对账发现差异（详见 findings，不修改业务数据）');
    }
    if (action === 'set_policy') {
      const saved = await setTenantPolicy({
        tenantId: assertSafeTenantId(String(body.tenantId || '')),
        invariantCode: String(body.invariantCode || ''),
        enabled: body.enabled,
        config: body.config,
        actor,
      });
      return ok(saved, '租户业务策略已更新');
    }
    return fail('未知 action（可用：reconcile|set_policy）', 400);
  } catch (err: any) {
    if (err instanceof BusinessIntegrityError) return fail(err.message, err.status, err.detail);
    return fail(err?.message || '操作失败', 500);
  }
}
