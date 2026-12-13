import { timingSafeEqual } from 'node:crypto';
import { runBackupSync } from '@/lib/db/backup-sync';
import { ok, fail } from '@/lib/http/response';

export const dynamic = 'force-dynamic';
export const maxDuration = 600;

/**
 * 手动/外部触发一次全量备份同步（生产库 → 备份库）。
 *
 * 历史实现用 `===` 比较口令（存在时序侧信道），并且允许 `?token=` 走 query——
 * 口令会进入反向代理访问日志、Referer 与浏览器历史。现在只接受
 * `x-backup-token` 请求头，并使用定长比较。
 */
function authorized(req: Request) {
  const expected = process.env.BACKUP_CODE;
  if (!expected) return false;
  const provided = req.headers.get('x-backup-token') || '';
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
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
