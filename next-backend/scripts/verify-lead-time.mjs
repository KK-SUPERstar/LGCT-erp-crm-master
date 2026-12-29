// B-040：CAP-GAP-016 purchase.check_lead_time 采购提前期守卫验证（隔离 PG 55450 + 后端 :8807 + 前端 :4034）
// 覆盖：迁移 012 purchases.expectedDate/leadDays + purchaseleadaudits 审计表、
//       建单带提前期、提前收货被拒（400）并写审计、到期/无期望日收货放行、回滚脚本、前端建单页提前期字段。
// 用法（单次命令内跑完）：node scripts/verify-lead-time.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55450;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-lead-time-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8807';
const WEB = 'http://127.0.0.1:4034';
const JWT_SECRET = 'b040-lead-time-secret-0123456789ab';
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
  try { spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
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
  check('迁移 000-012 全部应用（含 012_purchase_lead_time）', applied.includes('012_purchase_lead_time'), `versions=${applied.slice(-2)}`);
  const colCheck = await pool.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_name='purchases' AND column_name IN ('expectedDate','leadDays')`);
  check('purchases 含 expectedDate + leadDays 列', colCheck.rows[0].n === 2);
  const auditTable = await pool.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='purchaseleadaudits' AND table_schema='public'`);
  check('purchaseleadaudits 审计表存在', auditTable.rows[0].n === 1);
  const salt = 'salt-lt-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_lt','提前期管理员','l@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_lt','admin_lt',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.end();

  // 2. 启动后端（:8807）与前端（:4034）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8807', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4034' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4034', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4034' },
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
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'l@iso.test', password: 'PassA!2026' }) });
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

  // 4. 供应商 + 商品
  const supplier = await apiPost('supplier/create', { name: '提前期供应商', phone: '13800000001' });
  check('供应商创建成功', supplier.status === 200 && Boolean(supplier.body?.result?._id), `status=${supplier.status}`);
  const supplierId = supplier.body.result._id;
  const product = await apiPost('product/create', { name: '提前期商品', barcode: 'LT-001', costPrice: 10, unitPrice: 20 });
  check('商品创建成功', product.status === 200);
  const pid = product.body.result._id;

  const mkPo = async (number, extra) => {
    const po = await apiPost('purchase/create', { supplier: supplierId, items: [{ product: pid, quantity: 5, costPrice: 10 }], ...extra });
    const poId = po.body.result._id;
    await api(`purchase/audit/${poId}`, { method: 'PATCH', headers: authHeaders, body: JSON.stringify({ status: 'approved' }) });
    return poId;
  };

  // 5. 提前期守卫：期望到货日 = 明天（下单日 + 3 天提前期）→ 收货被拒 400 + 写审计
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const poEarly = await mkPo('LT-EARLY', { expectedDate: tomorrow, leadDays: 3 });
  const receiveEarly = await apiPost(`purchase/receive/${poEarly}`, {});
  check('提前收货被拒（400）', receiveEarly.status === 400, `status=${receiveEarly.status} ${JSON.stringify(receiveEarly.body?.message || '')}`);
  check('拒绝信息含期望到货日与提前期', String(receiveEarly.body?.message || '').includes('提前收货被拒绝') && String(receiveEarly.body?.message || '').includes('3 天'), JSON.stringify(receiveEarly.body?.message));
  const auditPool = new Pool({ connectionString: DB_URL });
  const auditRow = await auditPool.query(`SELECT COUNT(*)::int AS n FROM "purchaseleadaudits" WHERE "purchase" = $1 AND "tenant_id" = $2`, [poEarly, 'tenant-a-001']);
  check('提前收货拒绝写审计（1 条）', auditRow.rows[0].n === 1, JSON.stringify(auditRow.rows[0]));
  const auditDetail = await auditPool.query(`SELECT "expectedDate","leadDays","reason" FROM "purchaseleadaudits" WHERE "purchase" = $1`, [poEarly]);
  check('审计记录期望日/提前期/原因', auditDetail.rows[0] && Number(auditDetail.rows[0].leadDays) === 3 && String(auditDetail.rows[0].reason || '').includes('提前收货'), JSON.stringify(auditDetail.rows[0]));
  await auditPool.end();

  // 6. 到期放行：期望到货日在过去（2020-01-01 + 5 天）→ 收货成功
  const poPast = await mkPo('LT-PAST', { expectedDate: '2020-01-01', leadDays: 5 });
  const receivePast = await apiPost(`purchase/receive/${poPast}`, {});
  check('到期收货放行（status=received）', receivePast.status === 200 && receivePast.body.result?.status === 'received', JSON.stringify(receivePast.body?.message || ''));

  // 7. 无期望日到货日：旧行为收货成功
  const poNone = await mkPo('LT-NONE', {});
  const receiveNone = await apiPost(`purchase/receive/${poNone}`, {});
  check('无期望日收货成功（旧行为兼容）', receiveNone.status === 200 && receiveNone.body.result?.status === 'received', JSON.stringify(receiveNone.body?.message || ''));

  // 8. 回滚脚本 + 迁移重放
  sync('node', ['scripts/rollback-012-purchase-lead-time.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const p2 = new Pool({ connectionString: DB_URL });
  const colGone = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_name='purchases' AND column_name IN ('expectedDate','leadDays')`);
  check('回滚脚本移除 expectedDate/leadDays 列', colGone.rows[0].n === 0);
  const tblGone = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='purchaseleadaudits' AND table_schema='public'`);
  check('回滚脚本移除 purchaseleadaudits 表', tblGone.rows[0].n === 0);
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const colBack = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_name='purchases' AND column_name IN ('expectedDate','leadDays')`);
  check('迁移重放恢复 expectedDate/leadDays 列', colBack.rows[0].n === 2);
  await p2.end();

  // 9. 浏览器：采购建单页提前期字段
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8807'); } catch { /* ignore */ } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e?.stack || String(e)));
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('l@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/purchase/create`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(4000);
  const pageText = await page.locator('body').innerText().catch(() => '');
  check('采购建单页含提前期字段（期望到货日/提前期）', pageText.includes('提前期') && pageText.includes('期望到货日') && pageText.includes('提前期（天）'), `${(pageText || '').slice(0, 120)} errors=${pageErrors.slice(0, 1).join(' | ')}`);

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-lead-time', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
