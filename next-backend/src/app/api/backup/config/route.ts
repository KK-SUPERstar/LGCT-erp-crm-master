/**
 * 数据库备份配置：读取与保存（仅管理员 + 二次验证）。
 */
import { ok, fail } from '@/lib/http/response';
import { requireBackupAdmin } from '@/lib/backup/guard';
import { readBackupConfig, saveBackupConfig, toConfigView } from '@/lib/db/backup-config';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const guard = await requireBackupAdmin(req);
  if (guard.error) return guard.error;
  return ok(toConfigView(await readBackupConfig()));
}

export async function PUT(req: Request) {
  const guard = await requireBackupAdmin(req);
  if (guard.error) return guard.error;

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return fail('请求格式不正确', 400);
  }

  try {
    const view = await saveBackupConfig(body || {}, guard.admin._id);
    return ok(view, '备份配置已保存');
  } catch (err: any) {
    return fail(err?.message || '保存失败', err?.status || 400);
  }
}
