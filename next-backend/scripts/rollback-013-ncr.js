// 013_ncr 回滚脚本：移除 NCR 单据表。
// 用法：DATABASE=postgresql://... node scripts/rollback-013-ncr.js
// 注意：回滚丢失 NCR 与评审记录，仅在确认不需要不合格品评审时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`DROP TABLE IF EXISTS "ncls"`);
  console.log('✓ ncls 表已移除');
  await pool.query(`DROP INDEX IF EXISTS "idx_ncls_tenant"`);
  console.log('✓ idx_ncls_tenant 索引已移除');
  await pool.query(`DROP INDEX IF EXISTS "idx_ncls_supplier"`);
  console.log('✓ idx_ncls_supplier 索引已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '013_ncr'`);
  console.log('✓ 013_ncr 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
