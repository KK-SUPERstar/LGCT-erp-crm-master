import { NextRequest } from 'next/server';
import { requireServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, fail, unauthorized } from '@/lib/http/response';
import { listWorkflows, declareWorkflowVersion } from '@/lib/policy/workflowRegistry';
import { recordServerAdminAudit, ADMIN_AUDIT_ACTIONS } from '@/lib/audit/serverAdminAudit';

export const dynamic = 'force-dynamic';

/** 流程模板 + 版本 + 租户绑定，附核心约束（guardrails）口径 */
export async function GET(req: NextRequest) {
  const admin = requireServerAdmin(req);
  if (!admin) return unauthorized('服务端管理登录已过期');
  try {
    return ok(await listWorkflows());
  } catch (err: any) {
    return fail(err?.message || '读取流程定义失败', 500);
  }
}

/** 声明流程版本（草稿）：立即评估编排门禁，未过门禁不可发布 */
export async function POST(req: NextRequest) {
  const admin = requireServerAdmin(req);
  if (!admin) return unauthorized('服务端管理登录已过期');

  let body: any;
  try {
    body = await req.json();
  } catch {
    return fail('请求体必须是 JSON', 400);
  }

  try {
    const result = await declareWorkflowVersion({
      templateCode: String(body?.templateCode || '').trim(),
      module: String(body?.module || '').trim(),
      version: String(body?.version || '').trim(),
      definition: body?.definition,
      actor: admin.email || admin.id || null,
    });
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.WORKFLOW_DECLARE,
      status: result.gatePassed ? 'success' : 'failure',
      actor: admin,
      message: `声明流程 ${body?.templateCode}@${body?.version}`,
      metadata: {
        templateCode: String(body?.templateCode || ''),
        version: String(body?.version || ''),
        module: String(body?.module || ''),
        gatePassed: result.gatePassed,
        failedChecks: result.gate.filter((c) => !c.passed).map((c) => c.key).join(','),
      },
    });
    return ok(result, result.gatePassed ? '流程版本已登记，门禁通过' : '流程版本已登记，门禁未通过');
  } catch (err: any) {
    return fail(err?.message || '声明流程失败', err?.status || 500);
  }
}
