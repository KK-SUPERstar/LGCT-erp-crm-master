// 012_purchase_lead_time 回滚脚本：移除 purchases.expectedDate/leadDays 列与提前收货审计表。
// 用法：DATABASE=postgresql://... node scripts/rollback-012-purchase-lead-time.js
// 注意：回滚丢失提前期设置与审计记录，仅在确认不需要提前期守卫时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`DROP TABLE IF EXISTS "purchaseleadaudits"`);
  console.log('✓ purchaseleadaudits 表已移除');
  await pool.query(`DROP INDEX IF EXISTS "idx_purchaseleadaudits_tenant"`);
  console.log('✓ idx_purchaseleadaudits_tenant 索引已移除');
  await pool.query(`ALTER TABLE "purchases" DROP COLUMN IF EXISTS "expectedDate"`);
  console.log('✓ purchases.expectedDate 列已移除');
  await pool.query(`ALTER TABLE "purchases" DROP COLUMN IF EXISTS "leadDays"`);
  console.log('✓ purchases.leadDays 列已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '012_purchase_lead_time'`);
  console.log('✓ 012_purchase_lead_time 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
