import { NextResponse } from 'next/server';
import { query } from '@/lib/db/pool';

/**
 * 健康检查（监控/探活）：服务状态 + 数据库连通性。
 * 数据库异常时返回 degraded + db=down（HTTP 仍 200，便于探活区分服务存活与依赖故障）；
 * 只暴露 up/down 结论，不泄露连接串/配置等敏感信息。
 */
export async function GET() {
  let db: 'up' | 'down' = 'down';
  try {
    await Promise.race([
      query('SELECT 1'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('db-check-timeout')), 3000)),
    ]);
    db = 'up';
  } catch {
    db = 'down';
  }
  return NextResponse.json({
    name: 'LGCT ERP/CRM Next.js Backend',
    version: '5.0.0',
    status: db === 'up' ? 'ok' : 'degraded',
    time: new Date().toISOString(),
    db,
  });
}
