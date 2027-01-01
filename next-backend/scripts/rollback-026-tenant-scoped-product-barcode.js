// 026_tenant_scoped_product_barcode 回滚脚本：条码唯一约束恢复为全局唯一。
// 用法：DATABASE=postgresql://... node scripts/rollback-026-tenant-scoped-product-barcode.js
'use strict';
const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`DROP INDEX IF EXISTS "uq_products_barcode"`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS "uq_products_barcode" ON "products" ("barcode") WHERE "removed" = false AND "barcode" IS NOT NULL`);
  console.log('✓ 条码唯一约束已恢复全局口径');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '026_tenant_scoped_product_barcode'`);
  console.log('✓ 026 迁移记录已移除');
  await pool.end();
}

main().catch((err) => { console.error('回滚失败:', err && err.message ? err.message : err); process.exit(1); });
