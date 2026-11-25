/**
 * 认证：JWT 校验 + 会话管理（与旧 backend 的 isValidAuthToken / login / logout 对齐）。
 */
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { queryOne, query, execute } from '@/lib/db/pool';
import { resolvePermissions, MODULES } from '@/lib/permissions';
import { genId } from '@/lib/db/num';

const JWT_SECRET = () => process.env.JWT_SECRET || 'JWT_SECRET';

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
}

/** 从 Authorization: Bearer <token> 提取并校验，返回 admin 或 null */
export async function authenticate(req: Request): Promise<Admin | null> {
  const authHeader = req.headers.get('authorization');
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return null;

  let verified: any;
  try {
    verified = jwt.verify(token, JWT_SECRET());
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
  };
}

export interface LoginInput {
  email: string;
  password: string;
  remember?: boolean;
}

/** 登录：校验密码，签发 JWT，写入 loggedSessions */
export async function login(input: LoginInput) {
  const keyword = String(input.email || '').trim();
  const admin = await queryOne<any>(
    /@/.test(keyword)
      ? `SELECT * FROM "admins" WHERE "email" = $1 AND "removed" = false LIMIT 1`
      : `SELECT * FROM "admins" WHERE "name" = $1 AND "removed" = false LIMIT 1`,
    [keyword]
  );
  if (!admin) {
    const err: any = new Error('No account with this email has been registered.');
    err.status = 404;
    throw err;
  }

  const pw = await queryOne<any>(
    `SELECT * FROM "adminpasswords" WHERE "user" = $1 AND "removed" = false LIMIT 1`,
    [admin._id]
  );
  if (!admin.enabled) {
    const err: any = new Error('Your account is disabled, contact your account administrator');
    err.status = 409;
    throw err;
  }

  const isMatch = await bcrypt.compare((pw?.salt || '') + input.password, pw?.password || '');
  if (!isMatch) {
    const err: any = new Error('Invalid credentials.');
    err.status = 403;
    throw err;
  }

  const token = jwt.sign({ id: admin._id }, JWT_SECRET(), {
    expiresIn: input.remember ? 365 * 24 + 'h' : '24h',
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
    modules: resolvePermissions(admin),
    allModules: MODULES,
    email: admin.email,
    photo: admin.photo,
    token,
    maxAge: input.remember ? 365 : null,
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
