import { runBackupSync } from '@/lib/db/backup-sync';
import { ok, fail } from '@/lib/http/response';

export const dynamic = 'force-dynamic';
export const maxDuration = 600;

/**
 * 手动/外部触发一次全量备份同步（生产库 → 备份库）。
 * 需要携带备份口令：header `x-backup-token` 或 query `?token=`。
 */
function authorized(req: Request) {
  const expected = process.env.BACKUP_CODE;
  if (!expected) return false;
  const header = req.headers.get('x-backup-token') || '';
  const query = new URL(req.url).searchParams.get('token') || '';
  return header === expected || query === expected;
}

async function handle(req: Request) {
  if (!authorized(req)) return fail('备份口令无效', 403);
  try {
    const result = await runBackupSync();
    return ok(result, '备份同步完成');
  } catch (err: any) {
    return fail(err?.message || '备份同步失败', err?.status || 500);
  }
}

export async function GET(req: Request) {
  return handle(req);
}

export async function POST(req: Request) {
  return handle(req);
}
