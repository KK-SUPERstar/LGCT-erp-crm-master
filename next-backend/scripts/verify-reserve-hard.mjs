// B-033：CAP-GAP-009 allocation.reserve_hard 硬预留验证（隔离 PG 55446 + 后端 :8803 + 前端 :4030）
// 覆盖：硬预留记录（reservations type=hard，B-025 迁移 006 落地）、可用量扣减硬预留、
//       出库消耗硬预留（FIFO 释放）、取消释放硬预留、回滚脚本、前端库存预留页硬预留标签。
// 用法（单次命令内跑完）：node scripts/verify-reserve-hard.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55446;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-reserve-hard-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8803';
const WEB = 'http://127.0.0.1:4030';
const JWT_SECRET = 'b033-reserve-hard-secret-0123456789';
const CHROME = process.env.CHROME_PATH || String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`;

const results = [];
let backendPid = null;
let frontendPid = null;
let browser = null;
function check(name, cond, detail = '') {
  results.push({ name, ok: Boolean(cond) });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond || !detail ? '' : ` | ${detail}`}`);
}
function sync(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { stdio: 'ignore', ...opts });
}
function killTree(pid) {
  if (!pid) return;
  try { spawnSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore' }); } catch { /* ignore */ }
}
async function cleanupPorts() {
  for (const port of [PG_PORT, 8803, 4030]) {
    try {
      const out = spawnSync('netstat.exe', ['-ano', '-p', 'tcp'], { encoding: 'utf8', stdio: 'ignore' }).stdout || '';
      for (const line of out.split('\n')) {
          if (line.includes(`:${port} `) && line.includes('LISTENING')) {
            const pid = Number(line.trim().split(/\s+/).pop());
            if (pid) { console.log(`[cleanup] 端口 ${port} 被 PID ${pid} 占用，终止`); killTree(pid); }
          }
        }
    } catch { /* ignore */ }
  }
  await sleep(1500);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  await cleanupPorts();

  // 1. 隔离 PG + 迁移 000-009（硬预留表 = reservations，迁移 006 落地，含 tenant_id 与回滚脚本）
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  sync(join(PG_BIN, 'initdb.exe'), ['-D', DATA_DIR, '-U', 'postgres', '-E', 'UTF8'], { cwd: DATA_DIR });
  sync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-l', join(DATA_DIR, 'pg.log'), '-o', `-p ${PG_PORT} -h 127.0.0.1`, '-w', 'start']);
  const adminPool = new Pool({ connectionString: `postgresql://postgres@127.0.0.1:${PG_PORT}/postgres` });
  for (let i = 0; i < 60; i++) { try { await adminPool.query('SELECT 1'); break; } catch { await sleep(500); } }
  await adminPool.query('CREATE DATABASE lgct_erp_iso');
  await adminPool.end();
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const pool = new Pool({ connectionString: DB_URL });
  const applied = (await pool.query(`SELECT "version" FROM "schema_migrations" ORDER BY "version"`)).rows.map((r) => r.version);
  check('迁移 006_allocation_reservations 落地（硬预留表 reservations）', applied.includes('006_allocation_reservations'), `versions=${applied}`);
  const resCols = (await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name='reservations' ORDER BY ordinal_position`)).rows.map((r) => r.column_name);
  check('reservations 含 tenant_id/type/hard 支持列', resCols.includes('tenant_id') && resCols.includes('type'), `cols=${resCols.join(',')}`);
  const salt = 'salt-rh-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_rh','硬预留管理员','a@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_rh','admin_rh',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "warehouses" ("_id","tenant_id","name","code","isDefault") VALUES
    ('wh_default_tenant-a-001','tenant-a-001','默认仓库',null,true)`);
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES
    ('prod_rh','tenant-a-001','硬预留商品','RH-001',100,10)`);
  await pool.query(`INSERT INTO "inventories" ("_id","tenant_id","createdBy","product","type","quantity","warehouse","date") VALUES
    ('inv_rh_100','tenant-a-001','admin_rh','prod_rh','in',100,'default',now())`);
  await pool.end();

  // 2. 启动后端（:8803）与前端（:4030）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8803', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4030' },
    stdio: 'inherit',
  }).pid;
  let apiReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${API}/api/health`); if (r.status < 500) { apiReady = true; break; } } catch { /* retry */ }
  }
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '4030'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'ignore',
  }).pid;
  let webReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${WEB}/login`); if (r.status < 500) { webReady = true; break; } } catch { /* retry */ }
  }
  check('隔离环境就绪（PG 55446 + 后端 :8803 + 前端 :4030）', apiReady && webReady);
  if (!apiReady || !webReady) { killTree(backendPid); killTree(frontendPid); throw new Error('server not ready'); }

  // 3. 登录
  const login = await fetch(`${API}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@iso.test', password: 'PassA!2026' }),
  });
  const token = (login.headers.get('set-cookie') || '').split(';')[0].replace(/^erp_token=/, '');
  check('登录成功', login.status === 200 && Boolean(token));
  const H = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const api = async (path, opts = {}) => {
    const r = await fetch(`${API}/api/${path}`, { ...opts, headers: { ...H, ...(opts.headers || {}) } });
    let body = null;
    try { body = await r.json(); } catch { /* ignore */ }
    return { status: r.status, body };
  };

  // 4. 硬预留创建：type=hard 无 TTL（长期占用）
  const hard = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_rh', warehouse: 'default', quantity: 30, type: 'hard' }) });
  check('硬预留创建成功（30，type=hard，无 TTL）', hard.status === 200 && hard.body.result.type === 'hard' && hard.body.result.expiresAt === null, JSON.stringify(hard.body?.result));
  const hardId = hard.body.result._id;

  // 5. 可用量扣减硬预留：再预留 70 成功、71 被拒
  const r70 = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_rh', warehouse: 'default', quantity: 70, type: 'hard' }) });
  check('可用量扣减硬预留（70 成功）', r70.status === 200, JSON.stringify(r70.body?.message || ''));
  const r71 = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_rh', warehouse: 'default', quantity: 71, type: 'hard' }) });
  check('硬预留占用后超可预留量被拒（400）', r71.status === 400, `status=${r71.status}`);
  const list1 = await api('reservation/list');
  const hardActive = (list1.body?.result || []).filter((r) => r.type === 'hard');
  check('活跃硬预留 2 条（30 + 70）', hardActive.length === 2, JSON.stringify(hardActive.map((r) => r.quantity)));

  // 6. 出库消耗硬预留：销售出库 30（reservations 指定）→ 硬预留 FIFO 消耗释放
  const client = await api('client/create', { method: 'POST', body: JSON.stringify({ name: '硬预留出库客户' }) });
  check('客户创建成功', client.status === 200);
  const sale = await api('sale/create', { method: 'POST', body: JSON.stringify({
    client: client.body.result._id,
    warehouse: 'default',
    reservations: [{ product: 'prod_rh', warehouse: 'default', quantity: 30 }],
    items: [{ product: 'prod_rh', quantity: 30, price: 20, costPrice: 10 }],
    autoReceivableConfirm: true,
  }) });
  check('销售出库消耗硬预留成功', sale.status === 200, JSON.stringify(sale.body?.message || ''));
  const p2 = new Pool({ connectionString: DB_URL });
  const hardAfter = await p2.query(`SELECT "removed" FROM "reservations" WHERE "_id" = $1`, [hardId]);
  check('出库后硬预留已消耗释放（removed=true）', hardAfter.rows[0]?.removed === true, JSON.stringify(hardAfter.rows[0]));

  // 7. 取消释放剩余硬预留
  const list2 = await api('reservation/list');
  const remaining = (list2.body?.result || []).filter((r) => r.type === 'hard');
  check('出库消耗后剩 1 条硬预留（70）', remaining.length === 1 && Math.abs(Number(remaining[0].quantity) - 70) < 0.01, JSON.stringify(remaining.map((r) => r.quantity)));
  const cancel = await api(`reservation/cancel/${remaining[0]._id}`, { method: 'POST', body: JSON.stringify({ reason: '硬预留取消释放' }) });
  check('取消释放硬预留成功', cancel.status === 200, JSON.stringify(cancel.body?.message || ''));
  const list3 = await api('reservation/list');
  check('取消后无活跃硬预留', (list3.body?.result || []).filter((r) => r.type === 'hard').length === 0, JSON.stringify((list3.body?.result || []).map((r) => `${r.type}:${r.quantity}`)));
  const audit = await p2.query(`SELECT "type","quantity" FROM "reservationaudits" WHERE "reservation" = $1 AND "type" = 'cancelled'`, [remaining[0]._id]);
  check('硬预留取消写释放审计', audit.rows.length === 1 && Number(audit.rows[0].quantity) === 70, JSON.stringify(audit.rows));
  await p2.end();

  // 8. 回滚脚本（006 回滚脚本移除 reservations 表 → 迁移重放恢复）
  sync('node', ['scripts/rollback-006-allocation.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const p3 = new Pool({ connectionString: DB_URL });
  const tblGone = await p3.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='reservations'`);
  check('回滚脚本移除 reservations 表', tblGone.rows[0].n === 0);
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const tblBack = await p3.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='reservations'`);
  check('迁移重放恢复 reservations 表', tblBack.rows[0].n === 1);
  await p3.end();

  // 9. 浏览器：库存预留页硬预留标签
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8803'); } catch { /* ignore */ } });
  const page = await context.newPage();
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('a@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/inventory/reservations`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(1500);
  const resText = await page.locator('body').innerText().catch(() => '');
  check('库存预留页含硬预留类型标签', resText.includes('硬预留'), resText.slice(0, 150));

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-reserve-hard', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
  if (failed.length) process.exitCode = 1;
}

main()
  .catch((err) => { console.error('验证失败:', err && err.message ? err.message : err); process.exitCode = 1; })
  .finally(() => {
    if (browser) { try { browser.close().catch(() => {}); } catch { /* ignore */ } }
    killTree(backendPid);
    killTree(frontendPid);
    try { spawnSync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', timeout: 30_000 }); } catch { /* ignore */ }
    try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
  });
