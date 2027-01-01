/**
 * 平台横切层：统一幂等存储（租户隔离、跨进程/重启生效）。
 *
 * 设计：
 *   - 表 idempotency_keys：PK(tenant_id, key)，request_hash 用于同键异参 409 判定，
 *     status/response_json 在同一事务内写入，保证幂等重放返回原结果。
 *   - beginIdempotency：查已有记录；
 *       · 同键同参且 done 未过期 → replay 返回原响应；
 *       · 同键异参 → conflict(409)；
 *       · done 已过期 → 删除旧记录按新请求重新执行并覆盖（过期键不永久重放）；
 *       · in_progress 且超过 staleAfterMs（进程崩溃遗留）→ 超时接管，删除占位重新执行；
 *       · in_progress 未超时 → 并发进行中，放行业务自身事务/约束兜底；
 *       · 无记录 → 落 in_progress 占位。
 *   - storeIdempotencyResponse：成功后把 { success, result, message } 写入 response_json。
 *   - 供授信/销售等写接口统一复用，避免各业务 handler 各自实现。
 */
import { createHash } from 'node:crypto';
import { query as queryAny } from '@/lib/db/pool';

/** 请求体稳定摘要（同键同参判定） */
export function requestHash(body: any): string {
  const payload = JSON.stringify(body ?? {});
  return createHash('sha256').update(payload).digest('hex');
}

export interface IdempotencyResult {
  replay: boolean;
  /** 重放时返回的原始响应（{ success, result, message }） */
  response?: { success: boolean; result: any; message: string };
  /** 同键异参 → 409 */
  conflict?: boolean;
  /** 过期 done / 陈旧 in_progress 已被接管清除，将按新请求重新执行 */
  reclaimed?: boolean;
}

/** 幂等键是否存在/可重放。tx 存在时走事务查询，否则走池查询。 */
export async function beginIdempotency(opts: {
  tenant: string;
  key: string;
  requestHash: string;
  tx?: any;
  /** 陈旧 in_progress 接管阈值（毫秒），默认 60000；超过视为进程崩溃遗留 */
  staleAfterMs?: number;
}): Promise<IdempotencyResult> {
  const { tenant, key, requestHash: rh, tx, staleAfterMs = 60_000 } = opts;
  if (!key) return { replay: false };
  const exec = tx ? (sql: string, params: any[]) => tx.query(sql, params) : queryAny;
  const select = async () => {
    const res = await exec(
      `SELECT *,
              ("expires_at" < now()) AS "expired",
              ("created_at" < now() - $3 * interval '1 millisecond') AS "stale"
       FROM "idempotency_keys"
       WHERE "tenant_id" = $1 AND "key" = $2 LIMIT 1`,
      [tenant, key, staleAfterMs]
    );
    return (res as any)?.rows?.[0] || (res as any)?.[0] || null;
  };
  /** 清除过期 done / 陈旧 in_progress 记录，并重新落 in_progress 占位（供业务重执行后 store 覆盖） */
  const reclaim = async () => {
    await exec(`DELETE FROM "idempotency_keys" WHERE "tenant_id" = $1 AND "key" = $2`, [tenant, key]);
    await exec(
      `INSERT INTO "idempotency_keys" ("tenant_id","key","request_hash","status")
       VALUES ($1,$2,$3,'in_progress') ON CONFLICT ("tenant_id","key") DO NOTHING`,
      [tenant, key, rh]
    );
  };
  let row = await select();
  if (!row) {
    await exec(
      `INSERT INTO "idempotency_keys" ("tenant_id","key","request_hash","status")
       VALUES ($1,$2,$3,'in_progress') ON CONFLICT ("tenant_id","key") DO NOTHING`,
      [tenant, key, rh]
    );
    row = await select();
  }
  if (!row) return { replay: false };
  if (String(row.request_hash) === String(rh)) {
    if (String(row.status) === 'done') {
      if (row.expired) {
        // 过期键：清除旧记录并重新落占位，按新请求重新执行并覆盖，不能永久重放旧响应
        await reclaim();
        return { replay: false, reclaimed: true };
      }
      return { replay: true, response: row.response_json || { success: true, result: null, message: '' } };
    }
    if (String(row.status) === 'in_progress') {
      if (row.stale) {
        // 陈旧 in_progress（进程崩溃遗留）：超时接管，清除后重新落占位重执行
        await reclaim();
        return { replay: false, reclaimed: true };
      }
      // 并发同键请求：视为进行中，放行由业务层自身事务/约束兜底（不误判为 replay）
      return { replay: false };
    }
    // status=failed：允许重试
    return { replay: false };
  }
  return { replay: false, conflict: true };
}

/** 成功路径写入幂等结果，供后续同键同参重放。 */
export async function storeIdempotencyResponse(opts: {
  tenant: string;
  key: string;
  response: { success: boolean; result: any; message: string };
  tx?: any;
}): Promise<void> {
  const { tenant, key, response, tx } = opts;
  if (!key) return;
  const exec = tx ? (sql: string, params: any[]) => tx.query(sql, params) : queryAny;
  await exec(
    `UPDATE "idempotency_keys"
       SET "status" = 'done', "response_json" = $3, "expires_at" = now() + interval '24 hours'
     WHERE "tenant_id" = $1 AND "key" = $2`,
    [tenant, key, JSON.stringify(response)]
  );
}
