import { NextRequest } from 'next/server';
import { requireServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, fail, unauthorized } from '@/lib/http/response';
import { listCapabilities, declareCapabilityVersion } from '@/lib/policy/capabilityRegistry';
import { recordServerAdminAudit, ADMIN_AUDIT_ACTIONS } from '@/lib/audit/serverAdminAudit';

export const dynamic = 'force-dynamic';

/** 能力注册列表：能力 + 版本契约 + 发布门禁结果 + 租户启停 + 前端注册版本 */
export async function GET(req: NextRequest) {
  const admin = requireServerAdmin(req);
  if (!admin) return unauthorized('服务端管理登录已过期');

  try {
    const data = await listCapabilities();
    return ok(data);
  } catch (err: any) {
    return fail(err?.message || '读取能力注册表失败', 500);
  }
}

/** 声明能力版本（草稿）：写入契约并立即评估发布门禁，通过前不可发布/启用 */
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
    const result = await declareCapabilityVersion({
      code: String(body?.code || '').trim(),
      name: String(body?.name || '').trim(),
      kind: body?.kind,
      description: body?.description,
      version: String(body?.version || '').trim(),
      contract: body?.contract,
      actor: admin.email || admin.id || admin.name || null,
    });

    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.CAPABILITY_DECLARE,
      status: result.gatePassed ? 'success' : 'failure',
      actor: admin,
      message: `声明能力 ${body?.code}@${body?.version}`,
      metadata: {
        capability: String(body?.code || ''),
        version: String(body?.version || ''),
        gatePassed: result.gatePassed,
        failedChecks: result.gate.filter((c) => !c.passed).map((c) => c.key).join(','),
      },
    });

    return ok(result, result.gatePassed ? '能力版本已登记，门禁通过' : '能力版本已登记，门禁未通过');
  } catch (err: any) {
    return fail(err?.message || '声明能力失败', err?.status || 500);
  }
}
