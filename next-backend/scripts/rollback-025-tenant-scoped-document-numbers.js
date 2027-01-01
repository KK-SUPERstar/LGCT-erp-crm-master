// 025_tenant_scoped_document_numbers 回滚脚本：单据号唯一约束恢复为全局唯一。
// 用法：DATABASE=postgresql://... node scripts/rollback-025-tenant-scoped-document-numbers.js
'use strict';
const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`DROP INDEX IF EXISTS "uq_sales_number"`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS "uq_sales_number" ON "sales" ("number") WHERE "removed" = false`);
  await pool.query(`DROP INDEX IF EXISTS "uq_purchases_number"`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS "uq_purchases_number" ON "purchases" ("number") WHERE "removed" = false`);
  await pool.query(`DROP INDEX IF EXISTS "idx_sales_tenant_number"`);
  await pool.query(`DROP INDEX IF EXISTS "idx_purchases_tenant_number"`);
  console.log('✓ 单据号唯一约束已恢复全局口径');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '025_tenant_scoped_document_numbers'`);
  console.log('✓ 025 迁移记录已移除');
  await pool.end();
}

main().catch((err) => { console.error('回滚失败:', err && err.message ? err.message : err); process.exit(1); });
