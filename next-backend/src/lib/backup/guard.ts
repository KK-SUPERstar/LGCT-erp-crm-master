/**
 * 数据库备份接口的访问控制：管理员角色 + 密码二次验证。
 *
 * 二次验证签发的 token 只放在内存/页面状态里（10 分钟有效），
 * 不能替代登录 token，也不能用于其他业务接口。
 */
import jwt from 'jsonwebtoken';
import type { NextResponse } from 'next/server';
import { authenticate, type Admin } from '@/lib/auth';
import { forbidden, unauthorized } from '@/lib/http/response';

const SECRET = () => process.env.JWT_SECRET || 'JWT_SECRET';

/** 允许操作数据库备份的角色 */
export const BACKUP_ADMIN_ROLES = ['owner', 'admin'];

export function isBackupAdmin(admin: Admin | null): boolean {
  return Boolean(admin && BACKUP_ADMIN_ROLES.includes(admin.role));
}

export function signVerifyToken(adminId: string): string {
  return jwt.sign({ id: adminId, purpose: 'backup' }, SECRET(), { expiresIn: '10m' });
}

type GuardResult = { admin: Admin; error: null } | { admin: null; error: NextResponse };

export async function requireBackupAdmin(req: Request): Promise<GuardResult> {
  const admin = await authenticate(req);
  if (!admin) return { admin: null, error: unauthorized() };
  if (!isBackupAdmin(admin)) {
    return { admin: null, error: forbidden('仅管理员账号可以操作数据库备份') };
  }
  const token = (req.headers.get('x-backup-verify') || '').trim();
  if (!token) {
    return { admin: null, error: forbidden('请先输入管理员密码完成二次验证') };
  }
  try {
    const payload: any = jwt.verify(token, SECRET());
    if (payload?.purpose !== 'backup' || String(payload?.id) !== String(admin._id)) {
      throw new Error('mismatch');
    }
  } catch {
    return { admin: null, error: forbidden('二次验证已失效，请重新输入管理员密码') };
  }
  return { admin, error: null };
}
