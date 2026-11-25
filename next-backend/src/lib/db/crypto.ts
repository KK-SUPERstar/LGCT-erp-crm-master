/**
 * 敏感字段加解密：数据库连接密码落库前用 AES-256-GCM 加密。
 *
 * 密钥由 JWT_SECRET 经 scrypt 派生，不额外引入环境变量；
 * 换 JWT_SECRET 后旧密文将无法解密，需要管理员重新填写密码。
 *
 * 存储格式：enc:v1:<iv hex>:<authTag hex>:<cipher hex>
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto';

const PREFIX = 'enc:v1:';
const ALGO = 'aes-256-gcm';
const SALT = 'idurar-backup-config';

let cachedKey: Buffer | null = null;
function getKey(): Buffer {
  if (!cachedKey) {
    const secret = process.env.JWT_SECRET || 'JWT_SECRET';
    cachedKey = scryptSync(secret, SALT, 32);
  }
  return cachedKey;
}

export function encryptValue(plain: string): string {
  const value = String(plain ?? '');
  if (!value) return '';
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, getKey(), iv);
  const enc = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

export function decryptValue(stored: string | null | undefined): string {
  const value = String(stored ?? '');
  if (!value) return '';
  // 兼容历史明文（非加密格式）直接返回
  if (!value.startsWith(PREFIX)) return value;
  try {
    const [ivHex, tagHex, dataHex] = value.slice(PREFIX.length).split(':');
    if (!ivHex || !tagHex || !dataHex) return '';
    const decipher = createDecipheriv(ALGO, getKey(), Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return '';
  }
}
