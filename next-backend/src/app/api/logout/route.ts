import { authenticate, logout } from '@/lib/auth';
import { AUTH_COOKIE, cookieOptions, readTokenFromCookie } from '@/lib/auth/cookie';
import { ok, unauthorized } from '@/lib/http/response';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const admin = await authenticate(req);
  if (!admin) return unauthorized();

  const authHeader = req.headers.get('authorization');
  const token = (authHeader && authHeader.split(' ')[1]) || readTokenFromCookie(req);
  if (token) await logout(admin, token);

  const res = ok(true, 'Successfully logout');
  // 清除 HttpOnly Cookie（maxAge=0 立即过期）
  res.cookies.set(AUTH_COOKIE, '', { ...cookieOptions(0), maxAge: 0 });
  return res;
}