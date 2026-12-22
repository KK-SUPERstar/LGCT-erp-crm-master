import { NextRequest } from 'next/server';
import { requireServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, fail, unauthorized } from '@/lib/http/response';
import { buildConfigForSave, resolveDbConfig, loadRuntimeConfigFromDb } from '@/lib/db/runtime-config';
import { testDbConnection, getConfigPool } from '@/lib/db/pool';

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
    return ok(
      {
        ...tested,
        endpoint: `${config.endpoint.host}:${config.endpoint.port}/${config.endpoint.database}`,
      },
      '数据库连接测试通过'
    );
  } catch (err: any) {
    return fail(err?.message || '数据库连接测试失败', 400);
  }
}
