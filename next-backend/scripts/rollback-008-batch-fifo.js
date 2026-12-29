// 008_batch_fifo_cost 回滚脚本：移除 batchcosts 批次成本表。
// 用法：DATABASE=postgresql://... node scripts/rollback-008-batch-fifo.js
// 注意：回滚丢失批次成本记录，仅在确认不需要 FIFO 批次成本时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`DROP TABLE IF EXISTS "batchcosts"`);
  console.log('✓ batchcosts 表已移除');
  await pool.query(`DROP INDEX IF EXISTS "idx_batchcosts_fifo"`);
  console.log('✓ idx_batchcosts_fifo 索引已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '008_batch_fifo_cost'`);
  console.log('✓ 008_batch_fifo_cost 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
