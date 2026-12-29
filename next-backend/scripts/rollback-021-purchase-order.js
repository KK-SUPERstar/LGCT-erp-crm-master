// 021_purchase_order 回滚脚本：移除 purchases.orderedBy 与 orderedAt 列。
// 用法：DATABASE=postgresql://... node scripts/rollback-021-purchase-order.js
// 注意：回滚丢失下达留痕，仅在确认不需要采购申请/订单拆分时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`ALTER TABLE "purchases" DROP COLUMN IF EXISTS "orderedBy"`);
  console.log('✓ purchases.orderedBy 列已移除');
  await pool.query(`ALTER TABLE "purchases" DROP COLUMN IF EXISTS "orderedAt"`);
  console.log('✓ purchases.orderedAt 列已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '021_purchase_order'`);
  console.log('✓ 021_purchase_order 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
