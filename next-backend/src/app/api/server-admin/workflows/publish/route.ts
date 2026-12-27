import { NextRequest } from 'next/server';
import { requireServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, fail, unauthorized } from '@/lib/http/response';
import { publishWorkflowVersion } from '@/lib/policy/workflowRegistry';
import { recordServerAdminAudit, ADMIN_AUDIT_ACTIONS } from '@/lib/audit/serverAdminAudit';

export const dynamic = 'force-dynamic';

/** 发布流程版本：发布时重算编排门禁，核心约束不齐备则拒绝发布 */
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
  if (!templateCode || !version) return fail('缺少 templateCode 或 version', 400);

  try {
    const result = await publishWorkflowVersion(templateCode, version, admin.email || admin.id || null);
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.WORKFLOW_PUBLISH,
      status: 'success',
      actor: admin,
      message: `发布流程 ${templateCode}@${version}`,
      metadata: { templateCode, version, alreadyPublished: result.alreadyPublished },
    });
    return ok(result, result.alreadyPublished ? '该流程版本已发布' : '流程版本已发布');
  } catch (err: any) {
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.WORKFLOW_PUBLISH,
      status: 'failure',
      actor: admin,
      message: `发布流程失败：${err?.message || '未知错误'}`,
      metadata: { templateCode, version },
    });
    return fail(err?.message || '发布流程失败', err?.status || 500);
  }
}
