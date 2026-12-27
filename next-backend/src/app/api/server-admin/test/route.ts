import { NextRequest } from 'next/server';
import { requireServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, fail, unauthorized } from '@/lib/http/response';
import { buildConfigForSave, resolveDbConfig, loadRuntimeConfigFromDb, publicEndpoint } from '@/lib/db/runtime-config';
import { testDbConnection, getConfigPool } from '@/lib/db/pool';
import {
  ADMIN_AUDIT_ACTIONS,
  recordServerAdminAudit,
} from '@/lib/audit/serverAdminAudit';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const admin = requireServerAdmin(req);
  if (!admin) return unauthorized('服务端管理登录已过期');
  try {
    const body = await req.json().catch(() => ({}));

    let current;
    try {
      const saved = await loadRuntimeConfigFromDb(getConfigPool());
      current = saved ?? resolveDbConfig().config;
    } catch {
      current = resolveDbConfig().config;
    }

    const config = buildConfigForSave(body, current);
    const tested = await testDbConnection(config.endpoint);
    const endpoint = publicEndpoint(config.endpoint);
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.DB_CONFIG_TEST,
      status: 'success',
      actor: admin,
      message: '数据库候选连接测试通过',
      metadata: {
        host: endpoint.host,
        port: endpoint.port,
        database: endpoint.database,
        user: endpoint.user,
        ssl: endpoint.ssl,
      },
    });
    return ok(
      {
        ...tested,
        endpoint: `${config.endpoint.host}:${config.endpoint.port}/${config.endpoint.database}`,
      },
      '数据库连接测试通过'
    );
  } catch (err: any) {
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.DB_CONFIG_TEST,
      status: 'failure',
      actor: admin,
      message: err?.message || '数据库连接测试失败',
    });
    return fail(err?.message || '数据库连接测试失败', 400);
  }
}
