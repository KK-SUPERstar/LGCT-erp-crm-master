import axios from 'axios';
import { getApiBaseUrl } from './config';

/**
 * 统一 API 响应结构（与后端一致）：{ success, result, message, ... }
 */
export interface ApiResponse<T = any> {
  success: boolean;
  result: T | null;
  message: string;
  [key: string]: any;
}

// 内存级 token 缓存。
//
// Web 端会话已改由 HttpOnly Cookie 承载（JS 读不到 token，XSS 无法窃取），
// 因此这里不再从 localStorage 读取。保留内存缓存仅供桌面端/移动端等
// 显式调用 setToken 的场景使用。
let memoryToken: string | null = null;

/** 同步写入内存 token 缓存（登录/登出时调用） */
export function setToken(token: string | null) {
  memoryToken = token;
}

/** 读取内存 token（Web 端通常为 null，请求靠 Cookie 自动携带） */
export function getToken(): string | null {
  return memoryToken;
}

/** 创建带鉴权的 axios 实例 */
export function createClient() {
  const instance = axios.create({
    baseURL: getApiBaseUrl(),
    timeout: 60000,
    withCredentials: true,
  });

  instance.interceptors.request.use((config) => {
    const token = getToken();
    if (token) config.headers.Authorization = `Bearer ${token}`;
    return config;
  });

  // 401 统一处理：清除登录态并跳转登录页，静默处理（不弹 toast），
  // 避免 token 过期时多个并发请求各弹一条「未登录」提示刷屏。
  instance.interceptors.response.use(
    (res) => res,
    (error) => {
      // 全局错误文案归一：页面普遍用 e?.message 展示错误，但 axios 默认 message 是
      // "Request failed with status code 400"。这里把后端 body.message 写回 error.message，
      // 让后端校验提示（含已拼入 failures 的文案、自审 403 等）对用户可见。
      const body = error?.response?.data;
      if (body && typeof body === 'object') {
        let msg: string | undefined = body.message;
        if (!msg && Array.isArray(body.failures) && body.failures.length) {
          msg = body.failures
            .map((f: any) => (typeof f === 'string' ? f : f?.reason || f?.message || JSON.stringify(f)))
            .join('；');
        }
        if (msg && typeof msg === 'string') {
          error.message = msg;
        }
      }
      const status = error?.response?.status;
      if (status === 401 && typeof window !== 'undefined') {
        // token 失效：清理本地登录态并回登录页（token 在 HttpOnly Cookie 中，此处只清 UI 状态）
        try {
          window.localStorage.removeItem('auth');
          window.localStorage.removeItem('isLogout');
          if (!window.location.pathname.startsWith('/login')) {
            window.location.href = '/login';
          }
        } catch {
          /* ignore */
        }
      }
      return Promise.reject(error);
    }
  );

  return instance;
}

export const http = createClient();

/** 业务错误（后端返回 success:false 或 HTTP 非 2xx） */
export class ApiError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

/**
 * 通用请求封装：统一处理错误、返回 result。
 * 后端约定失败时 HTTP 状态码 400/401/403/404/500 + body.success=false。
 */
export async function api<T = any>(
  method: 'get' | 'post' | 'patch' | 'delete',
  url: string,
  data?: any,
  options?: { params?: any }
): Promise<T> {
  try {
    const res = await http.request({ method, url, data, params: options?.params });
    const body = res.data as ApiResponse<T>;
    if (body.success === false) {
      throw new ApiError(body.message || '请求失败', res.status);
    }
    return body.result as T;
  } catch (err: any) {
    if (err instanceof ApiError) throw err;
    const status = err?.response?.status;
    const message = err?.response?.data?.message || err?.message || '网络请求失败';
    throw new ApiError(message, status);
  }
}

export const get = <T = any>(url: string, params?: any) => api<T>('get', url, undefined, { params });
export const post = <T = any>(url: string, data?: any) => api<T>('post', url, data);
export const patch = <T = any>(url: string, data?: any) => api<T>('patch', url, data);
export const del = <T = any>(url: string) => api<T>('delete', url);
