import { NextResponse } from 'next/server';

/**
 * 健康检查（保留给监控/探活使用）。
 * 根路径 `/` 已改为运维入口页，JSON 形态统一收敛到这里。
 */
export async function GET() {
  return NextResponse.json({
    name: 'LGCT ERP/CRM Next.js Backend',
    version: '5.0.0',
    status: 'ok',
    time: new Date().toISOString(),
  });
}
