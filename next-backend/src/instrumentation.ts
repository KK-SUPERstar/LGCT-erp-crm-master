/**
 * Next.js 进程启动钩子：注册进程内定时备份（仅 Node.js 运行时）。
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { startBackupScheduler } = await import('@/lib/db/backup-scheduler');
  startBackupScheduler();
}
