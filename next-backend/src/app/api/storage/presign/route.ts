/**
 * 为登录用户签发 TOS 对象上传/下载 URL。
 * 客户端使用返回的 URL 直连 TOS，不经由本服务代理文件流量。
 */
import { authenticate } from '@/lib/auth';
import { fail, ok, unauthorized } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { presignTosUrl, type TosPresignMethod } from '@/lib/storage/tos-signer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const admin = await authenticate(req);
  if (!admin) return unauthorized();

  const body = await json(req);
  const method = String(body?.method || '').toUpperCase();
  if (method !== 'PUT' && method !== 'GET') {
    return fail('method 仅支持 PUT（上传）或 GET（下载）');
  }

  try {
    const result = presignTosUrl({ method: method as TosPresignMethod, key: body?.key });
    const response = ok(result, '预签名 URL 生成成功');
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (err: any) {
    return fail(err?.message || '预签名 URL 生成失败', err?.status || 500);
  }
}
