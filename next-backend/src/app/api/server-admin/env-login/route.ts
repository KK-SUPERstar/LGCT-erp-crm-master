import { NextRequest } from 'next/server';
import { loginServerAdminEnvOnly } from '@/lib/auth/serverAdmin';
import { ok, fail } from '@/lib/http/response';
import { clientIp, rateLimit } from '@/lib/http/rateLimit';
import {
  ADMIN_AUDIT_ACTIONS,
  recordServerAdminAudit,
} from '@/lib/audit/serverAdminAudit';

export const dynamic = 'force-dynamic';

/**
 * 独立运维控制平面登录配额：比业务后台更严格。
 * 该入口只接受环境变量凭据，不允许使用业务库账号撞库。
 */
const IP_LIMIT = 8;
const ACCOUNT_LIMIT = 5;
const WINDOW_MS = 15 * 60 * 1000;

function tooMany(retryAfterSec: number) {
  const res = fail('尝试过于频繁，请稍后再试', 429);
  res.headers.set('Retry-After', String(retryAfterSec));
  return res;
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const account = String(body?.username || '').trim().toLowerCase().slice(0, 64);

  const ip = clientIp(req);
  const ipBucket = rateLimit(`ops-env:ip:${ip}`, IP_LIMIT, WINDOW_MS);
  if (!ipBucket.ok) return tooMany(ipBucket.retryAfterSec);

  if (account) {
    const accountBucket = rateLimit(
      `ops-env:acct:${ip}:${account}`,
      ACCOUNT_LIMIT,
      WINDOW_MS
    );
    if (!accountBucket.ok) return tooMany(accountBucket.retryAfterSec);
  }

  try {
    const result = await loginServerAdminEnvOnly(body?.username, body?.password);
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.LOGIN_SUCCESS,
      status: 'success',
      actor: result.identity,
      message: '运维管理员通过环境变量凭据登录',
    });
    const res = ok(result, '运维管理员登录成功');
    res.headers.set('Cache-Control', 'no-store');
    return res;
  } catch (err: any) {
    await recordServerAdminAudit(req, {
      action: ADMIN_AUDIT_ACTIONS.LOGIN_FAILURE,
      status: 'failure',
      actor: { email: account || null, via: 'env' },
      message: err?.message || '运维管理员登录失败',
    });
    return fail(err?.message || '运维管理员登录失败', err?.status || 500);
  }
}
