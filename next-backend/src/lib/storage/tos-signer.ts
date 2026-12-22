/**
 * 火山引擎 TOS 预签名 URL（TOS4-HMAC-SHA256）。
 * 密钥只从服务端环境变量读取，调用方无需也不应提供 AK/SK。
 */
import { createHash, createHmac } from 'node:crypto';

export type TosPresignMethod = 'GET' | 'PUT';
export type TosImageVariant = 'original' | 'thumbnail';

/** 商品缩略图固定规格：256×256 居中裁剪，输出 WebP。 */
export const TOS_THUMBNAIL_PROCESS = 'image/resize,w_256,h_256,m_fill/format,webp';

export interface TosConfig {
  ak: string;
  sk: string;
  bucket: string;
  region: string;
  host: string;
  expiresIn: number;
}

export interface TosPresignInput {
  method: TosPresignMethod;
  key: string;
  /** 服务端白名单生成的图片处理表达式，例如 TOS_THUMBNAIL_PROCESS。 */
  process?: string;
  config?: TosConfig;
  now?: Date;
}

function tosError(message: string, status = 400) {
  return Object.assign(new Error(message), { status });
}

/** 严格按 RFC 3986 编码，encodeURIComponent 漏掉的字符也需编码。 */
function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeObjectKey(key: string): string {
  return key.split('/').map(encodeRfc3986).join('/');
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function hmac(key: string | Buffer, value: string): Buffer {
  return createHmac('sha256', key).update(value, 'utf8').digest();
}

export function getTosConfig(env: NodeJS.ProcessEnv = process.env): TosConfig {
  const values = {
    TOS_AK: env.TOS_AK?.trim() || '',
    TOS_SK: env.TOS_SK?.trim() || '',
    TOS_BUCKET: env.TOS_BUCKET?.trim() || '',
    TOS_REGION: env.TOS_REGION?.trim() || '',
    TOS_HOST: env.TOS_HOST?.trim() || '',
  };
  const missing = Object.entries(values)
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length) {
    throw tosError(`对象存储配置不完整：缺少 ${missing.join('、')}`, 500);
  }

  const expiresIn = Number(env.TOS_EXPIRE?.trim() || '300');
  if (!Number.isSafeInteger(expiresIn) || expiresIn < 1) {
    throw tosError('TOS_EXPIRE 必须是正整数（秒）', 500);
  }
  if (/[\\/?#@\s]/.test(values.TOS_HOST) || values.TOS_HOST.includes('://')) {
    throw tosError('TOS_HOST 只应填写 Endpoint 主机名，例如 tos-cn-guangzhou.volces.com', 500);
  }
  if (/[\\/?#@\s]/.test(values.TOS_BUCKET)) {
    throw tosError('TOS_BUCKET 配置无效', 500);
  }
  if (!/^[a-z0-9-]+$/i.test(values.TOS_REGION)) {
    throw tosError('TOS_REGION 配置无效', 500);
  }

  return {
    ak: values.TOS_AK,
    sk: values.TOS_SK,
    bucket: values.TOS_BUCKET,
    region: values.TOS_REGION,
    host: values.TOS_HOST,
    expiresIn,
  };
}

function validateKey(key: unknown): string {
  if (typeof key !== 'string' || !key.trim()) {
    throw tosError('key 必须是非空对象键');
  }
  if (Buffer.byteLength(key, 'utf8') > 1024) {
    throw tosError('key 不能超过 1024 字节');
  }
  if (key.startsWith('/') || /[\x00-\x1f\x7f]/.test(key)) {
    throw tosError('key 不能以 / 开头或包含控制字符');
  }
  if (key.split('/').some((part) => part === '.' || part === '..')) {
    throw tosError('key 不能包含 . 或 .. 路径段');
  }
  return key;
}

export function presignTosUrl(input: TosPresignInput) {
  if (input.method !== 'GET' && input.method !== 'PUT') {
    throw tosError('method 仅支持 PUT（上传）或 GET（下载）');
  }
  const key = validateKey(input.key);
  const process = (input.process || '').trim();
  if (process) {
    if (process.length > 512 || !/^[A-Za-z0-9_,./-]+$/.test(process)) {
      throw tosError('图片处理参数无效');
    }
  }
  const config = input.config || getTosConfig();
  const now = input.now || new Date();
  if (Number.isNaN(now.getTime())) throw tosError('签名时间无效', 500);

  const dateTime = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const date = dateTime.slice(0, 8);
  const scope = `${date}/${config.region}/tos/request`;
  const host = `${config.bucket}.${config.host}`;
  const canonicalUri = `/${encodeObjectKey(key)}`;

  const query: Record<string, string> = {
    'X-Tos-Algorithm': 'TOS4-HMAC-SHA256',
    'X-Tos-Credential': `${config.ak}/${scope}`,
    'X-Tos-Date': dateTime,
    'X-Tos-Expires': String(config.expiresIn),
    'X-Tos-SignedHeaders': 'host',
  };
  // 图片处理参数必须参与 canonical query 与签名，不能只在生成 URL 后追加。
  if (process) query['x-tos-process'] = process;
  const canonicalQuery = Object.entries(query)
    .map(([name, value]) => [encodeRfc3986(name), encodeRfc3986(value)] as const)
    .sort(([nameA, valueA], [nameB, valueB]) =>
      nameA === nameB ? (valueA < valueB ? -1 : valueA > valueB ? 1 : 0) : nameA < nameB ? -1 : 1
    )
    .map(([name, value]) => `${name}=${value}`)
    .join('&');

  const canonicalRequest = [
    input.method,
    canonicalUri,
    canonicalQuery,
    `host:${host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');
  const stringToSign = [
    'TOS4-HMAC-SHA256',
    dateTime,
    scope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  // TOS 规范第一级 HMAC 直接使用 SK，不添加 AWS 风格的 TOS4 前缀。
  const dateKey = hmac(config.sk, date);
  const regionKey = hmac(dateKey, config.region);
  const serviceKey = hmac(regionKey, 'tos');
  const signingKey = hmac(serviceKey, 'request');
  const signature = createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');

  return {
    url: `https://${host}${canonicalUri}?${canonicalQuery}&X-Tos-Signature=${signature}`,
    method: input.method,
    key,
    bucket: config.bucket,
    process,
    expiresIn: config.expiresIn,
    expiresAt: new Date(now.getTime() + config.expiresIn * 1000).toISOString(),
  };
}
