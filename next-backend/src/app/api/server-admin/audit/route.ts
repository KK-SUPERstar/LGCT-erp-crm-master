import { NextRequest } from 'next/server';
import { requireServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, unauthorized } from '@/lib/http/response';
import { configQuery } from '@/lib/db/pool';

export const dynamic = 'force-dynamic';

interface AuditRow {
  _id: string;
  created_at: string;
  action: string;
  status: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  actor_via: string | null;
  ip: string | null;
  user_agent: string | null;
  message: string | null;
  metadata: Record<string, unknown> | null;
}

export async function GET(req: NextRequest) {
  const admin = requireServerAdmin(req);
  if (!admin) return unauthorized('服务端管理登录已过期');

  const url = new URL(req.url);
  const rawLimit = Number(url.searchParams.get('limit') || 100);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(200, Math.max(1, Math.floor(rawLimit)))
    : 100;

  const items = await configQuery<AuditRow>(
    `SELECT
       "_id", "created_at", "action", "status", "actor_id", "actor_name",
       "actor_email", "actor_via", "ip", "user_agent", "message", "metadata"
     FROM "server_admin_audit_logs"
     ORDER BY "created_at" DESC
     LIMIT $1`,
    [limit]
  );

  return ok({ items, limit });
}
