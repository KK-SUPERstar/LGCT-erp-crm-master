// 016_credit_terms 回滚脚本：移除 creditapprovals 审批表与 sales.dueDate 列。
// 用法：DATABASE=postgresql://... node scripts/rollback-016-credit-terms.js
// 注意：回滚丢失信用审批记录与到期日，仅在确认不需要账期/信用审批时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`DROP TABLE IF EXISTS "creditapprovals"`);
  console.log('✓ creditapprovals 表已移除');
  await pool.query(`DROP INDEX IF EXISTS "idx_creditapprovals_tenant"`);
  console.log('✓ idx_creditapprovals_tenant 索引已移除');
  await pool.query(`ALTER TABLE "sales" DROP COLUMN IF EXISTS "dueDate"`);
  console.log('✓ sales.dueDate 列已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '016_credit_terms'`);
  console.log('✓ 016_credit_terms 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
