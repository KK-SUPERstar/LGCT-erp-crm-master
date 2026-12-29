// 014_quality_inspect 回滚脚本：移除 inspections 质检单表与 inventories.qcStatus 列。
// 用法：DATABASE=postgresql://... node scripts/rollback-014-quality-inspect.js
// 注意：回滚丢失检验单与待检状态，仅在确认不需要来料检验时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`DROP TABLE IF EXISTS "inspections"`);
  console.log('✓ inspections 表已移除');
  await pool.query(`DROP INDEX IF EXISTS "idx_inspections_tenant"`);
  console.log('✓ idx_inspections_tenant 索引已移除');
  await pool.query(`ALTER TABLE "inventories" DROP COLUMN IF EXISTS "qcStatus"`);
  console.log('✓ inventories.qcStatus 列已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '014_quality_inspect'`);
  console.log('✓ 014_quality_inspect 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
