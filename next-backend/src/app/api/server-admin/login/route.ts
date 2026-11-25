import { NextRequest } from 'next/server';
import { loginServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, fail } from '@/lib/http/response';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const result = await loginServerAdmin(body?.username || body?.email, body?.password);
    return ok(result, '服务端管理员登录成功');
  } catch (err: any) {
    return fail(err?.message || '服务端管理员登录失败', err?.status || 500);
  }
}
