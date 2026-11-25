/**
 * API 客户端配置。
 * 后端为独立部署的 next-backend（Next.js App Router API），
 * 通过 HTTP 调用其 /api 接口。
 */

const DEFAULT_BACKEND = 'http://localhost:8890';

function readServerUrl(): string {
  try {
    const v = window.localStorage.getItem('server_url');
    if (v && v.trim()) return v.trim().replace(/\/+$/, '');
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
