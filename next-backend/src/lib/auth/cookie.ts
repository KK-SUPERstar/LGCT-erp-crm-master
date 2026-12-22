/**
 * 认证 Cookie（Web 端 HttpOnly 通道）。
 *
 * 历史实现把长效 Bearer token 存进 localStorage：任意 XSS 都能读走并直接接管账号。
 * 现在 Web 端改由 HttpOnly Cookie 承载（JS 读不到），桌面端/移动端仍走
 * Authorization 头（它们没有 Cookie 语义）。
 *
 * 跨域部署（前端与后端不同源）时 Cookie 属第三方 Cookie，需要：
 *   AUTH_COOKIE_SAMESITE=none
 *   AUTH_COOKIE_SECURE=true
 * 否则浏览器不会带上 Cookie。
 */
export const AUTH_COOKIE = 'erp_token';

export interface AuthCookieOptions {
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'strict' | 'lax' | 'none';
  path: string;
  maxAge?: number;
}

export function cookieOptions(maxAgeSec?: number): AuthCookieOptions {
  const secure =
    String(process.env.AUTH_COOKIE_SECURE || (process.env.NODE_ENV === 'production' ? 'true' : 'false'))
      .trim()
      .toLowerCase() === 'true';
  const raw = String(process.env.AUTH_COOKIE_SAMESITE || 'strict').trim().toLowerCase();
  const sameSite: 'strict' | 'lax' | 'none' =
    raw === 'none' || raw === 'lax' ? (raw as 'lax' | 'none') : 'strict';

  return {
    httpOnly: true,
    secure,
    sameSite,
    path: '/',
    ...(Number.isFinite(maxAgeSec) && maxAgeSec && maxAgeSec > 0 ? { maxAge: Math.floor(maxAgeSec) } : {}),
  };
}

/** 从 Cookie 头解析认证令牌（不依赖 next/headers，便于在纯 Request 上下文使用） */
export function readTokenFromCookie(req: Request): string | null {
  const raw = req.headers.get('cookie') || '';
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() !== AUTH_COOKIE) continue;
    const value = part.slice(idx + 1).trim();
    if (!value) return null;
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return null;
}