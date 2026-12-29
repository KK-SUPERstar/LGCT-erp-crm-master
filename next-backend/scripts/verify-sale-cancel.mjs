// B-046：CAP-GAP-022 sales.cancel_order 销售作废状态机验证（隔离 PG 55464 + 后端 :8821 + 前端 :4049）
// 覆盖：迁移 022 cancelledBy/cancelledAt/cancelReason 列、销售作废 API（校验未出库/未收款、
//       status→cancelled 留痕、释放预留 B-032、回补库存）、已出库/已收款作废被拒、幂等、回滚脚本、前端作废按钮。
// 用法（单次命令内跑完）：node scripts/verify-sale-cancel.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55464;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-sale-cancel-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8821';
const WEB = 'http://127.0.0.1:4049';
const JWT_SECRET = 'b046-sale-cancel-secret-0123456789';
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
  check('迁移 000-022 全部应用（含 022_sale_cancel）', applied.includes('022_sale_cancel'), `versions=${applied.slice(-2)}`);
  const colCheck = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'sales' AND column_name IN ('cancelledBy','cancelledAt','cancelReason')`);
  check('sales 含 cancelledBy/cancelledAt/cancelReason 列', (colCheck.rows || []).length === 3, JSON.stringify(colCheck.rows));
  const salt = 'salt-sc-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_sc','作废管理员','d0@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_sc','admin_sc',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES
    ('prod_sc','tenant-a-001','作废商品','SC-001',100,10)`);
  await pool.query(`INSERT INTO "clients" ("_id","tenant_id","name","phone") VALUES
    ('client_sc','tenant-a-001','作废客户','13900000006')`);
  await pool.query(`INSERT INTO "inventories" ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","date") VALUES
    ('inv_sc_100',false,'tenant-a-001','admin_sc','prod_sc','in',100,'default',now())`);
  await pool.end();

  // 2. 启动后端（:8821）与前端（:4049）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8821', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4049' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4049', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4049' },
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
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'd0@iso.test', password: 'PassA!2026' }) });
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
  const apiPatch = (path, body) => api(path, { method: 'PATCH', headers: authHeaders, body: JSON.stringify(body || {}) });

  // 4. 普通销售单（扣库存 30 → 70）→ 作废（回补库存 70→100，留痕）
  const saleA = await apiPost('sale/create', { client: 'client_sc', items: [{ product: 'prod_sc', quantity: 30, price: 20 }] });
  check('普通销售单创建成功（扣库存 30）', saleA.status === 200, JSON.stringify(saleA.body?.message || ''));
  const saleAId = saleA.body.result._id;
  const dbPool1 = new Pool({ connectionString: DB_URL });
  const stockAfterCreate = await dbPool1.query(`SELECT "stock" FROM "products" WHERE "_id" = 'prod_sc'`);
  check('建单后库存 70', Number(stockAfterCreate.rows[0].stock) === 70, JSON.stringify(stockAfterCreate.rows[0]));
  await dbPool1.end();
  const cancelA = await apiPatch(`sale/cancel/${saleAId}`, { reason: '客户取消订单' });
  check('作废成功（status=cancelled）', cancelA.status === 200 && cancelA.body.result.status === 'cancelled', JSON.stringify(cancelA.body?.message || ''));
  const dbPool2 = new Pool({ connectionString: DB_URL });
  const rowA = await dbPool2.query(`SELECT "status","cancelledBy","cancelReason" FROM "sales" WHERE "_id" = $1`, [saleAId]);
  check('作废留痕（cancelledBy/cancelReason）', rowA.rows[0].status === 'cancelled' && rowA.rows[0].cancelledBy === 'admin_sc' && rowA.rows[0].cancelReason === '客户取消订单', JSON.stringify(rowA.rows[0]));
  const stockAfterCancel = await dbPool2.query(`SELECT "stock" FROM "products" WHERE "_id" = 'prod_sc'`);
  check('作废回补库存（70→100）', Number(stockAfterCancel.rows[0].stock) === 100, JSON.stringify(stockAfterCancel.rows[0]));
  await dbPool2.end();

  // 5. 预留模式销售单（硬预留 20，库存不变）→ 作废（释放预留 + 审计）
  const saleB = await apiPost('sale/create', { client: 'client_sc', items: [{ product: 'prod_sc', quantity: 20, price: 20 }], reserveStock: true });
  check('预留模式销售单创建成功（硬预留 20）', saleB.status === 200, JSON.stringify(saleB.body?.message || ''));
  const saleBId = saleB.body.result._id;
  const dbPool3 = new Pool({ connectionString: DB_URL });
  const resvBefore = await dbPool3.query(`SELECT COUNT(*)::int AS n FROM "reservations" WHERE "removed" = false AND "sourceType" = 'sale' AND "sourceId" = $1`, [saleBId]);
  check('建单后活跃预留 1 条', resvBefore.rows[0].n === 1, JSON.stringify(resvBefore.rows[0]));
  await dbPool3.end();
  const cancelB = await apiPatch(`sale/cancel/${saleBId}`, { reason: '预留释放测试' });
  check('预留模式作废成功（释放预留）', cancelB.status === 200, JSON.stringify(cancelB.body?.message || ''));
  const dbPool4 = new Pool({ connectionString: DB_URL });
  const resvAfter = await dbPool4.query(`SELECT COUNT(*)::int AS n FROM "reservations" WHERE "removed" = false AND "sourceType" = 'sale' AND "sourceId" = $1`, [saleBId]);
  check('作废后活跃预留 0（释放）', resvAfter.rows[0].n === 0, JSON.stringify(resvAfter.rows[0]));
  const auditRow = await dbPool4.query(`SELECT "type","reason" FROM "reservationaudits" WHERE "reservation" IN (SELECT "_id" FROM "reservations" WHERE "sourceType" = 'sale' AND "sourceId" = $1) AND "removed" = false`, [saleBId]);
  check('作废释放预留写审计（cancelled，理由含作废）', auditRow.rows.length >= 1 && auditRow.rows.some((r) => r.type === 'cancelled' && String(r.reason || '').includes('销售单作废')), JSON.stringify(auditRow.rows));
  await dbPool4.end();

  // 6. 已出库销售单作废被拒（400）
  const saleD = await apiPost('sale/create', { client: 'client_sc', items: [{ product: 'prod_sc', quantity: 10, price: 20 }] });
  check('出库测试销售单创建成功', saleD.status === 200);
  const saleDId = saleD.body.result._id;
  await apiPatch(`sale/delivery/${saleDId}`);
  const cancelDelivered = await apiPatch(`sale/cancel/${saleDId}`, { reason: 'x' });
  check('已出库作废被拒（400）', cancelDelivered.status === 400, `status=${cancelDelivered.status} ${JSON.stringify(cancelDelivered.body?.message || '')}`);

  // 7. 已收款销售单作废被拒（400）：即时确认应收后收款
  const saleC = await apiPost('sale/create', { client: 'client_sc', items: [{ product: 'prod_sc', quantity: 10, price: 20 }], autoReceivableConfirm: true });
  check('收款测试销售单创建成功', saleC.status === 200);
  const saleCId = saleC.body.result._id;
  const payRes = await apiPost('payment/create', { sale: saleCId, client: 'client_sc', amount: 10, date: new Date().toISOString(), description: '测试收款' });
  check('收款成功（paidAmount=10）', payRes.status === 200, JSON.stringify(payRes.body?.message || ''));
  const cancelPaid = await apiPatch(`sale/cancel/${saleCId}`, { reason: 'x' });
  check('已收款作废被拒（400）', cancelPaid.status === 400, `status=${cancelPaid.status} ${JSON.stringify(cancelPaid.body?.message || '')}`);

  // 8. 重复作废幂等（200 已作废）
  const cancelA2 = await apiPatch(`sale/cancel/${saleAId}`, {});
  check('重复作废幂等（200 已作废）', cancelA2.status === 200, JSON.stringify(cancelA2.body?.message || ''));

  // 9. 回滚脚本：移除三列；迁移重放恢复
  sync('node', ['scripts/rollback-022-sale-cancel.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const rbPool = new Pool({ connectionString: DB_URL });
  const rbCols = await rbPool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'sales' AND column_name IN ('cancelledBy','cancelledAt','cancelReason')`);
  check('回滚脚本移除 cancelledBy/cancelledAt/cancelReason 列', (rbCols.rows || []).length === 0, JSON.stringify(rbCols.rows));
  await rbPool.end();
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const rpPool = new Pool({ connectionString: DB_URL });
  const rpCols = await rpPool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'sales' AND column_name IN ('cancelledBy','cancelledAt','cancelReason')`);
  check('迁移重放恢复 cancelledBy/cancelledAt/cancelReason 列', (rpCols.rows || []).length === 3);
  await rpPool.end();

  // 10. 浏览器：销售单页含作废按钮
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8821'); } catch { /* ignore */ } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e?.stack || String(e)));
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('d0@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/sale`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(3000);
  const pageText = await page.locator('body').innerText().catch(() => '');
  check('销售单页含作废按钮', (pageText || '').includes('作废'), `errors=${pageErrors.slice(0, 1).join(' | ')}`);

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-sale-cancel', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
