/**
 * 敏感字段加解密：数据库连接密码落库前用 AES-256-GCM 加密。
 *
 * 密钥优先取独立的 CONFIG_ENC_KEY；未配置时回退 JWT_SECRET（jwtSecret() 在缺失
 * 或长度不足时直接抛错，不再退化成公开字面量）。换密钥后旧密文无法解密，
 * 需要管理员重新填写密码。
 *
 * 存储格式：enc:v1:<iv hex>:<authTag hex>:<cipher hex>
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto';
import { jwtSecret } from '@/lib/auth/secret';

const PREFIX = 'enc:v1:';
const ALGO = 'aes-256-gcm';
const SALT = 'idurar-backup-config';
const MIN_LENGTH = 32;

let cachedKey: Buffer | null = null;
function getKey(): Buffer {
  if (cachedKey) return cachedKey;
  const secret = String(process.env.CONFIG_ENC_KEY || '').trim() || jwtSecret();
  if (secret.length < MIN_LENGTH) {
    throw new Error(`CONFIG_ENC_KEY 长度不足 ${MIN_LENGTH} 字符（当前 ${secret.length}）`);
  }
  cachedKey = scryptSync(secret, SALT, 32);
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
