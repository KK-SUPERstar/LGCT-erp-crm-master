// 024_business_integrity 回滚脚本：移除业务不变量内核的 bi_* 表、总账表、触发器与业务表 CHECK 约束。
// 用法：DATABASE=postgresql://... node scripts/rollback-024-business-integrity.js
// 注意：回滚丢失 bi_execution_log/bi_audit_violations/bi_reconciliation_runs 审计与总账凭证；
// 已产生总账凭证的环境回滚后凭证无法恢复，仅在确认不需要完整性内核时使用；回滚后可重新 migrate.js。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  for (const trg of ['trg_fin_period_guard', 'trg_fin_block_posted_lines', 'trg_fin_block_posted_voucher', 'trg_fin_lines_balance', 'trg_fin_voucher_balance']) {
    const table = trg.includes('lines') ? 'fin_voucher_lines' : 'fin_vouchers';
    await pool.query(`DROP TRIGGER IF EXISTS "${trg}" ON "${table}"`);
    console.log(`✓ 触发器 ${trg} 已移除`);
  }
  await pool.query(`DROP TRIGGER IF EXISTS "trg_bi_guard_core_policy" ON "bi_tenant_policies"`);
  for (const fn of ['fin_period_guard_trigger', 'fin_block_posted_lines', 'fin_block_posted_voucher', 'fin_voucher_lines_balance_trigger', 'fin_voucher_balance_trigger', 'fin_assert_voucher_balanced', 'bi_guard_core_policy']) {
    await pool.query(`DROP FUNCTION IF EXISTS "${fn}"`);
  }
  console.log('✓ 内核函数已移除');
  const tableOf = (c) => c.startsWith('ck_products') ? 'products' : c.startsWith('ck_inventories') ? 'inventories' : c.startsWith('ck_sales') ? 'sales' : c.startsWith('ck_purchases') ? 'purchases' : c.startsWith('ck_paymentouts') ? 'paymentouts' : c.startsWith('ck_payments') ? 'payments' : 'invoices';
  for (const c of ['ck_invoices_amounts_nonnegative', 'ck_paymentouts_amount_positive', 'ck_payments_amount_positive', 'ck_purchases_paid_within_total', 'ck_purchases_amounts_nonnegative', 'ck_sales_paid_within_total', 'ck_sales_amounts_nonnegative', 'ck_inventories_quantity_positive', 'ck_products_stock_nonnegative']) {
    await pool.query(`ALTER TABLE "${tableOf(c)}" DROP CONSTRAINT IF EXISTS "${c}"`);
    console.log(`✓ 约束 ${c} 已移除`);
  }
  await pool.query(`DROP TABLE IF EXISTS "fin_voucher_lines" CASCADE`);
  await pool.query(`DROP TABLE IF EXISTS "fin_vouchers" CASCADE`);
  await pool.query(`DROP TABLE IF EXISTS "fin_accounting_periods" CASCADE`);
  await pool.query(`DROP TABLE IF EXISTS "bi_outbox_events" CASCADE`);
  await pool.query(`DROP TABLE IF EXISTS "bi_migration_issues" CASCADE`);
  await pool.query(`DROP TABLE IF EXISTS "bi_reconciliation_runs" CASCADE`);
  await pool.query(`DROP TABLE IF EXISTS "bi_audit_violations" CASCADE`);
  await pool.query(`DROP TABLE IF EXISTS "bi_execution_log" CASCADE`);
  await pool.query(`DROP TABLE IF EXISTS "bi_tenant_policies" CASCADE`);
  await pool.query(`DROP TABLE IF EXISTS "bi_invariant_versions" CASCADE`);
  await pool.query(`DROP TABLE IF EXISTS "bi_invariants" CASCADE`);
  console.log('✓ bi_*/fin_* 表已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '024_business_integrity'`);
  console.log('✓ 024_business_integrity 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
