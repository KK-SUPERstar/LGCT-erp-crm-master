// 019_min_max_replenish 回滚脚本：移除 products.maxStock/moq/packSize 列。
// 用法：DATABASE=postgresql://... node scripts/rollback-019-min-max-replenish.js
// 注意：回滚丢失补货策略字段，仅在确认不需要最小最大补货时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`ALTER TABLE "products" DROP COLUMN IF EXISTS "maxStock"`);
  console.log('✓ products.maxStock 列已移除');
  await pool.query(`ALTER TABLE "products" DROP COLUMN IF EXISTS "moq"`);
  console.log('✓ products.moq 列已移除');
  await pool.query(`ALTER TABLE "products" DROP COLUMN IF EXISTS "packSize"`);
  console.log('✓ products.packSize 列已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '019_min_max_replenish'`);
  console.log('✓ 019_min_max_replenish 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
