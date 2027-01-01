// 025_tenant_scoped_document_numbers 回滚脚本：单据号唯一约束恢复为全局唯一（事务包裹，失败整体回滚）。
// 用法：DATABASE=postgresql://... node scripts/rollback-025-tenant-scoped-document-numbers.js
// 注意：若库内已存在跨租户重号，恢复全局唯一索引会失败并整体回滚（不留下更弱约束），需先清重号。
'use strict';
const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`DROP INDEX IF EXISTS "uq_sales_number"`);
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS "uq_sales_number" ON "sales" ("number") WHERE "removed" = false`);
    await client.query(`DROP INDEX IF EXISTS "uq_purchases_number"`);
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS "uq_purchases_number" ON "purchases" ("number") WHERE "removed" = false`);
    await client.query(`DROP INDEX IF EXISTS "idx_sales_tenant_number"`);
    await client.query(`DROP INDEX IF EXISTS "idx_purchases_tenant_number"`);
    await client.query(`DELETE FROM "schema_migrations" WHERE "version" = '025_tenant_scoped_document_numbers'`);
    await client.query('COMMIT');
    console.log('✓ 单据号唯一约束已恢复全局口径（事务提交）');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('回滚失败（已整体回滚，约束未变弱）:', err && err.message ? err.message : err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => { console.error('回滚失败:', err && err.message ? err.message : err); process.exit(1); });
