// 010_credit_limit 回滚脚本：移除 clients.creditLimit 列。
// 用法：DATABASE=postgresql://... node scripts/rollback-010-credit-limit.js
// 注意：回滚丢失信用额度设置，仅在确认不需要信用管控时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`ALTER TABLE "clients" DROP COLUMN IF EXISTS "creditLimit"`);
  console.log('✓ clients.creditLimit 列已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '010_credit_limit'`);
  console.log('✓ 010_credit_limit 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
