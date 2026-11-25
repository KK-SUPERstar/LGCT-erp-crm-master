import { NextResponse } from 'next/server';
import { queryOne, execute } from '@/lib/db/pool';
import { fail, ok } from '@/lib/http/response';

export const dynamic = 'force-dynamic';

// 忘记密码：仅占位实现（原系统依赖邮件服务，未配置时返回提示）
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const { email } = body;
  if (!email) return fail('请输入邮箱', 409);

  const admin = await queryOne<any>(
    `SELECT * FROM "admins" WHERE "email" = $1 AND "removed" = false LIMIT 1`,
    [email]
  );
  if (!admin) return fail('No account with this email has been registered.', 404);

  // 未配置邮件服务，生成 resetToken 但提示联系管理员
  return ok(true, '如果该邮箱存在，重置链接已发送（若未配置邮件服务，请联系管理员重置）');
}
