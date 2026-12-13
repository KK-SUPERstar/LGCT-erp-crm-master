/**
 * Next.js 进程启动钩子：密钥自检 + 注册进程内定时备份（仅 Node.js 运行时）。
 *
 * 密钥自检放在最前面：JWT_SECRET 缺失或强度不足时直接抛错让进程启动失败，
 * 避免带着公开字面量密钥上线（可伪造任意身份令牌）。
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  const { assertSecretsConfigured } = await import('@/lib/auth/secret');
  assertSecretsConfigured();

  const { startBackupScheduler } = await import('@/lib/db/backup-scheduler');
  startBackupScheduler();
}