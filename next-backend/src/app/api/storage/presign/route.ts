/**
 * 为登录用户签发 TOS 对象上传/下载 URL。
 * 客户端使用返回的 URL 直连 TOS，不经由本服务代理文件流量。
 */
import { authenticate } from '@/lib/auth';
import { fail, forbidden, ok, unauthorized } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { can } from '@/lib/permissions';
import {
  TOS_THUMBNAIL_PROCESS,
  presignTosUrl,
  type TosImageVariant,
  type TosPresignMethod,
} from '@/lib/storage/tos-signer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 只允许访问本系统已知的对象前缀，避免拿登录态读取任意 TOS 对象。 */
function storageScope(key: string, method: TosPresignMethod): string[] | null {
  if (key.startsWith('product/')) {
    // 商品图片：读权限覆盖商品、销售、采购、仓库；上传仍要求商品模块。
    return method === 'PUT' ? ['product'] : ['product', 'sale', 'purchase', 'inventory'];
  }
  if (key.startsWith('bill/')) {
    // 发票原件：财务、销售、发票岗位可读；上传要求发票或财务模块。
    return method === 'PUT' ? ['invoice', 'finance'] : ['invoice', 'finance', 'sale'];
  }
  return null;
}

export async function POST(req: Request) {
  const admin = await authenticate(req);
  if (!admin) return unauthorized();

  const body = await json(req);
  const method = String(body?.method || '').toUpperCase();
  if (method !== 'PUT' && method !== 'GET') {
    return fail('method 仅支持 PUT（上传）或 GET（下载）');
  }

  const variant = String(body?.variant || 'original') as TosImageVariant;
  if (variant !== 'original' && variant !== 'thumbnail') {
    return fail('variant 仅支持 original 或 thumbnail');
  }
  if (method === 'PUT' && variant !== 'original') {
    return fail('上传只支持 original 规格');
  }

  const key = String(body?.key || '').trim();
  const scope = storageScope(key, method as TosPresignMethod);
  if (!scope) return fail('不允许访问该存储对象', 403);
  if (variant === 'thumbnail' && !key.startsWith('product/')) {
    return fail('该对象不支持缩略图规格', 400);
  }
  if (!scope.some((module) => can(admin, module))) {
    return forbidden('当前账号没有访问该图片所属模块的权限');
  }

  try {
    const result = presignTosUrl({
      method: method as TosPresignMethod,
      key,
      process: variant === 'thumbnail' ? TOS_THUMBNAIL_PROCESS : undefined,
    });
    const response = ok({ ...result, variant }, '预签名 URL 生成成功');
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (err: any) {
    return fail(err?.message || '预签名 URL 生成失败', err?.status || 500);
  }
}
