/**
 * 二次验证：校验当前登录管理员自己的账号密码，签发 10 分钟有效的备份操作令牌。
 */
import bcrypt from 'bcryptjs';
import { authenticate } from '@/lib/auth';
import { queryOne } from '@/lib/db/pool';
import { ok, fail, unauthorized, forbidden } from '@/lib/http/response';
import { isBackupAdmin, signVerifyToken } from '@/lib/backup/guard';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const admin = await authenticate(req);
  if (!admin) return unauthorized();
  if (!isBackupAdmin(admin)) return forbidden('仅管理员账号可以操作数据库备份');

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    /* 空请求体 */
  }
  const password = String(body?.password ?? '');
  if (!password) return fail('请输入当前管理员账号密码', 400);

  const pw = await queryOne<any>(
    `SELECT * FROM "adminpasswords" WHERE "user" = $1 AND "removed" = false LIMIT 1`,
    [admin._id]
  );
  const matched = pw ? await bcrypt.compare((pw.salt || '') + password, pw.password || '') : false;
  if (!matched) return fail('密码不正确，请重新输入', 403);

  return ok({ token: signVerifyToken(admin._id), expiresIn: 600 }, '验证通过，10 分钟内有效');
}
