/**
 * 租户级业务策略：允许配置非核心容差/开关，但 core 不变量永远不可关闭。
 * 对应数据库表 bi_tenant_policies + bi_guard_core_policy 触发器（双重保护）。
 */
import { query, queryOne } from '@/lib/db/pool';
import { assertKnownInvariant } from './registry';
import { BusinessIntegrityError } from './types';

export interface TenantPolicyInput {
  tenantId: string;
  invariantCode: string;
  enabled?: boolean;
  config?: Record<string, unknown>;
  actor?: string | null;
}

export async function getTenantPolicies(tenantId: string) {
  return query(
    `SELECT p."tenant_id", p."invariant_code", p."enabled", p."config", p."updated_by", p."updated_at",
            i."name", i."core", i."status"
       FROM "bi_tenant_policies" p
       JOIN "bi_invariants" i ON i."code" = p."invariant_code"
      WHERE p."tenant_id" = $1
      ORDER BY p."invariant_code"`,
    [tenantId],
  );
}

/**
 * 读取租户 CON-01 策略：requiredIn 里的实体在运行期必须携带合法幂等键。
 * 策略按租户隔离；未配置或 requiredIn 为空时保持旧客户端兼容。
 */
export async function isIdempotencyRequired(tenantId: string, entity: string): Promise<boolean> {
  const row = await queryOne<{ config: any }>(
    `SELECT "config" FROM "bi_tenant_policies"
      WHERE "tenant_id" = $1 AND "invariant_code" = 'CON-01' AND "enabled" = true
      LIMIT 1`,
    [tenantId],
  );
  const required = Array.isArray(row?.config?.requiredIn) ? row.config.requiredIn : [];
  return required.map((item: unknown) => String(item)).includes(entity);
}

export async function setTenantPolicy(input: TenantPolicyInput) {
  const def = assertKnownInvariant(input.invariantCode);
  const enabled = input.enabled !== false;
  if (def.core && !enabled) {
    throw new BusinessIntegrityError(`核心不变量 ${def.code} 不允许被租户策略关闭`, {
      status: 403,
      invariantCode: def.code,
    });
  }
  let config: Record<string, unknown> = input.config || {};
  if (def.code === 'CON-01' && config.requiredIn !== undefined) {
    const raw = config.requiredIn;
    if (
      !Array.isArray(raw) ||
      raw.length > 32 ||
      raw.some((item) => typeof item !== 'string' || !/^[a-z][a-z0-9_]{1,31}$/.test(item.trim()))
    ) {
      throw new BusinessIntegrityError('CON-01.config.requiredIn 必须是实体名组成的字符串数组', {
        status: 400,
        invariantCode: 'CON-01',
      });
    }
    config = { ...config, requiredIn: Array.from(new Set(raw.map((item) => String(item).trim()))) };
  }
  const saved = await queryOne(
    `INSERT INTO "bi_tenant_policies" ("tenant_id","invariant_code","enabled","config","updated_by","updated_at")
     VALUES ($1,$2,$3,$4::jsonb,$5,now())
     ON CONFLICT ("tenant_id","invariant_code")
     DO UPDATE SET "enabled" = EXCLUDED."enabled", "config" = EXCLUDED."config", "updated_by" = EXCLUDED."updated_by", "updated_at" = now()
     RETURNING *`,
    [input.tenantId, input.invariantCode, enabled, JSON.stringify(config), input.actor || null],
  );
  await query(
    `INSERT INTO "bi_execution_log" ("tenant_id","invariant_code","entity","action","actor_id","status","message","detail")
     VALUES ($1,$2,'policy','tenant_policy.upsert',$3,'pass','更新租户业务策略',$4::jsonb)`,
    [input.tenantId, input.invariantCode, input.actor || null, JSON.stringify({ enabled, config: input.config || {} })],
  );
  return saved;
}