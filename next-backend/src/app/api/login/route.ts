import { NextResponse } from 'next/server';
import { login, authenticate } from '@/lib/auth';
import { ok, fail } from '@/lib/http/response';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const { email, password, remember } = body;

  if (!email || !password) {
    return fail('Invalid/Missing credentials.', 409);
  }

  try {
    const result = await login({ email, password, remember });
    return ok(result, 'Successfully login user');
  } catch (err: any) {
    return fail(err.message || '登录失败', err.status || 500);
  }
}
