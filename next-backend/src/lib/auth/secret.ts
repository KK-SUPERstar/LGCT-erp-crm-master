/**
 * JWT 签名密钥的统一入口（fail-closed）。
 *
 * 历史实现是 `process.env.JWT_SECRET || 'JWT_SECRET'`：一旦环境变量缺失，
 * 任何人都能用公开字面量伪造任意身份（含 owner）的令牌；crypto.ts 又用同一个
 * 密钥派生 AES-256-GCM 密钥来加密数据库连接密码，等于把配置库凭据一并交出。
 * 这里改为缺失或长度不足即抛错，由 instrumentation 在启动期触发，让进程
 * 直接失败而不是等到第一次登录才 500。
 */
const MIN_LENGTH = 32;

let cached: string | null = null;

export function jwtSecret(): string {
  if (cached) return cached;
  const value = String(process.env.JWT_SECRET || '').trim();
  if (value.length < MIN_LENGTH) {
    throw new Error(
      `JWT_SECRET 未配置或长度不足 ${MIN_LENGTH} 字符（当前 ${value.length}），拒绝签发/校验令牌`
    );
  }
  cached = value;
  return value;
}

/** 启动期自检：密钥不可用时立刻失败，避免带病上线 */
export function assertSecretsConfigured(): void {
  jwtSecret();
}