import { NextRequest } from 'next/server';
import { loginServerAdmin } from '@/lib/auth/serverAdmin';
import { ok, fail } from '@/lib/http/response';
import { clientIp, rateLimit } from '@/lib/http/rateLimit';
import {
  ADMIN_AUDIT_ACTIONS,
  recordServerAdminAudit,
} from '@/lib/audit/serverAdminAudit';

export const dynamic = 'force-dynamic';

/** 服务端管理员登录配额：比业务登录更严（这是最高权限入口） */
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
  const account = String(body?.username || body?.email || '').trim().toLowerCase().slice(0, 64);

  const ip = clientIp(req);
  const ipBucket = rateLimit(`srvadmin:ip:${ip}`, IP_LIMIT, WINDOW_MS);
  if (!ipBucket.ok) return tooMany(ipBucket.retryAfterSec);

  if (account) {
    const accountBucket = rateLimit(`srvadmin:acct:${ip}:${account}`, ACCOUNT_LIMIT, WINDOW_MS);
    if (!accountBucket.ok) return tooMany(accountBucket.retryAfterSec);
  }

  try {
    const result = await loginServerAdmin(body?.username || body?.email, body?.password);
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.LOGIN_SUCCESS,
      status: 'success',
      actor: result.identity,
      message: '服务端管理员登录成功',
    });
    return ok(result, '服务端管理员登录成功');
  } catch (err: any) {
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.LOGIN_FAILURE,
      status: 'failure',
      actor: { email: account || null },
      message: err?.message || '服务端管理员登录失败',
    });
    return fail(err?.message || '服务端管理员登录失败', err?.status || 500);
  }
}