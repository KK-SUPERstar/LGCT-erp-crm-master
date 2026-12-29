// 004_multi_currency 回滚脚本：移除业务单据表的 currency / exchangeRate 列。
// 用法：DATABASE=postgresql://... node scripts/rollback-004-multi-currency.js
// 注意：回滚会丢失单据币种信息（数据保留在 currency/exchangeRate 列中），
// 仅在确认不需要多币种时使用；回滚后可重新执行 migrate.js 恢复。
'use strict';

const { Pool } = require('pg');

const TABLES = ['sales', 'purchases', 'payments', 'paymentouts'];
const COLUMNS = ['currency', 'exchangeRate'];

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  await pool.query('SELECT 1');
  for (const table of TABLES) {
    for (const column of COLUMNS) {
      await pool.query(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "${column}"`);
      console.log(`✓ 已回滚 ${table}.${column}`);
    }
  }
  await pool.query(`DELETE FROM "schema_migrations" WHERE "version" = '004_multi_currency'`);
  console.log('✓ 004_multi_currency 迁移记录已移除');
  await pool.end();
}

main().catch((err) => {
  console.error('回滚失败:', err && err.message ? err.message : err);
  process.exit(1);
});
