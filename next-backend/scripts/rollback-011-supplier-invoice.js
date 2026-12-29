// 011_supplier_invoice 回滚脚本：移除供应商发票表。
// 用法：DATABASE=postgresql://... node scripts/rollback-011-supplier-invoice.js
// 注意：回滚丢失发票与匹配记录，仅在确认不需要三单匹配时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`DROP TABLE IF EXISTS "supplierinvoices"`);
  console.log('✓ supplierinvoices 表已移除');
  await pool.query(`DROP INDEX IF EXISTS "idx_supplierinvoices_tenant"`);
  console.log('✓ idx_supplierinvoices_tenant 索引已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '011_supplier_invoice'`);
  console.log('✓ 011_supplier_invoice 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
