import { NextRequest } from 'next/server';
import { requireServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, fail, unauthorized } from '@/lib/http/response';
import { setActivation } from '@/lib/policy/capabilityRegistry';
import { recordServerAdminAudit, ADMIN_AUDIT_ACTIONS } from '@/lib/audit/serverAdminAudit';

export const dynamic = 'force-dynamic';

/** 租户级启停：未发布或未通过门禁的能力版本禁止激活 */
export async function POST(req: NextRequest) {
  const admin = requireServerAdmin(req);
  if (!admin) return unauthorized('服务端管理登录已过期');

  let body: any;
  try {
    body = await req.json();
  } catch {
    return fail('请求体必须是 JSON', 400);
  }

  const capabilityId = String(body?.capabilityId || '').trim();
  const version = String(body?.version || '').trim();
  const tenantId = String(body?.tenantId || '').trim();
  const enabled = body?.enabled !== false;
  if (!capabilityId || !version || !tenantId) {
    return fail('缺少 capabilityId、version 或 tenantId', 400);
  }

  try {
    const result = await setActivation({
      capabilityId,
      version,
      tenantId,
      enabled,
      actor: admin.email || admin.id || null,
      note: body?.note,
    });
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.CAPABILITY_ACTIVATE,
      status: 'success',
      actor: admin,
      message: `${enabled ? '启用' : '停用'}能力 ${version} @ ${tenantId}`,
      metadata: { capabilityId, version, tenantId, enabled },
    });
    return ok(result, enabled ? '能力已对该租户启用' : '能力已对该租户停用');
  } catch (err: any) {
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.CAPABILITY_ACTIVATE,
      status: 'failure',
      actor: admin,
      message: `能力启停失败：${err?.message || '未知错误'}`,
      metadata: { capabilityId, version, tenantId, enabled },
    });
    return fail(err?.message || '能力启停失败', err?.status || 500);
  }
}
