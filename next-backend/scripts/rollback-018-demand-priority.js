// 018_demand_priority 回滚脚本：移除 saleallocations 分配决策表与 sales.priority 列。
// 用法：DATABASE=postgresql://... node scripts/rollback-018-demand-priority.js
// 注意：回滚丢失分配决策记录与需求优先级，仅在确认不需要需求优先级分配时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`DROP TABLE IF EXISTS "saleallocations"`);
  console.log('✓ saleallocations 表已移除');
  await pool.query(`DROP INDEX IF EXISTS "idx_saleallocations_tenant"`);
  console.log('✓ idx_saleallocations_tenant 索引已移除');
  await pool.query(`ALTER TABLE "sales" DROP COLUMN IF EXISTS "priority"`);
  console.log('✓ sales.priority 列已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '018_demand_priority'`);
  console.log('✓ 018_demand_priority 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
