/**
 * 服务端管理员认证。
 *
 * 与 ERP 业务登录隔离：校验 owner/admin 账号后签发独立 JWT（scope=server-admin），
 * 不写入 adminpasswords.loggedSessions，因此切换数据库后当前管理会话仍然有效，
 * 便于在连接配错时立即恢复。
 *
 * 如果配置了 SERVER_ADMIN_USER / SERVER_ADMIN_PASSWORD，也允许使用这组
 * 不依赖数据库的应急凭据登录。
 */
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { queryOne } from '@/lib/db/pool';

const JWT_SECRET = () => process.env.JWT_SECRET || 'JWT_SECRET';

export interface ServerAdminIdentity {
  id: string;
  name: string;
  email: string;
  role: string;
  via: 'db' | 'env';
}

function sign(identity: Omit<ServerAdminIdentity, 'via'>, via: 'db' | 'env') {
  return jwt.sign({ ...identity, scope: 'server-admin', via }, JWT_SECRET(), {
    expiresIn: '2h',
  });
}

function safeEqual(a: string, b: string) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function tryEnvLogin(username: string, password: string): string | null {
  const envUser = String(process.env.SERVER_ADMIN_USER || '').trim();
  const envPassword = String(process.env.SERVER_ADMIN_PASSWORD || '');
  if (!envUser || !envPassword) return null;
  if (!safeEqual(username, envUser) || !safeEqual(password, envPassword)) return null;
  return sign(
    {
      id: 'env-server-admin',
      name: 'Server Admin',
      email: envUser,
      role: 'owner',
    },
    'env'
  );
}

export async function loginServerAdmin(
  username: string,
  password: string
): Promise<{ token: string; identity: ServerAdminIdentity }> {
  const account = String(username || '').trim();
  const pwd = String(password || '');
  if (!account || !pwd) {
    throw Object.assign(new Error('请输入管理员账号和密码'), { status: 400 });
  }

  const envToken = tryEnvLogin(account, pwd);
  if (envToken) {
    return {
      token: envToken,
      identity: {
        id: 'env-server-admin',
        name: 'Server Admin',
        email: account,
        role: 'owner',
        via: 'env',
      },
    };
  }

  const admin = await queryOne<any>(
    `SELECT * FROM "admins" WHERE ("email" = $1 OR "name" = $1) AND "removed" = false LIMIT 1`,
    [account]
  );
  if (!admin || admin.enabled === false) {
    throw Object.assign(new Error('账号不存在或已被停用'), { status: 403 });
  }
  if (!['owner', 'admin'].includes(String(admin.role))) {
    throw Object.assign(new Error('仅 owner / admin 可进入服务端管理'), { status: 403 });
  }
  const pw = await queryOne<any>(
    `SELECT * FROM "adminpasswords" WHERE "user" = $1 AND "removed" = false LIMIT 1`,
    [admin._id]
  );
  const isMatch = await bcrypt.compare((pw?.salt || '') + pwd, pw?.password || '');
  if (!isMatch) {
    throw Object.assign(new Error('管理员账号或密码不正确'), { status: 403 });
  }

  const identity: ServerAdminIdentity = {
    id: String(admin._id),
    name: String(admin.name || ''),
    email: String(admin.email || ''),
    role: String(admin.role || ''),
    via: 'db',
  };
  return { token: sign(identity, 'db'), identity };
}

export function requireServerAdmin(req: Request): ServerAdminIdentity | null {
  const header = req.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return null;
  try {
    const payload: any = jwt.verify(token, JWT_SECRET());
    if (payload?.scope !== 'server-admin') return null;
    return {
      id: String(payload.id || ''),
      name: String(payload.name || ''),
      email: String(payload.email || ''),
      role: String(payload.role || ''),
      via: payload.via === 'env' ? 'env' : 'db',
    };
  } catch {
    return null;
  }
}
