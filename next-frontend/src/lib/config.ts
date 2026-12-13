/**
 * API 客户端配置。
 * 后端为独立部署的 next-backend（Next.js App Router API），
 * 通过 HTTP 调用其 /api 接口。
 */

const DEFAULT_BACKEND = 'http://localhost:8890';

/** 回环地址允许走明文 http（本地后端），其余一律要求 https */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * 归一化登录页填写的服务器地址。
 *
 * 历史实现直接信任 localStorage 里的 server_url，登录页可被诱导填成攻击者地址，
 * 用户随后把账号密码提交到该主机。这里限制为 https 或回环地址的 http，
 * 并拒绝带凭据的 URL；不合法时返回空串（回落到默认后端）。
 */
function normalizeServerUrl(value: string): string {
  const raw = String(value || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  try {
    const url = new URL(raw.includes('://') ? raw : `http://${raw}`);
    const okScheme =
      url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));
    if (!okScheme || url.username || url.password) return '';
    return url.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

function readServerUrl(): string {
  try {
    return normalizeServerUrl(window.localStorage.getItem('server_url') || '');
  } catch {
    /* ignore */
  }
  return '';
}

/** 运行时动态获取 API 根地址（兼容登录页填写的服务器地址） */
export function getApiBaseUrl(): string {
  const custom = readServerUrl();
  if (custom) return `${custom}/api/`;
  // 默认走后端独立服务
  return `${process.env.NEXT_PUBLIC_BACKEND_URL || DEFAULT_BACKEND}/api/`;
}

export function getBaseUrl(): string {
  const custom = readServerUrl();
  if (custom) return `${custom}/`;
  return `${process.env.NEXT_PUBLIC_BACKEND_URL || DEFAULT_BACKEND}/`;
}

export const DOWNLOAD_BASE_URL = `${getBaseUrl()}download/`;
export const FILE_BASE_URL = `${getBaseUrl()}public/`;
