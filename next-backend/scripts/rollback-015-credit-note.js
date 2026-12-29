// 015_credit_note 回滚脚本：移除贷项凭证表。
// 用法：DATABASE=postgresql://... node scripts/rollback-015-credit-note.js
// 注意：回滚丢失贷项凭证记录，仅在确认不需要贷项凭证时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`DROP TABLE IF EXISTS "creditnotes"`);
  console.log('✓ creditnotes 表已移除');
  await pool.query(`DROP INDEX IF EXISTS "idx_creditnotes_tenant"`);
  console.log('✓ idx_creditnotes_tenant 索引已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '015_credit_note'`);
  console.log('✓ 015_credit_note 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
