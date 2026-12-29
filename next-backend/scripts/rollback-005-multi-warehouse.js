// 005_multi_warehouse 回滚脚本：移除 warehouses 表与 inventories/products 的仓维度列。
// 用法：DATABASE=postgresql://... node scripts/rollback-005-multi-warehouse.js
// 注意：回滚会丢失仓库维度信息（库存流水 warehouse 列数据保留但不再可写），
// 仅在确认不需要多仓时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`DROP TABLE IF EXISTS "warehouses"`);
  console.log('✓ warehouses 表已移除');
  for (const table of ['inventories', 'products']) {
    await pool.query(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "warehouse"`);
    await pool.query(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "defaultWarehouse"`);
    console.log(`✓ ${table} 仓维度列已移除`);
  }
  await pool.query(`DROP INDEX IF EXISTS "idx_inventories_warehouse"`);
  console.log('✓ idx_inventories_warehouse 索引已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '005_multi_warehouse'`);
  console.log('✓ 005_multi_warehouse 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
