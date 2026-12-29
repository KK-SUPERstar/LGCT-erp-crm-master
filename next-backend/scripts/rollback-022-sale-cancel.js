// 022_sale_cancel 回滚脚本：移除 sales.cancelledBy/cancelledAt/cancelReason 列。
// 用法：DATABASE=postgresql://... node scripts/rollback-022-sale-cancel.js
// 注意：回滚丢失作废留痕，仅在确认不需要销售作废状态机时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`ALTER TABLE "sales" DROP COLUMN IF EXISTS "cancelledBy"`);
  console.log('✓ sales.cancelledBy 列已移除');
  await pool.query(`ALTER TABLE "sales" DROP COLUMN IF EXISTS "cancelledAt"`);
  console.log('✓ sales.cancelledAt 列已移除');
  await pool.query(`ALTER TABLE "sales" DROP COLUMN IF EXISTS "cancelReason"`);
  console.log('✓ sales.cancelReason 列已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '022_sale_cancel'`);
  console.log('✓ 022_sale_cancel 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
