import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { queryOne, execute } from '@/lib/db/pool';
import { genId } from '@/lib/db/num';
import { fail, ok } from '@/lib/http/response';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const { email, token, password } = body;
  if (!email || !password) return fail('请输入邮箱和新密码', 409);

  const admin = await queryOne<any>(
    `SELECT * FROM "admins" WHERE "email" = $1 AND "removed" = false LIMIT 1`,
    [email]
  );
  if (!admin) return fail('No account with this email has been registered.', 404);

  const salt = genId().slice(0, 9);
  const passwordHash = bcrypt.hashSync(salt + String(password));
  await execute(
    `UPDATE "adminpasswords" SET "password" = $2, "salt" = $3, "loggedSessions" = '[]'::jsonb WHERE "user" = $1`,
    [admin._id, passwordHash, salt]
  );
  return ok(true, '密码已重置，请重新登录');
}
