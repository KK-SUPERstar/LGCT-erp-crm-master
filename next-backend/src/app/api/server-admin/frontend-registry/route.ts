import { NextRequest } from 'next/server';
import { randomUUID } from 'node:crypto';
import { requireServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, fail, unauthorized } from '@/lib/http/response';
import { configQuery } from '@/lib/db/pool';
import { recordServerAdminAudit, ADMIN_AUDIT_ACTIONS } from '@/lib/audit/serverAdminAudit';

export const dynamic = 'force-dynamic';

const VERSION_RE = /^\d+\.\d+\.\d+$/;

/** 前端能力上报：构建/发布流水线调用，用于门禁核对前端版本与已注册组件 */
export async function GET(req: NextRequest) {
  const admin = requireServerAdmin(req);
  if (!admin) return unauthorized('服务端管理登录已过期');

  const rows = await configQuery(
    `SELECT "_id","app_version","components","reporter","reported_at"
     FROM "cp_frontend_registries" ORDER BY "reported_at" DESC LIMIT 20`
  );
  return ok({ items: rows });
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

  const appVersion = String(body?.appVersion || '').trim();
  if (!VERSION_RE.test(appVersion)) return fail('appVersion 必须是 x.y.z', 400);

  const components = Array.isArray(body?.components)
    ? body.components.filter((c: unknown): c is string => typeof c === 'string' && !!c.trim())
    : [];
  if (!components.length) return fail('components 必须是非空组件标识数组', 400);

  const id = randomUUID();
  await configQuery(
    `INSERT INTO "cp_frontend_registries" ("_id","app_version","components","reporter")
     VALUES ($1,$2,$3::jsonb,$4)`,
    [id, appVersion, JSON.stringify(components), body?.reporter || admin.email || null]
  );

  await recordServerAdminAudit(req, {
    action: ADMIN_AUDIT_ACTIONS.FRONTEND_REGISTRY_REPORT,
    status: 'success',
    actor: admin,
    message: `前端能力上报 ${appVersion}`,
    metadata: { appVersion, componentCount: components.length },
  });

  return ok({ _id: id, appVersion, componentCount: components.length });
}
