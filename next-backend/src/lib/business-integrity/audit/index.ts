/**
 * 违规审计与执行记录。
 * 违规审计写入独立连接（业务事务已回滚也能保留证据）；执行记录写入当前事务，
 * 只有业务提交成功才会留下「已通过」记录。
 */
import type { PoolClient } from 'pg';
import { query } from '@/lib/db/pool';

export interface ViolationInput {
  tenantId?: string | null;
  invariantCode: string;
  entity?: string | null;
  action?: string | null;
  actorId?: string | null;
  requestId?: string | null;
  message: string;
  detail?: Record<string, unknown>;
}

export async function recordViolation(input: ViolationInput): Promise<void> {
  try {
    await query(
      `INSERT INTO "bi_audit_violations"
       ("tenant_id","invariant_code","entity","action","actor_id","request_id","message","detail")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
      [
        input.tenantId || 'unknown', input.invariantCode, input.entity || null, input.action || null,
        input.actorId || null, input.requestId || null, input.message.slice(0, 2000),
        JSON.stringify(input.detail || {}),
      ],
    );
  } catch (err) {
    // 审计失败不得掩盖原始业务错误
    console.error('[business-integrity] 写入违规审计失败', err);
  }
}

export async function recordExecutionWithClient(
  tx: PoolClient,
  input: {
    tenantId: string; invariantCode: string; entity: string; action: string;
    actorId?: string | null; requestId?: string | null; status?: string;
    message?: string; detail?: Record<string, unknown>;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO "bi_execution_log"
     ("tenant_id","invariant_code","entity","action","actor_id","request_id","status","message","detail")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
    [
      input.tenantId, input.invariantCode, input.entity, input.action, input.actorId || null,
      input.requestId || null, input.status || 'pass', input.message || null,
      JSON.stringify(input.detail || {}),
    ],
  );
}

export async function recordExecution(input: {
  tenantId?: string | null; invariantCode: string; entity?: string | null; action?: string | null;
  actorId?: string | null; requestId?: string | null; status?: string; message?: string; detail?: Record<string, unknown>;
}): Promise<void> {
  try {
    await query(
      `INSERT INTO "bi_execution_log"
       ("tenant_id","invariant_code","entity","action","actor_id","request_id","status","message","detail")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
      [
        input.tenantId || 'unknown', input.invariantCode, input.entity || null, input.action || null,
        input.actorId || null, input.requestId || null, input.status || 'pass', input.message || null,
        JSON.stringify(input.detail || {}),
      ],
    );
  } catch (err) {
    console.error('[business-integrity] 写入执行记录失败', err);
  }
}