import { NextRequest } from 'next/server';
import { requireServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, fail, unauthorized } from '@/lib/http/response';
import { configView } from '@/lib/db/runtime-config';
import { poolStatus, clearRuntimeConfigAndApply } from '@/lib/db/pool';
import {
  ADMIN_AUDIT_ACTIONS,
  recordServerAdminAudit,
} from '@/lib/audit/serverAdminAudit';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const admin = requireServerAdmin(req);
  if (!admin) return unauthorized('服务端管理登录已过期');
  try {
    // 从 configPool 清除 systemconfigs.db_runtime + 业务池回退到 .env
    await clearRuntimeConfigAndApply();
    let status: any;
    try {
      status = await poolStatus();
    } catch (err: any) {
      status = { error: err?.message || '数据库连接不可用' };
    }
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.DB_CONFIG_RESET,
      status: 'success',
      actor: admin,
      message: '已清除数据库运行时覆盖并恢复环境变量配置',
    });
    return ok({ ...configView(), poolStatus: status }, '已恢复使用 .env 的数据库配置');
  } catch (err: any) {
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.DB_CONFIG_RESET,
      status: 'failure',
      actor: admin,
      message: err?.message || '恢复默认数据库配置失败',
    });
    return fail(err?.message || '恢复默认数据库配置失败', 500);
  }
}
