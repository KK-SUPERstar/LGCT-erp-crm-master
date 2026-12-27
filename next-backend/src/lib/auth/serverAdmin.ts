/**
 * 服务端管理员认证。
 *
 * 与 ERP 业务登录隔离：校验 owner/admin 账号后签发独立 JWT（scope=server-admin），
 * 不写入 adminpasswords.loggedSessions，因此切换数据库后当前管理会话仍然有效，
 * 便于在连接配错时立即恢复。
 *
 * 如果配置了 SERVER_ADMIN_USER / SERVER_ADMIN_PASSWORD（或独立运维入口的
 * OPS_ADMIN_USER / OPS_ADMIN_PASSWORD），也允许使用这组不依赖数据库的应急凭据登录。
 */
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { queryOne } from '@/lib/db/pool';
import { jwtSecret } from './secret';

export interface ServerAdminIdentity {
  id: string;
  name: string;
  email: string;
  role: string;
  via: 'db' | 'env';
}

function sign(identity: Omit<ServerAdminIdentity, 'via'>, via: 'db' | 'env') {
  return jwt.sign({ ...identity, scope: 'server-admin', via }, jwtSecret(), {
    expiresIn: '2h',
  });
}

function safeEqual(a: string, b: string) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function envCredentials() {
  // 独立运维控制平面优先使用 OPS_ADMIN_*；未单独配置时兼容既有 SERVER_ADMIN_*。
  const user = String(
    process.env.OPS_ADMIN_USER?.trim() || process.env.SERVER_ADMIN_USER?.trim() || ''
  );
  const password = String(
    process.env.OPS_ADMIN_PASSWORD || process.env.SERVER_ADMIN_PASSWORD || ''
  );
  return { user, password };
}

function tryEnvLogin(username: string, password: string): string | null {
  const { user: envUser, password: envPassword } = envCredentials();
  if (!envUser || !envPassword) return null;
  if (!safeEqual(username, envUser) || !safeEqual(password, envPassword)) return null;
  return sign(
    {
      id: 'env-server-admin',
      name: 'Ops Admin',
      email: envUser,
      role: 'owner',
    },
    'env'
  );
}

/**
 * 独立运维入口专用登录：只接受环境变量应急凭据，不回退到业务库 owner/admin。
 * 用于 /admin 控制平面，避免数据库账号同时成为基础设施运维入口。
 */
export async function loginServerAdminEnvOnly(
  username: string,
  password: string
): Promise<{ token: string; identity: ServerAdminIdentity }> {
  const account = String(username || '').trim();
  const pwd = String(password || '');
  if (!account || !pwd) {
    throw Object.assign(new Error('请输入运维管理员账号和密码'), { status: 400 });
  }

  const token = tryEnvLogin(account, pwd);
  if (!token) {
    throw Object.assign(new Error('运维管理员账号或密码不正确'), { status: 403 });
  }

  return {
    token,
    identity: {
      id: 'env-server-admin',
      name: 'Ops Admin',
      email: account,
      role: 'owner',
      via: 'env',
    },
  };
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

  // 登录文案统一：账号不存在 / 已停用 / 密码错误 / 角色不符 均返回同 403 同文案，
  // 避免通过响应差异枚举有效账号。注意：server-admin token 不写入 loggedSessions，
  // 签发后 2 小时内不可撤销（设计使然：库切换恢复场景），属已知限制。
  const invalidAdmin = () =>
    Object.assign(new Error('管理员账号或密码不正确'), { status: 403 });

  const admin = await queryOne<any>(
    `SELECT * FROM "admins" WHERE ("email" = $1 OR "name" = $1) AND "removed" = false LIMIT 1`,
    [account]
  );
  if (!admin || admin.enabled === false) throw invalidAdmin();

  const pw = await queryOne<any>(
    `SELECT * FROM "adminpasswords" WHERE "user" = $1 AND "removed" = false LIMIT 1`,
    [admin._id]
  );
  const isMatch = await bcrypt.compare((pw?.salt || '') + pwd, pw?.password || '');
  if (!isMatch) throw invalidAdmin();
  if (!['owner', 'admin'].includes(String(admin.role))) throw invalidAdmin();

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
    const payload: any = jwt.verify(token, jwtSecret());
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
