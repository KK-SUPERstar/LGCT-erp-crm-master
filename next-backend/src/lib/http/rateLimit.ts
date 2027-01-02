/**
 * 进程内固定窗口限流（最小防护）。
 *
 * 仅用于登录等低配额端点，挡住撞库与暴力破解。状态在内存里，多实例部署时
 * 各实例独立计数、不共享；若将来横向扩容需要精确配额，应换成 Redis 等共享存储。
 *
 * key 由调用方拼装（如 `login:<ip>` / `login:<ip>:<account>`），调用方需保证
 * key 长度可控，避免被超长输入撑爆 Map。
 */
interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/** 上限保护：避免被大量随机 key 打爆内存 */
const MAX_KEYS = 10_000;

export interface RateLimitResult {
  ok: boolean;
  /** 距离窗口重置的秒数，ok 为 0 */
  retryAfterSec: number;
}

/** 测试逃生阀：ERP_RATE_LIMIT_DISABLED=1 时整体停用进程内限流。
 *  仅限本地/测试会话（自动化全量跑批会产生超过窗口配额的合法登录）；
 *  生产环境严禁配置该变量——限流仍默认开启（挡撞库与暴力破解）。 */
function rateLimitDisabled(): boolean {
  return String(process.env.ERP_RATE_LIMIT_DISABLED || '').trim() === '1';
}

if (rateLimitDisabled()) console.warn('[rateLimit] ERP_RATE_LIMIT_DISABLED=1：进程内限流已整体停用（测试逃生阀，仅限本地/测试会话，生产严禁配置）');

export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  if (rateLimitDisabled()) return { ok: true, retryAfterSec: 0 };

  if (buckets.size >= MAX_KEYS) {
    // 先清理过期桶；仍超限则整体清空（宁可放行也不 OOM）
    for (const [k, b] of buckets) {
      if (b.resetAt <= now) buckets.delete(k);
    }
    if (buckets.size >= MAX_KEYS) buckets.clear();
  }

  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfterSec: 0 };
  }

  current.count += 1;
  if (current.count > limit) {
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((current.resetAt - now) / 1000)) };
  }
  return { ok: true, retryAfterSec: 0 };
}

/**
 * 来源 IP 解析：只信任本服务入口（server.js）写入的 x-real-ip。
 *
 * 客户端可任意伪造 X-Forwarded-For / X-Real-IP，直接读取转发头会让限流
 * 被「每请求换一个伪造 IP」完全绕过。生产启动入口 server.js 会在进入 Next
 * 之前用 socket 对端地址（或按 TRUSTED_PROXY_COUNT 从可信代理链计算）覆盖
 * x-real-ip / x-forwarded-for，因此这里只读 x-real-ip。
 */
export function clientIp(req: Request): string {
  return (req.headers.get('x-real-ip') || 'unknown').slice(0, 64);
}