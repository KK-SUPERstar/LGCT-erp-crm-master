import { fail, ok } from '@/lib/http/response';

export const dynamic = 'force-dynamic';

// 忘记密码：仅占位实现（原系统依赖邮件服务，未配置时返回提示）
// 安全：无论邮箱是否存在都返回同一 200 通用文案，避免账号枚举（状态码/文案差异即枚举预言机）
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const { email } = body;
  if (!email) return fail('请输入邮箱', 400);

  // 未配置邮件服务，占位：不查询/不暴露账号是否存在
  return ok(true, '如果该邮箱存在，重置链接已发送（若未配置邮件服务，请联系管理员重置）');
}