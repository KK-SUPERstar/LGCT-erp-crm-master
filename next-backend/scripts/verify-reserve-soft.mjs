// B-034：CAP-GAP-010 allocation.reserve_soft 软预留确认转硬验证（隔离 PG 55447 + 后端 :8804 + 前端 :4031）
// 覆盖：软预留 TTL（B-025 迁移 006）、确认转硬 API（软→硬去 TTL）、转硬后占用口径、
//       仅软预留可转硬（硬/已过期被拒）、回滚脚本、前端「转硬」动作。
// 用法（单次命令内跑完）：node scripts/verify-reserve-soft.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55447;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-reserve-soft-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8804';
const WEB = 'http://127.0.0.1:4031';
const JWT_SECRET = 'b034-reserve-soft-secret-0123456789';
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
  for (const port of [PG_PORT, 8804, 4031]) {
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

  // 1. 隔离 PG + 迁移 000-009（软预留表 reservations，迁移 006 落地）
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
  check('迁移 006_allocation_reservations 落地（软预留表 reservations）', applied.includes('006_allocation_reservations'), `versions=${applied}`);
  const salt = 'salt-rs-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_rs','软预留管理员','a@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_rs','admin_rs',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "warehouses" ("_id","tenant_id","name","code","isDefault") VALUES
    ('wh_default_tenant-a-001','tenant-a-001','默认仓库',null,true)`);
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES
    ('prod_rs','tenant-a-001','软预留商品','RS-001',100,10)`);
  await pool.query(`INSERT INTO "inventories" ("_id","tenant_id","createdBy","product","type","quantity","warehouse","date") VALUES
    ('inv_rs_150','tenant-a-001','admin_rs','prod_rs','in',150,'default',now())`);
  await pool.end();

  // 2. 启动后端（:8804）与前端（:4031）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8804', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4031' },
    stdio: 'inherit',
  }).pid;
  let apiReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${API}/api/health`); if (r.status < 500) { apiReady = true; break; } } catch { /* retry */ }
  }
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '4031'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'ignore',
  }).pid;
  let webReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${WEB}/login`); if (r.status < 500) { webReady = true; break; } } catch { /* retry */ }
  }
  check('隔离环境就绪（PG 55447 + 后端 :8804 + 前端 :4031）', apiReady && webReady);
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

  // 4. 软预留创建（TTL 30 分钟）
  const soft = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_rs', warehouse: 'default', quantity: 30, type: 'soft', ttlMinutes: 30 }) });
  check('软预留创建成功（30，TTL 30 分钟）', soft.status === 200 && soft.body.result.type === 'soft' && Boolean(soft.body.result.expiresAt), JSON.stringify(soft.body?.result));
  const softId = soft.body.result._id;

  // 5. 确认转硬：type=hard、expiresAt=null；转硬后占用口径不变
  const convert = await api(`reservation/convert/${softId}`, { method: 'POST', body: JSON.stringify({}) });
  check('软预留确认转硬成功（type=hard，expiresAt=null）', convert.status === 200 && convert.body.result.type === 'hard' && convert.body.result.expiresAt === null, JSON.stringify(convert.body?.result));
  const r69 = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_rs', warehouse: 'default', quantity: 69, type: 'hard' }) });
  check('转硬后占用口径（可预留 69 成功）', r69.status === 200, JSON.stringify(r69.body?.message || ''));
  const r70 = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_rs', warehouse: 'default', quantity: 70, type: 'hard' }) });
  check('转硬后超可预留量被拒（400）', r70.status === 400, `status=${r70.status}`);

  // 6. 已过期软预留不可转硬（TTL 1 分钟，等待 70 秒）
  const shortSoft = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_rs', warehouse: 'default', quantity: 5, type: 'soft', ttlMinutes: 1 }) });
  check('短 TTL 软预留创建（5，1 分钟）', shortSoft.status === 200);
  const shortId = shortSoft.body.result._id;
  console.log('[wait] 等待 70 秒验证过期软预留不可转硬…');
  await sleep(70_000);
  const convertExpired = await api(`reservation/convert/${shortId}`, { method: 'POST', body: JSON.stringify({}) });
  check('已过期软预留转硬被拒（404，列表读取先释放）', convertExpired.status === 404, `status=${convertExpired.status}`);

  // 7. 仅软预留可转硬：硬预留转硬被拒
  const hardFirst = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_rs', warehouse: 'default', quantity: 1, type: 'hard' }) });
  check('硬预留创建（占 1）', hardFirst.status === 200);
  const hardId = hardFirst.body.result._id;
  const convertHard = await api(`reservation/convert/${hardId}`, { method: 'POST', body: JSON.stringify({}) });
  check('硬预留转硬被拒（400，仅软预留可转）', convertHard.status === 400, `status=${convertHard.status}`);

  // 8. 回滚脚本（006 回滚移除 reservations 表 → 迁移重放恢复）
  sync('node', ['scripts/rollback-006-allocation.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const p2 = new Pool({ connectionString: DB_URL });
  const tblGone = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='reservations'`);
  check('回滚脚本移除 reservations 表', tblGone.rows[0].n === 0);
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const tblBack = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='reservations'`);
  check('迁移重放恢复 reservations 表', tblBack.rows[0].n === 1);
  await p2.end();

  // 9. 浏览器：库存预留页「转硬」动作（先建一条软预留保证按钮渲染）
  const softForUi = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_rs', warehouse: 'default', quantity: 2, type: 'soft', ttlMinutes: 30 }) });
  check('浏览器段软预留创建（2）', softForUi.status === 200);
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8804'); } catch { /* ignore */ } });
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
  check('库存预留页含「转硬」动作入口', resText.includes('转硬'), resText.slice(0, 150));

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-reserve-soft', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
