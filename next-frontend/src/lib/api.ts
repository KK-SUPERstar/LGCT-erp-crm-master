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

const TOKEN_KEY = 'auth';

// 内存级 token 缓存：登录时同步写入，避免依赖 persist 异步写 localStorage 的时序，
// 解决「登录成功后紧接着的请求仍 401」的问题。
let memoryToken: string | null = null;

/** 同步写入内存 token 缓存（登录/登出时调用） */
export function setToken(token: string | null) {
  memoryToken = token;
}

/** 从内存缓存或 localStorage 读取 token */
export function getToken(): string | null {
  if (memoryToken) return memoryToken;
  try {
    const raw = window.localStorage.getItem(TOKEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // 兼容 Zustand persist 的结构：{ state: { current, isLoggedIn }, version }
    // 也兼容直接存 { current, isLoggedIn } 的旧格式
    const current = parsed?.state?.current ?? parsed?.current;
    return current?.token || null;
  } catch {
    return null;
  }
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
        try {
          const auth = JSON.parse(window.localStorage.getItem(TOKEN_KEY) || 'null');
          const current = auth?.state?.current ?? auth?.current;
          if (current) {
            // 已有登录态但 token 失效 → 清空并跳登录
            window.localStorage.removeItem(TOKEN_KEY);
            if (!window.location.pathname.startsWith('/login')) {
              window.location.href = '/login';
            }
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
