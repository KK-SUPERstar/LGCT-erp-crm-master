/**
 * 进程内定时备份（尽力而为）：
 * 每分钟检查一次数据库中的备份配置，按「每 N 小时 / 每天 / 每周」判断是否到期。
 *
 * 注意：部署平台的实例可能随时重启或休眠，进程内定时器无法保证 100% 命中。
 * 因此同时提供 /api/internal/backup-sync 接口，可由外部定时器精确触发。
 */
import { readBackupConfig } from '@/lib/db/backup-config';
import { runBackupJob } from '@/lib/db/backup-runner';
import { isBackupSyncRunning } from '@/lib/db/backup-sync';
import { isJobEnabledForTenant } from '@/lib/tenant-runtime';

const CHECK_INTERVAL_MS = 60 * 1000;
const LEGACY_HOUR = 2;
const LEGACY_MINUTE = 30;

let timer: ReturnType<typeof setInterval> | null = null;
let busy = false;
let legacyLastDay = '';

const WEEKDAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function shanghaiNow() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  return {
    day: `${get('year')}-${get('month')}-${get('day')}`,
    hour: Number(get('hour')),
    minute: Number(get('minute')),
    weekday: WEEKDAY[get('weekday')] || 1,
  };
}

async function tick() {
  if (busy) return;
  // 后台任务过滤：只有 tenant runtime bundle 的 jobs 包含该任务时才调度。
  // 未命中快照（存量 default 租户）时 isJobEnabledForTenant 返回 true，保持既有行为。
  const schedulerTenant = process.env.LGCT_DEFAULT_TENANT_ID || 'default';
  if (!isJobEnabledForTenant(schedulerTenant, 'backup.scheduler')) return;
  busy = true;
  try {
    const cfg = await readBackupConfig();

    if (cfg && cfg.enabled) {
      if (isBackupSyncRunning()) return;
      const now = shanghaiNow();
      const nowMs = Date.now();
      const ref = cfg.lastRunAt
        ? new Date(cfg.lastRunAt).getTime()
        : cfg.updatedAt
          ? new Date(cfg.updatedAt).getTime()
          : 0;

      let due = false;
      if (cfg.scheduleMode === 'hourly') {
        const intervalMs = Math.max(1, cfg.intervalHours) * 60 * 60 * 1000;
        due = nowMs - ref >= intervalMs;
      } else {
        const target = new Date(
          `${now.day}T${pad(cfg.hour)}:${pad(cfg.minute)}:00+08:00`
        ).getTime();
        const weekdayOk = cfg.scheduleMode !== 'weekly' || now.weekday === cfg.weekday;
        due = weekdayOk && nowMs >= target && ref < target;
      }

      if (!due) return;
      await runBackupJob({ triggerType: 'schedule', config: cfg });
      return;
    }

    // 兼容：管理员尚未在页面保存配置时，沿用环境变量的每日 02:30
    if (!cfg && process.env.BACKUP_DB_URL) {
      const now = shanghaiNow();
      if (now.day === legacyLastDay) return;
      if (now.hour < LEGACY_HOUR || (now.hour === LEGACY_HOUR && now.minute < LEGACY_MINUTE)) return;
      if (isBackupSyncRunning()) return;
      legacyLastDay = now.day;
      await runBackupJob({ triggerType: 'schedule', config: null });
    }
  } catch (err: any) {
    console.error('[backup] 定时备份失败：', err?.message || err);
  } finally {
    busy = false;
  }
}

export function startBackupScheduler() {
  if (timer) return;
  timer = setInterval(() => {
    void tick();
  }, CHECK_INTERVAL_MS);
  timer.unref?.();
  console.log('[backup] 定时备份已启动：每分钟检查一次配置（小时/每天/每周）');
}
