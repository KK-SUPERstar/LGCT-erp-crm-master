import { login } from '@/lib/auth';
import { AUTH_COOKIE, cookieOptions, readTokenFromCookie } from '@/lib/auth/cookie';
import { ok, fail } from '@/lib/http/response';
import { clientIp, rateLimit } from '@/lib/http/rateLimit';

export const dynamic = 'force-dynamic';

/**
 * 登录配额（最小防护）：历史实现无任何速率限制，可无限撞库。
 * 单 IP 15 分钟 20 次；单 IP + 账号 15 分钟 10 次（同一 IP 换账号撞库也受限）。
 */
const IP_LIMIT = 20;
const ACCOUNT_LIMIT = 10;
const WINDOW_MS = 15 * 60 * 1000;

function tooMany(retryAfterSec: number) {
  const res = fail('尝试过于频繁，请稍后再试', 429);
  res.headers.set('Retry-After', String(retryAfterSec));
  return res;
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const { email, password, remember } = body;

  if (!email || !password) {
    return fail('请输入账号和密码', 400);
  }

  const ip = clientIp(req);
  const account = String(email).trim().toLowerCase().slice(0, 64);

  const ipBucket = rateLimit(`login:ip:${ip}`, IP_LIMIT, WINDOW_MS);
  if (!ipBucket.ok) return tooMany(ipBucket.retryAfterSec);

  const accountBucket = rateLimit(`login:acct:${ip}:${account}`, ACCOUNT_LIMIT, WINDOW_MS);
  if (!accountBucket.ok) return tooMany(accountBucket.retryAfterSec);

  try {
    const result = await login({ email, password, remember });
    const res = ok(result, 'Successfully login user');
    // HttpOnly Cookie：前端 JS 读不到 token，XSS 无法直接窃取会话。
    // maxAge 与 JWT 有效期一致（remember → REMEMBER_DAYS，否则会话级）。
    res.cookies.set(
      AUTH_COOKIE,
      result.token,
      cookieOptions(result.maxAge ? result.maxAge * 24 * 60 * 60 : undefined)
    );
    return res;
  } catch (err: any) {
    return fail(err.message || '登录失败', err.status || 500);
  }
}

/** 供调试/自检：当前请求是否带 Cookie 通道 */
export async function GET(req: Request) {
  return ok({ cookiePresent: Boolean(readTokenFromCookie(req)) });
}