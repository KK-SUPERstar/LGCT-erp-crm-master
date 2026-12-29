/**
 * 认证：JWT 校验 + 会话管理（与旧 backend 的 isValidAuthToken / login / logout 对齐）。
 */
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { queryOne, query, execute } from '@/lib/db/pool';
import { resolvePermissions, MODULES } from '@/lib/permissions';
import { genId } from '@/lib/db/num';
import { jwtSecret } from './secret';
import { readTokenFromCookie } from './cookie';
import { sanitizeTenant } from '@/lib/db/tenant';
import {
  effectiveModulesForTenant,
  getTenantRuntimeSummary,
  isTenantUsable,
  loadRuntimeBundles,
} from '@/lib/tenant-runtime';

export interface Admin {
  _id: string;
  name: string;
  surname?: string;
  email: string;
  role: string;
  enabled: boolean;
  permissions?: string[];
  permissionMode?: string;
  photo?: string;
  /** 租户标识（多租户隔离用）；缺省为 'default' */
  tenantId?: string;
}

/** 从 Authorization: Bearer <token> 提取并校验，返回 admin 或 null */
export async function authenticate(req: Request): Promise<Admin | null> {
  const authHeader = req.headers.get('authorization');
  const headerToken = authHeader && authHeader.split(' ')[1];
  // Cookie 通道（Web 端 HttpOnly，JS 读不到）；header 通道供桌面端/移动端使用
  const token = headerToken || readTokenFromCookie(req);
  if (!token) return null;

  let verified: any;
  try {
    verified = jwt.verify(token, jwtSecret());
  } catch {
    return null;
  }

  const admin = await queryOne<any>(
    `SELECT * FROM "admins" WHERE "_id" = $1 AND "removed" = false LIMIT 1`,
    [verified.id]
  );
  if (!admin) return null;
  if (admin.enabled === false) return null;

  // 会话管理：token 必须在 loggedSessions 里
  const pw = await queryOne<any>(
    `SELECT * FROM "adminpasswords" WHERE "user" = $1 AND "removed" = false LIMIT 1`,
    [verified.id]
  );
  const loggedSessions: string[] = pw?.loggedSessions || [];
  if (!loggedSessions.includes(token)) return null;

  return {
    _id: admin._id,
    name: admin.name,
    surname: admin.surname,
    email: admin.email,
    role: admin.role,
    enabled: admin.enabled,
    permissions: admin.permissions || [],
    permissionMode: admin.permissionMode,
    photo: admin.photo,
    tenantId: sanitizeTenant(admin.tenant_id),
  };
}

export interface LoginInput {
  email: string;
  password: string;
  remember?: boolean;
}

/**
 * 「记住我」有效期（天）。
 * 历史实现是 365 天，令牌一旦泄露就有整年窗口；14 天在免登录体验与安全之间取平衡。
 */
export const REMEMBER_DAYS = 14;

/** 登录：校验密码，签发 JWT，写入 loggedSessions */
export async function login(input: LoginInput) {
  const keyword = String(input.email || '').trim();
  const admin = await queryOne<any>(
    /@/.test(keyword)
      ? `SELECT * FROM "admins" WHERE "email" = $1 AND "removed" = false LIMIT 1`
      : `SELECT * FROM "admins" WHERE "name" = $1 AND "removed" = false LIMIT 1`,
    [keyword]
  );
  // 账号不存在 / 已禁用 / 密码错误：统一 401 + 同一文案，
  // 避免攻击者通过状态码或文案差异枚举有效账号（含被禁用账号）。
  const invalid = () => {
    const err: any = new Error('账号或密码错误');
    err.status = 401;
    return err;
  };
  if (!admin) throw invalid();

  const pw = await queryOne<any>(
    `SELECT * FROM "adminpasswords" WHERE "user" = $1 AND "removed" = false LIMIT 1`,
    [admin._id]
  );

  const isMatch = await bcrypt.compare((pw?.salt || '') + input.password, pw?.password || '');
  if (!isMatch || !admin.enabled) throw invalid();

  // B-018：接口模式先拉取控制平面快照（ETag/TTL 节流），再校验租户可用性
  await loadRuntimeBundles();
  if (!isTenantUsable(admin.tenant_id)) {
    const err: any = new Error('租户已停用，无法登录');
    err.status = 403;
    throw err;
  }

  const tenantId = sanitizeTenant(admin.tenant_id);
  const token = jwt.sign({ id: admin._id, tid: tenantId }, jwtSecret(), {
    expiresIn: input.remember ? REMEMBER_DAYS * 24 + 'h' : '24h',
  });

  // 追加到 loggedSessions（JSONB 数组）
  await execute(
    `UPDATE "adminpasswords"
     SET "loggedSessions" = COALESCE("loggedSessions", '[]'::jsonb) || to_jsonb($2::text)
     WHERE "user" = $1`,
    [admin._id, token]
  );

  return {
    _id: admin._id,
    name: admin.name,
    surname: admin.surname,
    role: admin.role,
    permissions: admin.permissions || [],
    modules: effectiveModulesForTenant(tenantId, resolvePermissions(admin)),
    allModules: MODULES,
    tenantRuntime: getTenantRuntimeSummary(tenantId),
    email: admin.email,
    photo: admin.photo,
    token,
    maxAge: input.remember ? REMEMBER_DAYS : null,
  };
}

/** 登出：从 loggedSessions 移除当前 token */
export async function logout(admin: Admin, token: string) {
  await execute(
    `UPDATE "adminpasswords"
     SET "loggedSessions" = (
       SELECT COALESCE(jsonb_agg(e), '[]'::jsonb)
       FROM jsonb_array_elements_text(COALESCE("loggedSessions", '[]'::jsonb)) AS e
       WHERE e <> $2
     )
     WHERE "user" = $1`,
    [admin._id, token]
  );
}

/** 设置密码（bcrypt(salt+password)） */
export function hashPassword(salt: string, password: string): string {
  return bcrypt.hashSync(salt + password);
}

export { genId };
