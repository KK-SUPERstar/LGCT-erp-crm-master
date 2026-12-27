import { NextRequest } from 'next/server';
import { requireServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, fail, unauthorized } from '@/lib/http/response';
import { bindWorkflow, resolveTenantWorkflow } from '@/lib/policy/workflowRegistry';
import { recordServerAdminAudit, ADMIN_AUDIT_ACTIONS } from '@/lib/audit/serverAdminAudit';

export const dynamic = 'force-dynamic';

/** 查询某租户在某模板上生效的流程版本与定义（ERP 运行时取用） */
export async function GET(req: NextRequest) {
  const admin = requireServerAdmin(req);
  if (!admin) return unauthorized('服务端管理登录已过期');

  const templateCode = (req.nextUrl.searchParams.get('templateCode') || '').trim();
  const tenantId = (req.nextUrl.searchParams.get('tenantId') || '').trim();
  if (!templateCode || !tenantId) return fail('缺少 templateCode 或 tenantId', 400);

  try {
    const resolved = await resolveTenantWorkflow(templateCode, tenantId);
    if (!resolved) return fail('该租户尚未绑定此流程模板', 404);
    return ok(resolved);
  } catch (err: any) {
    return fail(err?.message || '解析租户流程失败', 500);
  }
}

/** 租户绑定流程版本：要求已发布且门禁通过；新版本不会自动迁移已有绑定 */
export async function POST(req: NextRequest) {
  const admin = requireServerAdmin(req);
  if (!admin) return unauthorized('服务端管理登录已过期');

  let body: any;
  try {
    body = await req.json();
  } catch {
    return fail('请求体必须是 JSON', 400);
  }

  const templateCode = String(body?.templateCode || '').trim();
  const version = String(body?.version || '').trim();
  const tenantId = String(body?.tenantId || '').trim();
  if (!templateCode || !version || !tenantId) {
    return fail('缺少 templateCode、version 或 tenantId', 400);
  }

  try {
    const result = await bindWorkflow({
      templateCode,
      version,
      tenantId,
      actor: admin.email || admin.id || null,
      note: body?.note,
    });
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.WORKFLOW_BIND,
      status: 'success',
      actor: admin,
      message: `绑定流程 ${templateCode}@${version} → ${tenantId}`,
      metadata: { templateCode, version, tenantId },
    });
    return ok(result, '流程版本已绑定到该租户');
  } catch (err: any) {
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.WORKFLOW_BIND,
      status: 'failure',
      actor: admin,
      message: `绑定流程失败：${err?.message || '未知错误'}`,
      metadata: { templateCode, version, tenantId },
    });
    return fail(err?.message || '绑定流程失败', err?.status || 500);
  }
}
