import { NextRequest } from 'next/server';
import { loginServerAdminEnvOnly } from '@/lib/auth/serverAdmin';
import { ok, fail } from '@/lib/http/response';
import { clientIp, rateLimit } from '@/lib/http/rateLimit';

export const dynamic = 'force-dynamic';

/**
 * 后端管理页专用登录：只认部署环境变量里的服务端管理凭据。
 * 不查询 admins / adminpasswords 表，与 ERP 业务账号完全隔离。
 */
const IP_LIMIT = 10;
const ACCOUNT_LIMIT = 5;
const WINDOW_MS = 15 * 60 * 1000;

function tooMany(retryAfterSec: number) {
  const res = fail('尝试过于频繁，请稍后再试', 429);
  res.headers.set('Retry-After', String(retryAfterSec));
  return res;
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const account = String(body?.username || '').trim().slice(0, 64);

  const ip = clientIp(req);
  const ipBucket = rateLimit(`srvadminenv:ip:${ip}`, IP_LIMIT, WINDOW_MS);
  if (!ipBucket.ok) return tooMany(ipBucket.retryAfterSec);

  if (account) {
    const accountBucket = rateLimit(`srvadminenv:acct:${ip}:${account}`, ACCOUNT_LIMIT, WINDOW_MS);
    if (!accountBucket.ok) return tooMany(accountBucket.retryAfterSec);
  }

  try {
    const result = await loginServerAdminEnvOnly(account, body?.password);
    return ok(result, '服务端管理登录成功');
  } catch (err: any) {
    return fail(err?.message || '服务端管理登录失败', err?.status || 500);
  }
}
