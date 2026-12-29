// 007_batch_fefo 回滚脚本：移除 inventories 的批次/效期列。
// 用法：DATABASE=postgresql://... node scripts/rollback-007-batch-fefo.js
// 注意：回滚丢失批次效期信息，仅在确认不需要 FEFO 拣货时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`ALTER TABLE "inventories" DROP COLUMN IF EXISTS "batch"`);
  console.log('✓ inventories.batch 列已移除');
  await pool.query(`ALTER TABLE "inventories" DROP COLUMN IF EXISTS "expiryDate"`);
  console.log('✓ inventories.expiryDate 列已移除');
  await pool.query(`DROP INDEX IF EXISTS "idx_inventories_fefo"`);
  console.log('✓ idx_inventories_fefo 索引已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '007_batch_fefo'`);
  console.log('✓ 007_batch_fefo 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
