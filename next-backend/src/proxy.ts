import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

/**
 * CORS 白名单。
 *
 * 历史实现把请求的 Origin 原样回显，并同时下发 `Allow-Credentials: true`：
 * 任意站点都能带凭证跨域调用本后端（前端 axios 又开了 withCredentials）。
 * 这里改为显式白名单——不在名单内的 Origin 不下发任何 CORS 头，由浏览器拦截。
 *
 * 通过环境变量 CORS_ALLOWED_ORIGINS 配置，逗号分隔，例如：
 *   CORS_ALLOWED_ORIGINS=https://erp.example.com,http://127.0.0.1:3000
 */
const DEFAULT_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000'];

function allowedOrigins(): string[] {
  const raw = String(process.env.CORS_ALLOWED_ORIGINS || '').trim();
  if (!raw) return DEFAULT_ORIGINS;
  return raw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

function corsHeaders(origin: string | null): Record<string, string> | null {
  if (!origin) return null;
  if (!allowedOrigins().includes(origin)) return null;
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With, X-Backup-Verify, Idempotency-Key, X-Idempotency-Key',
    'Access-Control-Max-Age': '600',
    // 响应随 Origin 变化，禁止中间缓存按错误维度复用
    Vary: 'Origin',
  };
}

export function proxy(request: NextRequest) {
  const headers = corsHeaders(request.headers.get('origin'));

  if (request.method === 'OPTIONS') {
    const res = new NextResponse(null, { status: 204 });
    if (headers) Object.entries(headers).forEach(([k, v]) => res.headers.set(k, v));
    return res;
  }

  const res = NextResponse.next();
  if (headers) Object.entries(headers).forEach(([k, v]) => res.headers.set(k, v));
  return res;
}

export const config = {
  matcher: '/api/:path*',
};