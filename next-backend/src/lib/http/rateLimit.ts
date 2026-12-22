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

export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();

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

/** 从请求头提取来源 IP；注意 X-Forwarded-For 可被客户端伪造，仅在可信代理后才有意义 */
export function clientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for') || '';
  const first = forwarded.split(',')[0]?.trim();
  if (first) return first.slice(0, 64);
  return (req.headers.get('x-real-ip') || 'unknown').slice(0, 64);
}