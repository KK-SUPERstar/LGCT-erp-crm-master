/**
 * 请求上下文辅助：读取查询参数、解析 JSON body。
 */
import { NextRequest } from 'next/server';

export function qs(req: NextRequest): Record<string, any> {
  const out: Record<string, any> = {};
  req.nextUrl.searchParams.forEach((v, k) => (out[k] = v));
  return out;
}

export async function json(req: Request): Promise<any> {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

/** 解析分页参数 */
export function pageParams(params: Record<string, any>) {
  return {
    page: Math.max(1, Number(params.page) || 1),
    items: Math.max(1, Math.min(1000, Number(params.items) || 10)),
    sortBy: String(params.sortBy || 'created'),
    sortValue: String(params.sortValue ?? params.sortDir ?? '-1'),
  };
}
