/**
 * 立即执行一次备份同步（仅管理员 + 二次验证）。
 *
 * 备份为全量覆盖：目标库会被清空后写入源库快照，因此耗时可能较长。
 */
import { ok, fail } from '@/lib/http/response';
import { requireBackupAdmin } from '@/lib/backup/guard';
import { runBackupJob } from '@/lib/db/backup-runner';

export const dynamic = 'force-dynamic';
export const maxDuration = 600;

export async function POST(req: Request) {
  const guard = await requireBackupAdmin(req);
  if (guard.error) return guard.error;

  try {
    const result = await runBackupJob({ triggerType: 'manual', adminId: guard.admin._id });
    return ok(result, '备份完成');
  } catch (err: any) {
    return fail(err?.message || '备份失败', err?.status || 500);
  }
}
