// B-057：库存余额投影与预留/批次一致性对账查询验证。
// 覆盖：账面库存（bookQty）、QC 可用量（排除 pending/failed）、预留承诺（hard + 未过期 soft）、
// 承诺后可用（committedAvail）、批次成本剩余（batchRemaining）、差异诊断（账面 vs stock、批次超可用、预留超可用、承诺后可用为负）。
// 隔离环境：隔离 PG 55432（lgct_b057_erp），不碰生产 5432/8899。
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool, Client } from 'pg';

const ERP_PORT = 8811;
const ERP_DB = 'lgct_b057_erp';
const JWT_SECRET = 'b057-erp-jwt-secret-0123456789abcdef';

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: Boolean(cond) });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond || !detail ? '' : ` | ${detail}`}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function killTree(pid) {
  if (!pid) return;
  try { spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
}

async function waitPgUp(maxWaitMs = 30_000) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() <= deadline) {
    try {
      const c = new Client({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:55432/postgres' });
      await c.connect();
      await c.query('SELECT 1');
      await c.end();
      return true;
    } catch { await sleep(1000); }
  }
  return false;
}

async function ensurePg() {
  if (await waitPgUp(2000)) return;
  const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
  const DATA_DIR = 'C:\\Users\\cloud_user\\AppData\\Local\\Temp\\lgct-a014-pg';
  const pidFile = join(DATA_DIR, 'postmaster.pid');
  if (existsSync(pidFile)) rmSync(pidFile, { force: true });
  spawnSync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-o', '-p 55432', '-l', 'C:\\Users\\cloud_user\\AppData\\Local\\Temp\\lgct-pg-55432.log', 'start'], { stdio: 'ignore' });
  if (!await waitPgUp(30_000)) throw new Error('隔离 PostgreSQL 启动失败');
}

async function main() {
  await ensurePg();
  // 1. ERP 隔离库 + 迁移
  const adminPool = new Pool({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:55432/postgres' });
  try { await adminPool.query(`CREATE DATABASE ${ERP_DB}`); } catch (e) { if (!/already exists/.test(String(e.message))) throw e; }
  await adminPool.end();
  const erpEnv = { ...process.env, DATABASE: `postgresql://postgres:postgres@127.0.0.1:55432/${ERP_DB}`, NEXT_TELEMETRY_DISABLED: '1' };
  const mig = spawnSync('node', ['db/migrate.js'], { cwd: 'C:\\LGCT-erp-crm-master\\next-backend', env: erpEnv, stdio: 'ignore', encoding: 'utf8' });
  check('ERP 隔离库迁移完成', mig.status === 0, `exit=${mig.status}`);

  // 2. 种子：商品 + 库存流水（含 QC pending）+ 预留（hard + 已过期 soft）+ 批次成本
  const db = new Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55432/${ERP_DB}` });
  // 清理上次运行残留（幂等重跑）
  await db.query(`DELETE FROM "inventories" WHERE "product" = 'p_b057'`);
  await db.query(`DELETE FROM "reservations" WHERE "product" = 'p_b057'`);
  await db.query(`DELETE FROM "batchcosts" WHERE "product" = 'p_b057'`);
  await db.query(`DELETE FROM "products" WHERE "_id" = 'p_b057'`);
  await db.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES ('p_b057','tenant-a-001','余额商品','B057-001',70,10)`);
  // 流水：in 100 + in 20(qcStatus=pending) + out 30 → 账面 90，QC 可用 70
  await db.query(`INSERT INTO "inventories" ("_id","removed","tenant_id","product","type","quantity","warehouse","date") VALUES ('inv1',false,'tenant-a-001','p_b057','in',100,'default',now())`);
  await db.query(`INSERT INTO "inventories" ("_id","removed","tenant_id","product","type","quantity","warehouse","qcStatus","date") VALUES ('inv2',false,'tenant-a-001','p_b057','in',20,'default','pending',now())`);
  await db.query(`INSERT INTO "inventories" ("_id","removed","tenant_id","product","type","quantity","warehouse","date") VALUES ('inv3',false,'tenant-a-001','p_b057','out',30,'default',now())`);
  // 预留：hard 25（在用）+ soft 已过期 15（应排除）
  await db.query(`INSERT INTO "reservations" ("_id","removed","tenant_id","product","warehouse","quantity","type","expiresAt","created") VALUES ('res1',false,'tenant-a-001','p_b057','default',25,'hard',null,now())`);
  await db.query(`INSERT INTO "reservations" ("_id","removed","tenant_id","product","warehouse","quantity","type","expiresAt","created") VALUES ('res2',false,'tenant-a-001','p_b057','default',15,'soft',now() - interval '1 hour',now())`);
  // 批次剩余 80（超过 QC 可用 70 → 差异）
  await db.query(`INSERT INTO "batchcosts" ("_id","removed","tenant_id","product","warehouse","batch","unitCost","remaining","date") VALUES ('bc1',false,'tenant-a-001','p_b057','default','B1',10,80,now())`);
  await db.end();

  // 3. 启动 ERP 后端（standalone）
  const erp = spawn('node', [join('C:\\LGCT-erp-crm-master\\next-backend', '.next', 'standalone', 'server.js')], {
    cwd: 'C:\\LGCT-erp-crm-master\\next-backend',
    env: { ...process.env, PORT: String(ERP_PORT), DATABASE: `postgresql://postgres:postgres@127.0.0.1:55432/${ERP_DB}`,
      JWT_SECRET, AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:8811',
      NEXT_TELEMETRY_DISABLED: '1', HOSTNAME: '127.0.0.1' },
    stdio: 'ignore', detached: true,
  });

  // 4. admin 种子 + 登录 + 查询余额投影
  const erpPool = new Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55432/${ERP_DB}` });
  const salt = 'salt-b057-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await erpPool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES ('admin_b057','B-057','b057@iso.test','owner',true,'tenant-a-001') ON CONFLICT ("_id") DO NOTHING`);
  await erpPool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES ('pw_b057','admin_b057',$1,$2,'[]'::jsonb) ON CONFLICT ("_id") DO UPDATE SET password = $2, salt = $1`, [salt, hash]);
  await erpPool.end();

  let erpReady = false;
  for (let i = 0; i < 90; i++) { try { const r = await fetch(`http://127.0.0.1:${ERP_PORT}/api/sale/list?page=1&items=1`); if (r.status < 500) { erpReady = true; break; } } catch { /* ignore */ } await sleep(2000); }
  check('ERP 后端就绪', erpReady);

  const login = await fetch(`http://127.0.0.1:${ERP_PORT}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'b057@iso.test', password: 'PassA!2026' }),
  });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0].replace(/^erp_token=/, '');
  check('ERP 登录成功', login.ok && Boolean(cookie), `status=${login.status}`);

  const balance = await fetch(`http://127.0.0.1:${ERP_PORT}/api/inventory/balance?product=p_b057`, {
    headers: { authorization: `Bearer ${cookie}` },
  });
  const body = await balance.json();
  check('余额投影返回 200', balance.status === 200, `status=${balance.status} ${JSON.stringify(body).slice(0, 150)}`);
  const row = (body.result || []).find((r) => r.product === 'p_b057');
  check('账面库存 bookQty=90（含 QC pending）', row && Number(row.bookQty) === 90, `bookQty=${row?.bookQty}`);
  check('QC 可用量 qcAvailable=70（排除 pending）', row && Number(row.qcAvailable) === 70, `qcAvailable=${row?.qcAvailable}`);
  check('预留承诺 reserved=25（排除已过期 soft）', row && Number(row.reserved) === 25, `reserved=${row?.reserved}`);
  check('承诺后可用 committedAvail=45', row && Number(row.committedAvail) === 45, `committedAvail=${row?.committedAvail}`);
  check('批次剩余 batchRemaining=80', row && Number(row.batchRemaining) === 80, `batchRemaining=${row?.batchRemaining}`);
  const disc = (row?.discrepancies || []).map(String);
  check('差异：账面 vs stock（90 vs 70）', disc.some((d) => d.includes('default_warehouse_book_vs_stock') && d.includes('90') && d.includes('70')), JSON.stringify(disc));
  check('差异：批次剩余超可用（80 > 70）', disc.some((d) => d.includes('batch_over_available') && d.includes('80') && d.includes('70')), JSON.stringify(disc));
  check('差异：预留超可用（25 > 70）未误报', !disc.some((d) => d.includes('reserved_over_available')), JSON.stringify(disc));

  // 5. 库维度过滤
  const whBalance = await fetch(`http://127.0.0.1:${ERP_PORT}/api/inventory/balance?warehouse=default`, {
    headers: { authorization: `Bearer ${cookie}` },
  });
  const whBody = await whBalance.json();
  check('仓过滤返回投影（default 仓行）', whBody.result?.length >= 1 && whBody.result.some((r) => r.warehouse === 'default'), `count=${whBody.result?.length}`);

  killTree(erp.pid);
  console.log(JSON.stringify({ ok: results.every((r) => r.ok), suite: 'erp-inventory-balance', cases: results.length, failed: results.filter((r) => !r.ok).map((r) => r.name) }));
  if (!results.every((r) => r.ok)) process.exit(1);
}

main().catch((err) => {
  console.error('B-057 验证异常：', err?.stack || err);
  process.exit(1);
});
