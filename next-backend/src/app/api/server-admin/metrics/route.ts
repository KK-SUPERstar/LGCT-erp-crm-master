import { NextRequest } from 'next/server';
import { requireServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, unauthorized } from '@/lib/http/response';
import { collectRuntimeMetrics } from '@/lib/observability/runtimeMetrics';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const admin = requireServerAdmin(req);
  if (!admin) return unauthorized('服务端管理登录已过期');

  const metrics = await collectRuntimeMetrics();
  return ok(metrics);
}
