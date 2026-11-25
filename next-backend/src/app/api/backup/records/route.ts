/**
 * 备份记录：最近 N 次执行结果（仅管理员 + 二次验证）。
 */
import { ok } from '@/lib/http/response';
import { requireBackupAdmin } from '@/lib/backup/guard';
import { listBackupRecords } from '@/lib/db/backup-config';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const guard = await requireBackupAdmin(req);
  if (guard.error) return guard.error;

  const limit = Number(new URL(req.url).searchParams.get('limit') || 20);
  const records = await listBackupRecords(limit);
  return ok(records);
}
