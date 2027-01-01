// 023_idempotency_keys 回滚脚本：删除平台幂等表 idempotency_keys。
// 用法：DATABASE=postgresql://... node scripts/rollback-023-idempotency-keys.js
// 注意：回滚会丢失在途/已完成的幂等记录，重放能力随之消失；回滚后可重新执行 migrate.js 恢复（表结构重建，历史响应不可恢复）。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`DROP INDEX IF EXISTS "idx_idempotency_expires"`);
  console.log('✓ idx_idempotency_expires 索引已移除');
  await pool.query(`DROP TABLE IF EXISTS "idempotency_keys"`);
  console.log('✓ idempotency_keys 表已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '023_idempotency_keys'`);
  console.log('✓ 023_idempotency_keys 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
