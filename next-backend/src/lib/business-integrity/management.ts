/**
 * 管理控制平面接入查询：统一输出不变量注册表、版本、覆盖率、审计、对账与迁移脏数据问题。
 * B-063：幂等统计读 main 的 023 平台层 idempotency_keys（不另建 bi 表）。
 */
import { query, queryOne } from '@/lib/db/pool';
import { INVARIANTS } from './registry';

export async function getIntegrityRegistry() {
  const rows = await query(`SELECT * FROM "bi_invariants" ORDER BY "code"`);
  const versions = await query(`SELECT * FROM "bi_invariant_versions" ORDER BY "invariant_code", "published_at" DESC`);
  const dbMap = new Map(rows.map((r: any) => [r.code, r]));
  // 代码侧注册表是权威定义（B-064 板块二接线后状态随代码演进）；数据库 bi_invariants 仅作镜像与版本留痕。
  // 状态/执行层取代码侧当前值，dbSeeded 只反映镜像是否已落库，避免旧镜像覆盖新口径。
  return INVARIANTS.map((def) => {
    const db = dbMap.get(def.code);
    return {
      ...def,
      dbSeeded: Boolean(db),
      versions: versions.filter((v: any) => v.invariant_code === def.code),
    };
  });
}

/** 覆盖率快照（管理平面 coverage 视图）：代码侧注册表为准的分状态计数。 */
export async function getIntegrityCoverage() {
  const registry = await getIntegrityRegistry();
  return {
    total: registry.length,
    enforced: registry.filter((r) => r.status === 'enforced').length,
    partial: registry.filter((r) => r.status === 'partial').length,
    gap: registry.filter((r) => r.status === 'gap').length,
    byStatus: registry.reduce((acc: Record<string, number>, r) => { acc[r.status] = (acc[r.status] || 0) + 1; return acc; }, {}),
  };
}

export async function getIntegrityOverview() {
  const registry = await getIntegrityRegistry();
  const [violations, executions, reconciliations, migrationIssues, idempotencyStats, voucherStats] = await Promise.all([
    query(`SELECT * FROM "bi_audit_violations" ORDER BY "created_at" DESC LIMIT 50`),
    query(`SELECT "invariant_code", "status", COUNT(*)::int AS c FROM "bi_execution_log" GROUP BY "invariant_code", "status" ORDER BY "invariant_code"`),
    query(`SELECT * FROM "bi_reconciliation_runs" ORDER BY "started_at" DESC LIMIT 20`),
    query(`SELECT * FROM "bi_migration_issues" ORDER BY "created_at" DESC LIMIT 100`),
    queryOne(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE "status" = 'done')::int AS completed FROM "idempotency_keys"`),
    queryOne(`SELECT COUNT(*)::int AS vouchers, COUNT(*) FILTER (WHERE "status" = 'posted')::int AS posted FROM "fin_vouchers"`),
  ]);
  const coverage = await getIntegrityCoverage();
  return { registry, coverage, violations, executionStats: executions, reconciliations, migrationIssues, idempotencyStats, voucherStats };
}

export async function listInvariantVersions(code?: string) {
  if (code) {
    return query(`SELECT * FROM "bi_invariant_versions" WHERE "invariant_code" = $1 ORDER BY "published_at" DESC`, [code]);
  }
  return query(`SELECT * FROM "bi_invariant_versions" ORDER BY "invariant_code", "published_at" DESC`);
}
