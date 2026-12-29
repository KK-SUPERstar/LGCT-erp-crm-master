// 006_allocation_reservations 回滚脚本：移除预留表。
// 用法：DATABASE=postgresql://... node scripts/rollback-006-allocation.js
// 注意：回滚会丢失预留记录（未消耗的预留随表移除），仅在确认不需要预留模型时使用；
// 回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`DROP TABLE IF EXISTS "reservations"`);
  console.log('✓ reservations 表已移除');
  await pool.query(`DROP INDEX IF EXISTS "idx_reservations_tenant"`);
  console.log('✓ idx_reservations_tenant 索引已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '006_allocation_reservations'`);
  console.log('✓ 006_allocation_reservations 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
