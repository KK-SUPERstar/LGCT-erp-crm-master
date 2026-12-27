import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * 进程级存活检查。
 * 不在这里查询数据库：数据库不可用时应由迁移自检/就绪探针和告警处理，
 * 存活探针失败会导致编排系统反复重启，反而放大故障。
 */
export async function GET() {
  return NextResponse.json({
    status: 'ok',
    service: 'lgct-erp-backend',
    time: new Date().toISOString(),
  });
}
