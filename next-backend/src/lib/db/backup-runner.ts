/**
 * 备份任务服务：解析当前配置 → 执行全量同步 → 写执行记录。
 * 手动触发（接口）与定时触发（调度器）共用同一条路径。
 */
import { runBackupSync, type BackupSyncResult } from '@/lib/db/backup-sync';
import {
  createBackupRecord,
  finishBackupRecord,
  markConfigRun,
  readBackupConfig,
  toConnectionUrl,
  type BackupConfig,
} from '@/lib/db/backup-config';

export interface BackupJobResult extends BackupSyncResult {
  recordId: string;
}

export async function runBackupJob(options: {
  triggerType: 'manual' | 'schedule';
  adminId?: string | null;
  config?: BackupConfig | null;
}): Promise<BackupJobResult> {
  const cfg = options.config !== undefined ? options.config : await readBackupConfig();
  const sourceUrl = cfg?.source.host ? toConnectionUrl(cfg.source) : process.env.DATABASE;
  const targetUrl = cfg?.target.host ? toConnectionUrl(cfg.target) : process.env.BACKUP_DB_URL;

  if (!sourceUrl) throw Object.assign(new Error('尚未配置源数据库连接参数'), { status: 400 });
  if (!targetUrl) throw Object.assign(new Error('尚未配置备份数据库连接参数'), { status: 400 });

  const recordId = await createBackupRecord({
    triggerType: options.triggerType,
    sourceHost: cfg?.source.host || 'DATABASE',
    targetHost: cfg?.target.host || 'BACKUP_DB_URL',
    createdBy: options.adminId || null,
  });

  const started = Date.now();
  try {
    const result = await runBackupSync({ sourceUrl, targetUrl });
    await finishBackupRecord(recordId, {
      status: 'success',
      tables: result.tables,
      rows: result.rows,
      durationMs: result.durationMs,
      message: `${result.tables} 张表 / ${result.rows} 行`,
    });
    await markConfigRun('success');
    return { ...result, recordId };
  } catch (err: any) {
    await finishBackupRecord(recordId, {
      status: 'failed',
      durationMs: Date.now() - started,
      message: err?.message || '备份失败',
    });
    await markConfigRun('failed');
    throw err;
  }
}
