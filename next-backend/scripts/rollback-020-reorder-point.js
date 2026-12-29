// 020_reorder_point 回滚脚本：移除 products.leadTimeDays 与 safetyStock 列。
// 用法：DATABASE=postgresql://... node scripts/rollback-020-reorder-point.js
// 注意：回滚丢失重订货点策略，仅在确认不需要重订货点补货时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`ALTER TABLE "products" DROP COLUMN IF EXISTS "leadTimeDays"`);
  console.log('✓ products.leadTimeDays 列已移除');
  await pool.query(`ALTER TABLE "products" DROP COLUMN IF EXISTS "safetyStock"`);
  console.log('✓ products.safetyStock 列已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '020_reorder_point'`);
  console.log('✓ 020_reorder_point 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
