import { NextRequest } from 'next/server';
import { requireServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, fail, unauthorized } from '@/lib/http/response';
import { publishCapabilityVersion } from '@/lib/policy/capabilityRegistry';
import { recordServerAdminAudit, ADMIN_AUDIT_ACTIONS } from '@/lib/audit/serverAdminAudit';

export const dynamic = 'force-dynamic';

/** 发布能力版本：发布时重算门禁，任一检查未通过则拒绝发布 */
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
  if (!capabilityId || !version) return fail('缺少 capabilityId 或 version', 400);

  try {
    const result = await publishCapabilityVersion(capabilityId, version, admin.email || admin.id || null);
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.CAPABILITY_PUBLISH,
      status: 'success',
      actor: admin,
      message: `发布能力版本 ${version}`,
      metadata: { capabilityId, version, alreadyPublished: result.alreadyPublished },
    });
    return ok(result, result.alreadyPublished ? '该版本已发布' : '能力版本已发布');
  } catch (err: any) {
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.CAPABILITY_PUBLISH,
      status: 'failure',
      actor: admin,
      message: `发布能力版本失败：${err?.message || '未知错误'}`,
      metadata: { capabilityId, version },
    });
    return fail(err?.message || '发布能力版本失败', err?.status || 500);
  }
}
