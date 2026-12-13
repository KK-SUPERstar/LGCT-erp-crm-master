/**
 * CSRF 防护（Cookie 通道专用）。
 *
 * 为什么只校验 Cookie 通道：Authorization 头不会被浏览器自动跨站携带，
 * 只有 Cookie 会自动带上，所以只有 Cookie 会话存在 CSRF 风险。
 *
 * 策略：Cookie 会话 + 存在 Origin 且不在白名单 → 拒绝。
 * SameSite=Strict 已能挡大部分场景，这里是第二层（防止 SameSite 被放宽为 None）。
 */
import { readTokenFromCookie } from '@/lib/auth/cookie';
import { fail } from '@/lib/http/response';

const DEFAULT_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000'];

function allowedOrigins(): string[] {
  const raw = String(process.env.CORS_ALLOWED_ORIGINS || '').trim();
  if (!raw) return DEFAULT_ORIGINS;
  return raw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

/** 返回 null 表示放行；返回 Response 表示拒绝 */
export function csrfGuard(req: Request): Response | null {
  const authHeader = req.headers.get('authorization') || '';
  if (authHeader.split(' ')[1]) return null; // header 通道，无 CSRF 风险
  if (!readTokenFromCookie(req)) return null; // 未登录，无会话可劫持

  const origin = req.headers.get('origin');
  if (!origin) return null; // 非浏览器客户端或同站导航
  if (allowedOrigins().includes(origin)) return null;

  return fail('跨站请求被拒绝', 403);
}