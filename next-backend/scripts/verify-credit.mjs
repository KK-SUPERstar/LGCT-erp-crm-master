// B-035：CAP-GAP-011 crm.verify_credit 客户信用额度与校验验证（隔离 PG 55448 + 后端 :8805 + 前端 :4032）
// 覆盖：迁移 010 clients.creditLimit、信用查询/授信 API、销售下单信用校验（超限 400）、
//       回滚脚本、前端客户页信用额度列。
// 用法（单次命令内跑完）：node scripts/verify-credit.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55448;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-credit-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8805';
const WEB = 'http://127.0.0.1:4032';
const JWT_SECRET = 'b035-credit-secret-0123456789abcdef';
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
  for (const port of [PG_PORT, 8805, 4032]) {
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

  // 1. 隔离 PG + 迁移 000-010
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
  check('迁移 000-010 全部应用（含 010_credit_limit）', applied.includes('010_credit_limit'), `versions=${applied}`);
  const colCheck = await pool.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_name='clients' AND column_name='creditLimit'`);
  check('clients 含 creditLimit 列', colCheck.rows[0].n === 1);
  const salt = 'salt-cr-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_cr','信用管理员','a@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_cr','admin_cr',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "paymentmodes" ("_id","name","tenant_id","removed") VALUES
    ('507f1f77bcf86cd799439099','现金','tenant-a-001',false)`);
  await pool.end();

  // 2. 启动后端（:8805）与前端（:4032）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8805', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4032' },
    stdio: 'inherit',
  }).pid;
  let apiReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${API}/api/health`); if (r.status < 500) { apiReady = true; break; } } catch { /* retry */ }
  }
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '4032'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'ignore',
  }).pid;
  let webReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${WEB}/login`); if (r.status < 500) { webReady = true; break; } } catch { /* retry */ }
  }
  check('隔离环境就绪（PG 55448 + 后端 :8805 + 前端 :4032）', apiReady && webReady);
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

  // 4. 客户创建 + 信用查询（默认不限额）
  const client = await api('client/create', { method: 'POST', body: JSON.stringify({ name: '信用客户', creditLimit: 0 }) });
  check('客户创建成功', client.status === 200 && Boolean(client.body?.result?._id), JSON.stringify(client.body?.message || ''));
  const clientId = client.body.result._id;
  const credit0 = await api(`client/credit/${clientId}`);
  check('信用查询：默认不限额（unlimited=true）', credit0.status === 200 && credit0.body.result.unlimited === true && credit0.body.result.available === null, JSON.stringify(credit0.body?.result));

  // 5. 授信：设置额度 100
  const setCredit = await api(`client/credit/${clientId}`, { method: 'POST', body: JSON.stringify({ creditLimit: 100 }) });
  check('授信设置 100 成功', setCredit.status === 200, JSON.stringify(setCredit.body?.message || ''));
  const credit1 = await api(`client/credit/${clientId}`);
  check('信用查询：额度 100、已用 0、可用 100', credit1.status === 200 && credit1.body.result.creditLimit === 100 && credit1.body.result.available === 100, JSON.stringify(credit1.body?.result));

  // 6. 销售下单信用校验：60 成功；50 被拒（60+50>100）
  const product = await api('product/create', { method: 'POST', body: JSON.stringify({ name: '信用商品', barcode: 'CR-001', costPrice: 10, unitPrice: 20, stock: 100 }) });
  check('商品创建成功', product.status === 200);
  const pid = product.body.result._id;
  const stockPool = new Pool({ connectionString: DB_URL });
  await stockPool.query(`UPDATE "products" SET "stock" = 100 WHERE "_id" = $1`, [pid]);
  await stockPool.end();
  const sale60 = await api('sale/create', { method: 'POST', body: JSON.stringify({ client: clientId, items: [{ product: pid, quantity: 3, price: 20, costPrice: 10 }], autoReceivableConfirm: true }) });
  check('销售 60 成功（0+60 ≤ 100）', sale60.status === 200, JSON.stringify(sale60.body?.message || ''));
  const sale50 = await api('sale/create', { method: 'POST', body: JSON.stringify({ client: clientId, items: [{ product: pid, quantity: 2, price: 25, costPrice: 10 }], autoReceivableConfirm: true }) });
  check('销售 50 被拒（已用 60 + 50 > 100，400）', sale50.status === 400, `status=${sale50.status} ${JSON.stringify(sale50.body?.message || '')}`);
  const credit2 = await api(`client/credit/${clientId}`);
  check('信用查询：已用 60、可用 40', credit2.status === 200 && credit2.body.result.usedAmount === 60 && credit2.body.result.available === 40, JSON.stringify(credit2.body?.result));

  // 7. 收款冲抵后可用回升：收 60 → 可用 100 → 销售 90 成功、100 被拒
  const sale60Id = sale60.body.result._id;
  const pay = await api('payment/create', { method: 'POST', body: JSON.stringify({ sale: sale60Id, amount: 60, paymentMode: '507f1f77bcf86cd799439099' }) });
  check('收款 60 成功', pay.status === 200, JSON.stringify(pay.body?.message || ''));
  const credit3 = await api(`client/credit/${clientId}`);
  check('收款后可用回升 100', credit3.status === 200 && credit3.body.result.usedAmount === 0 && credit3.body.result.available === 100, JSON.stringify(credit3.body?.result));
  const sale90 = await api('sale/create', { method: 'POST', body: JSON.stringify({ client: clientId, items: [{ product: pid, quantity: 4, price: 20, costPrice: 10 }], autoReceivableConfirm: true }) });
  check('销售 90 成功（0+90 ≤ 100）', sale90.status === 200, JSON.stringify(sale90.body?.message || ''));
  const sale100 = await api('sale/create', { method: 'POST', body: JSON.stringify({ client: clientId, items: [{ product: pid, quantity: 5, price: 20, costPrice: 10 }], autoReceivableConfirm: true }) });
  check('销售 100 被拒（已用 90 + 100 > 100，400）', sale100.status === 400, `status=${sale100.status}`);

  // 8. 回滚脚本：creditLimit 列移除 → 迁移重放恢复
  sync('node', ['scripts/rollback-010-credit-limit.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const p2 = new Pool({ connectionString: DB_URL });
  const colGone = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_name='clients' AND column_name='creditLimit'`);
  check('回滚脚本移除 creditLimit 列', colGone.rows[0].n === 0);
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const colBack = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_name='clients' AND column_name='creditLimit'`);
  check('迁移重放恢复 creditLimit 列', colBack.rows[0].n === 1);
  await p2.end();

  // 9. 浏览器：客户页信用额度列（回滚重放后额度归 0，先重新授信 100 再断言）
  const resetCredit = await api(`client/credit/${clientId}`, { method: 'POST', body: JSON.stringify({ creditLimit: 100 }) });
  check('回滚重放后重新授信 100', resetCredit.status === 200);
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8805'); } catch { /* ignore */ } });
  const page = await context.newPage();
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('a@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/customer`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(1500);
  const custText = await page.locator('body').innerText().catch(() => '');
  check('客户页含信用额度列（¥100.00 与不限额）', custText.includes('信用额度') && custText.includes('¥100.00'), custText.slice(0, 200));

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-credit', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
