import { fail } from '@/lib/http/response';

export const dynamic = 'force-dynamic';

/**
 * 自助重置密码端点已停用（HTTP 410）。
 *
 * 历史实现从 body 解构了 token 却从未校验，且端点不要求登录：
 *   POST /api/resetpassword { email: "owner@x.com", password: "123456" }
 * 即可完成任意账号接管。由于本部署未配置邮件服务（forgetpassword 为占位实现，
 * 不生成也不投递 resetToken），该端点没有可用的令牌分发链路，故直接停用而不是
 * 保留一个"看似有校验"的壳。
 *
 * 替代路径：owner 通过「员工管理 → 重置密码」为员工重置；owner 自身密码由本人
 * 在「个人资料 → 修改密码」中修改。
 */
export async function POST() {
  return fail('该端点已停用，请联系管理员重置密码', 410);
}