// 017_batch_priority 回滚脚本：移除 inventories.priority 与 batchStatus 列及索引。
// 用法：DATABASE=postgresql://... node scripts/rollback-017-batch-priority.js
// 注意：回滚丢失批次优先级与状态，仅在确认不需要批次优先级拣选时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`DROP INDEX IF EXISTS "idx_inventories_batch_priority"`);
  console.log('✓ idx_inventories_batch_priority 索引已移除');
  await pool.query(`ALTER TABLE "inventories" DROP COLUMN IF EXISTS "priority"`);
  console.log('✓ inventories.priority 列已移除');
  await pool.query(`ALTER TABLE "inventories" DROP COLUMN IF EXISTS "batchStatus"`);
  console.log('✓ inventories.batchStatus 列已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '017_batch_priority'`);
  console.log('✓ 017_batch_priority 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
