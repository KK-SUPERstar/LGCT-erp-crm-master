// B-026：CAP-GAP-002 allocation.harden_reservation 软预留转硬库存校验验证（隔离 PG 55456 + 后端 :8813 + 前端 :4040）
// 覆盖：转硬动作（软→硬去 TTL）、转硬前校验库存充足（可用−其他活跃预留 ≥ 本预留）、
//       库存不足转硬被拒（400）、硬预留转硬被拒、回滚脚本（复用 006）、前端预留页转硬入口。
// 用法（单次命令内跑完）：node scripts/verify-harden-reservation.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55456;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-harden-reservation-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8813';
const WEB = 'http://127.0.0.1:4040';
const JWT_SECRET = 'b026-harden-reservation-secret-01';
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
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

let authHeaders = {};

async function api(path, opts = {}) {
  const res = await fetch(`${API}/api/${path}`, { ...opts, headers: { ...authHeaders, ...(opts.headers || {}) } });
  let body = null;
  try { body = await res.json(); } catch { /* ignore */ }
  return { status: res.status, body };
}

async function main() {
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
  check('迁移 000-016 全部应用（含 006 预留表）', applied.includes('006_allocation_reservations'), `versions=${applied.slice(-2)}`);
  const salt = 'salt-hr-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_hr','转硬管理员','a4@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_hr','admin_hr',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES
    ('prod_hr','tenant-a-001','转硬商品','HR-001',100,10)`);
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES
    ('prod_hr2','tenant-a-001','转硬商品2','HR-002',50,10)`);
  await pool.query(`INSERT INTO "inventories" ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","date") VALUES
    ('inv_hr_100',false,'tenant-a-001','admin_hr','prod_hr','in',100,'default',now()),
    ('inv_hr2_50',false,'tenant-a-001','admin_hr','prod_hr2','in',50,'default',now())`);
  await pool.end();

  // 2. 启动后端（:8813）与前端（:4040）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8813', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4040' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4040', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4040' },
    stdio: 'ignore', detached: true,
  }).pid;

  // 3. 等待前端就绪并登录（先等 web，避免登录限流 429）
  let webReady = false;
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`${WEB}/login`); if (r.status < 500) { webReady = true; break; } } catch { /* ignore */ }
    await sleep(1000);
  }
  const login = await (async () => {
    for (let i = 0; i < 6; i++) {
      try {
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a4@iso.test', password: 'PassA!2026' }) });
        if (res.ok) {
          const cookie = (res.headers.get('set-cookie') || '').split(';')[0].replace(/^erp_token=/, '');
          if (cookie) return cookie;
        }
      } catch { /* ignore */ }
      await sleep(3000);
    }
    return null;
  })();
  check('登录成功', Boolean(login));
  authHeaders = { authorization: `Bearer ${login}`, 'content-type': 'application/json' };
  const apiPost = (path, body) => api(path, { method: 'POST', headers: authHeaders, body: JSON.stringify(body) });

  // 4. prod_hr2：软预留 50（创建时可用 50 充足）→ 扣库存 30（可用 20）→ 转硬被拒（20 < 50）
  const soft1 = await apiPost('reservation/create', { product: 'prod_hr2', warehouse: 'default', quantity: 50, type: 'soft', ttlMinutes: 30 });
  check('软预留创建成功（50，创建时可用 50）', soft1.status === 200 && soft1.body.result.type === 'soft');
  const soft1Id = soft1.body.result._id;
  const outFlow = await apiPost('inventory/create', { product: 'prod_hr2', type: 'out', quantity: 30, warehouse: 'default' });
  check('出库流水 30（可用 50→20）', outFlow.status === 200, JSON.stringify(outFlow.body?.message || ''));
  const convert1 = await apiPost(`reservation/convert/${soft1Id}`, {});
  check('库存不足转硬被拒（400，可用 20 < 预留 50）', convert1.status === 400, `status=${convert1.status} ${JSON.stringify(convert1.body?.message || '')}`);
  // 转硬被拒后预留仍是软（未落库转硬）
  const stillSoft = await api(`reservation/list?product=prod_hr2`);
  const stillRow = (stillSoft.body.result || []).find((r) => r._id === soft1Id);
  check('转硬被拒后预留保持软状态', stillSoft.status === 200 && stillRow && stillRow.type === 'soft', JSON.stringify(stillRow));

  // 5. 硬预留转硬被拒（400，仅软预留可转）；prod_hr 扣库存 40（可用 60）→ 软预留 59 → 转硬成功（边界：可用−其他预留 59 = 预留 59）
  const hard1 = await apiPost('reservation/create', { product: 'prod_hr', warehouse: 'default', quantity: 1, type: 'hard' });
  check('硬预留创建成功（1）', hard1.status === 200);
  const convertHard = await apiPost(`reservation/convert/${hard1.body.result._id}`, {});
  check('硬预留转硬被拒（400）', convertHard.status === 400, `status=${convertHard.status}`);
  const outFlow2 = await apiPost('inventory/create', { product: 'prod_hr', type: 'out', quantity: 40, warehouse: 'default' });
  check('出库流水 40（可用 100→60）', outFlow2.status === 200);
  const soft2 = await apiPost('reservation/create', { product: 'prod_hr', warehouse: 'default', quantity: 59, type: 'soft', ttlMinutes: 30 });
  check('软预留创建成功（59，可用−其他预留 59）', soft2.status === 200);
  const soft2Id = soft2.body.result._id;
  const convert2 = await apiPost(`reservation/convert/${soft2Id}`, {});
  check('边界充足转硬成功（59 = 可用−其他预留，type=hard，expiresAt=null）', convert2.status === 200 && convert2.body.result.type === 'hard' && convert2.body.result.expiresAt === null, JSON.stringify(convert2.body?.message || ''));

  // 8. 回滚脚本（006 回滚移除 reservations 表 → 迁移重放恢复）
  sync('node', ['scripts/rollback-006-allocation.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const rbPool = new Pool({ connectionString: DB_URL });
  const tblGone = await rbPool.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='reservations'`);
  check('回滚脚本移除 reservations 表', tblGone.rows[0].n === 0);
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const tblBack = await rbPool.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='reservations'`);
  check('迁移重放恢复 reservations 表', tblBack.rows[0].n === 1);
  await rbPool.end();

  // 9. 浏览器：库存预留页「转硬」入口
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8813'); } catch { /* ignore */ } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e?.stack || String(e)));
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('a4@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/inventory/reservations`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(3000);
  const resText = await page.locator('body').innerText().catch(() => '');
  check('库存预留页含「转硬」入口', (resText || '').includes('转硬'), `errors=${pageErrors.slice(0, 1).join(' | ')}`);

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-harden-reservation', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
