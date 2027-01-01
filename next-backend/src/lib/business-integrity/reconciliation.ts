/**
 * 周期账实一致性检查（reconciliation）。
 * 每次运行写入 bi_reconciliation_runs，并返回可复核的明细；不修改任何业务数据。
 */
import { query } from '@/lib/db/pool';
import { findNegativeStock, findStockLedgerMismatches } from './validators/inventory';

export interface ReconcileScope {
  tenantId: string;
  checks?: string[];
  triggeredBy?: string | null;
}

export interface ReconcileFinding {
  invariantCode: string;
  check: string;
  severity: 'error' | 'warn';
  count: number;
  message: string;
  samples: any[];
}

async function runInTransaction<T>(fn: (client: any) => Promise<T>): Promise<T> {
  // 复用业务池连接；对账是一组只读查询，通过 withTransaction 确保快照一致
  const { withTransaction } = await import('@/lib/db/pool');
  return withTransaction((tx) => fn(tx));
}

export async function runReconciliation(scope: ReconcileScope) {
  const tenantId = scope.tenantId;
  const startedAt = new Date();
  const findings: ReconcileFinding[] = [];

  await runInTransaction(async (tx) => {
    const negative = await findNegativeStock(tx, tenantId);
    if (negative.length) {
      findings.push({ invariantCode: 'INV-01', check: 'negative_stock', severity: 'error', count: negative.length, message: '存在负库存商品', samples: negative.slice(0, 20) });
    }

    const mismatch = await findStockLedgerMismatches(tx, tenantId, undefined as any);
    if (mismatch.length) {
      findings.push({ invariantCode: 'INV-02', check: 'stock_vs_ledger', severity: 'error', count: mismatch.length, message: '库存余额与库存流水不一致', samples: mismatch.slice(0, 20) });
    }

    const unbalanced = await tx.query(
      `SELECT v."_id", v."voucher_no", COALESCE(SUM(l."debit"),0)::numeric AS "debit", COALESCE(SUM(l."credit"),0)::numeric AS "credit", v."status"
         FROM "fin_vouchers" v
         LEFT JOIN "fin_voucher_lines" l ON l."voucher_id" = v."_id"
        WHERE v."tenant_id" = $1
        GROUP BY v."_id", v."voucher_no", v."status"
       HAVING COALESCE(SUM(l."debit"),0) <> COALESCE(SUM(l."credit"),0) OR (v."status" = 'posted' AND COALESCE(SUM(l."debit"),0) <= 0)`,
      [tenantId],
    );
    if (unbalanced.rows.length) {
      findings.push({ invariantCode: 'FIN-01', check: 'voucher_balance', severity: 'error', count: unbalanced.rows.length, message: '总账凭证借贷不平衡', samples: unbalanced.rows.slice(0, 20) });
    }

    const closedPeriodPosted = await tx.query(
      `SELECT v."_id", v."voucher_no", v."period"
         FROM "fin_vouchers" v
         JOIN "fin_accounting_periods" p ON p."tenant_id" = v."tenant_id" AND p."period" = v."period"
        WHERE v."tenant_id" = $1 AND v."status" = 'posted' AND p."status" = 'closed'`,
      [tenantId],
    );
    if (closedPeriodPosted.rows.length) {
      findings.push({ invariantCode: 'FIN-03', check: 'closed_period_posted', severity: 'error', count: closedPeriodPosted.rows.length, message: '已关闭会计期间存在过账凭证', samples: closedPeriodPosted.rows.slice(0, 20) });
    }

    const badStates = await tx.query(
      `SELECT 'sales' AS "table", "_id", "status" FROM "sales"
        WHERE "tenant_id" = $1 AND "removed" = false AND "status" NOT IN ('draft','confirmed','delivered','completed','expired','cancelled')
       UNION ALL
       SELECT 'purchases', "_id", "status" FROM "purchases"
        WHERE "tenant_id" = $1 AND "removed" = false AND "status" NOT IN ('pending','approved','received','cancelled')
       UNION ALL
       SELECT 'invoices', "_id", "status" FROM "invoices"
        WHERE "tenant_id" = $1 AND "removed" = false AND "status" NOT IN ('draft','pending','sent','paid','overdue','cancelled','refunded')`,
      [tenantId],
    );
    if (badStates.rows.length) {
      findings.push({ invariantCode: 'DOC-01', check: 'document_states', severity: 'warn', count: badStates.rows.length, message: '发现状态集合之外的单据', samples: badStates.rows.slice(0, 20) });
    }

    const missingTenant = await tx.query(
      `SELECT 'sales' AS "table", COUNT(*)::int AS c FROM "sales" WHERE "tenant_id" IS NULL OR "tenant_id" = ''
       UNION ALL SELECT 'purchases', COUNT(*)::int FROM "purchases" WHERE "tenant_id" IS NULL OR "tenant_id" = ''
       UNION ALL SELECT 'inventories', COUNT(*)::int FROM "inventories" WHERE "tenant_id" IS NULL OR "tenant_id" = ''`,
    );
    const rowsWithMissing = missingTenant.rows.filter((r: any) => Number(r.c) > 0);
    if (rowsWithMissing.length) {
      findings.push({ invariantCode: 'TEN-01', check: 'missing_tenant', severity: 'error', count: rowsWithMissing.reduce((s: number, r: any) => s + Number(r.c), 0), message: '存在缺少 tenant_id 的业务行', samples: rowsWithMissing });
    }

    const overpaidSales = await tx.query(
      `SELECT "_id", "totalAmount", "paidAmount", "returnDeducted" FROM "sales"
        WHERE "tenant_id" = $1 AND "removed" = false
          AND COALESCE("paidAmount",0) > COALESCE("totalAmount",0) - COALESCE("returnDeducted",0) + 0.01`,
      [tenantId],
    );
    if (overpaidSales.rows.length) {
      findings.push({ invariantCode: 'SAL-01', check: 'sales_overpaid', severity: 'error', count: overpaidSales.rows.length, message: '销售单已收款超过应收', samples: overpaidSales.rows.slice(0, 20) });
    }

    const overpaidPurchases = await tx.query(
      `SELECT "_id", "totalAmount", "paidAmount", "returnedAmount" FROM "purchases"
        WHERE "tenant_id" = $1 AND "removed" = false
          AND COALESCE("paidAmount",0) > COALESCE("totalAmount",0) - COALESCE("returnedAmount",0) + 0.01`,
      [tenantId],
    );
    if (overpaidPurchases.rows.length) {
      findings.push({ invariantCode: 'PUR-01', check: 'purchase_overpaid', severity: 'error', count: overpaidPurchases.rows.length, message: '采购单已付款超过应付', samples: overpaidPurchases.rows.slice(0, 20) });
    }
  });

  const finishedAt = new Date();
  const status = findings.some((f) => f.severity === 'error') ? 'failed' : 'passed';
  const inserted = await query(
    `INSERT INTO "bi_reconciliation_runs"
     ("tenant_id","scope","status","findings","summary","started_at","finished_at","triggered_by")
     VALUES ($1,$2::jsonb,$3,$4::jsonb,$5::jsonb,$6,$7,$8)
     RETURNING "_id", "started_at", "finished_at"`,
    [
      tenantId,
      JSON.stringify({ checks: scope.checks || 'all', tenantId }),
      status,
      JSON.stringify(findings),
      JSON.stringify({ findingCount: findings.length, errorCount: findings.filter((f) => f.severity === 'error').length, durationMs: finishedAt.getTime() - startedAt.getTime() }),
      startedAt,
      finishedAt,
      scope.triggeredBy || null,
    ],
  );
  return { runId: inserted[0]._id, tenantId, status, findings, startedAt, finishedAt };
}