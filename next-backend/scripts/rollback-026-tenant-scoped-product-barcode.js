// 026_tenant_scoped_product_barcode 回滚脚本：条码唯一约束恢复为全局唯一（事务包裹，失败整体回滚）。
// 用法：DATABASE=postgresql://... node scripts/rollback-026-tenant-scoped-product-barcode.js
'use strict';
const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`DROP INDEX IF EXISTS "uq_products_barcode"`);
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS "uq_products_barcode" ON "products" ("barcode") WHERE "removed" = false AND "barcode" IS NOT NULL`);
    await client.query(`DELETE FROM "schema_migrations" WHERE "version" = '026_tenant_scoped_product_barcode'`);
    await client.query('COMMIT');
    console.log('✓ 条码唯一约束已恢复全局口径（事务提交）');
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
