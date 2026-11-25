/**
 * 统一 HTTP 响应与错误处理辅助。
 * 响应结构保持与旧后端一致：{ success, result, message }，
 * 保证前端零改动。
 */
import { NextResponse } from 'next/server';

export function ok(result: any, message = 'ok', extra: Record<string, any> = {}) {
  return NextResponse.json({ success: true, result, message, ...extra });
}

export function fail(message: string, status = 400, extra: Record<string, any> = {}) {
  return NextResponse.json({ success: false, result: null, message, ...extra }, { status });
}

export function notFound(message = '未找到该记录') {
  return fail(message, 404);
}

export function unauthorized(message = '未登录或登录已过期') {
  return NextResponse.json(
    { success: false, result: null, message, jwtExpired: true },
    { status: 401 }
  );
}

export function forbidden(message = '没有权限执行该操作') {
  return fail(message, 403);
}

export function serverError(message = '服务器内部错误') {
  return fail(message, 500);
}

/** 包装 handler，捕获异步异常，统一返回 500 */
export function withError<T extends (...args: any[]) => Promise<NextResponse>>(fn: T): T {
  return (async (...args: any[]) => {
    try {
      return await fn(...args);
    } catch (err: any) {
      console.error('[api] unhandled error:', err);
      return serverError(err?.message || '服务器内部错误');
    }
  }) as T;
}

/** 判断请求体里的错误消息，抛给 catchErrors 统一处理 */
export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
