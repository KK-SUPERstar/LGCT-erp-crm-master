// 009_reservation_audit 回滚脚本：移除预留释放审计表。
// 用法：DATABASE=postgresql://... node scripts/rollback-009-reservation-audit.js
// 注意：回滚丢失审计记录，仅在确认不需要预留审计时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  await pool.query(`DROP TABLE IF EXISTS "reservationaudits"`);
  console.log('✓ reservationaudits 表已移除');
  await pool.query(`DROP INDEX IF EXISTS "idx_reservationaudits_tenant"`);
  console.log('✓ idx_reservationaudits_tenant 索引已移除');
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '009_reservation_audit'`);
  console.log('✓ 009_reservation_audit 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
