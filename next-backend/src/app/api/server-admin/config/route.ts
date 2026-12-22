import { NextRequest } from 'next/server';
import { requireServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, fail, unauthorized } from '@/lib/http/response';
import {
  buildConfigForSave,
  configView,
  publicEndpoint,
  resolveDbConfig,
  loadRuntimeConfigFromDb,
} from '@/lib/db/runtime-config';
import {
  poolStatus,
  testDbConnection,
  getConfigPool,
  saveRuntimeConfigAndApply,
} from '@/lib/db/pool';

export const dynamic = 'force-dynamic';

async function safePoolStatus() {
  try {
    return await poolStatus();
  } catch (err: any) {
    return { error: err?.message || '数据库连接不可用' };
  }
}

export async function GET(req: NextRequest) {
  const admin = requireServerAdmin(req);
  if (!admin) return unauthorized('服务端管理登录已过期');

  // 用 configPool（永远连 .env DATABASE）读 systemconfigs
  let dbRuntime: any = null;
  try {
    const saved = await loadRuntimeConfigFromDb(getConfigPool());
    if (saved) {
      dbRuntime = {
        endpoint: publicEndpoint(saved.endpoint),
        pool: saved.pool,
        updatedAt: saved.updatedAt,
      };
    }
  } catch {
    /* 静默 */
  }

  return ok({
    ...configView(),
    dbRuntime,
    admin,
    poolStatus: await safePoolStatus(),
    server: {
      node: process.version,
      uptimeSec: Math.round(process.uptime()),
      now: new Date().toISOString(),
    },
  });
}

export async function POST(req: NextRequest) {
  const admin = requireServerAdmin(req);
  if (!admin) return unauthorized('服务端管理登录已过期');
  try {
    const body = await req.json().catch(() => ({}));

    // 当前配置来源：先读 systemconfigs（configPool），没有就用 .env
    let current;
    try {
      const saved = await loadRuntimeConfigFromDb(getConfigPool());
      current = saved ?? resolveDbConfig().config;
    } catch {
      current = resolveDbConfig().config;
    }

    const next = buildConfigForSave(body, current);
    const tested = await testDbConnection(next.endpoint);
    // 保存到 configPool 核心库的 systemconfigs + 热切换业务池
    await saveRuntimeConfigAndApply(next);
    return ok(
      { ...configView(), poolStatus: await safePoolStatus(), test: tested },
      `数据库连接已保存并生效：${next.endpoint.host}:${next.endpoint.port}/${next.endpoint.database}`
    );
  } catch (err: any) {
    return fail(err?.message || '保存数据库配置失败', err?.status || 500);
  }
}
