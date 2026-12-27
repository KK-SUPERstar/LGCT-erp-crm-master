import { NextRequest } from 'next/server';
import { requireServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, fail, unauthorized } from '@/lib/http/response';
import { listActions, declareAction } from '@/lib/policy/workflowRegistry';
import { recordServerAdminAudit, ADMIN_AUDIT_ACTIONS } from '@/lib/audit/serverAdminAudit';

export const dynamic = 'force-dynamic';

/** 原子能力目录：流程编排只能引用这里登记过的动作 */
export async function GET(req: NextRequest) {
  const admin = requireServerAdmin(req);
  if (!admin) return unauthorized('服务端管理登录已过期');
  try {
    return ok({ items: await listActions() });
  } catch (err: any) {
    return fail(err?.message || '读取动作目录失败', 500);
  }
}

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
    const result = await declareAction({
      code: body?.code,
      name: body?.name,
      module: body?.module,
      kind: body?.kind,
      entryApi: body?.entryApi,
      permissionModule: body?.permissionModule,
      permissionAction: body?.permissionAction,
      description: body?.description,
    });
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.ACTION_DECLARE,
      status: 'success',
      actor: admin,
      message: `登记原子能力 ${body?.code}`,
      metadata: { code: String(body?.code || ''), module: String(body?.module || '') },
    });
    return ok(result, '原子能力已登记');
  } catch (err: any) {
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.ACTION_DECLARE,
      status: 'failure',
      actor: admin,
      message: `登记原子能力失败：${err?.message || '未知错误'}`,
      metadata: { code: String(body?.code || '') },
    });
    return fail(err?.message || '登记原子能力失败', err?.status || 500);
  }
}
