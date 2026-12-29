// B-041：CAP-GAP-017 purchase.create_order 采购申请/订单拆分与下达验证（隔离 PG 55463 + 后端 :8820 + 前端 :4048）
// 覆盖：迁移 021 orderedBy/orderedAt 列、采购申请模式建单（status=requisition）、审核通过、
//       下达动作（approved→ordered，留痕下达人）、下达前未审核被拒、重复下达幂等、收货（ordered 后）、
//       普通采购单流程兼容、回滚脚本、前端建单页申请选项与列表页下达按钮。
// 用法（单次命令内跑完）：node scripts/verify-purchase-order.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55463;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-purchase-order-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8820';
const WEB = 'http://127.0.0.1:4048';
const JWT_SECRET = 'b041-purchase-order-secret-0123456789';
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
  check('迁移 000-021 全部应用（含 021_purchase_order）', applied.includes('021_purchase_order'), `versions=${applied.slice(-2)}`);
  const colCheck = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'purchases' AND column_name IN ('orderedBy','orderedAt')`);
  check('purchases 含 orderedBy/orderedAt 列', (colCheck.rows || []).length === 2, JSON.stringify(colCheck.rows));
  const salt = 'salt-po-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_po','采购订单管理员','c0@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_po','admin_po',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "suppliers" ("_id","tenant_id","name","code") VALUES
    ('sup_po','tenant-a-001','订单拆分供应商','SUP-PO-001')`);
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES
    ('prod_po','tenant-a-001','订单拆分商品','PO-001',0,10)`);
  await pool.end();

  // 2. 启动后端（:8820）与前端（:4048）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8820', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4048' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4048', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4048' },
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
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'c0@iso.test', password: 'PassA!2026' }) });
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
  const apiPatch = (path, body) => api(path, { method: 'PATCH', headers: authHeaders, body: JSON.stringify(body || {}) });

  // 4. 采购申请模式建单：status=requisition、auditStatus=pending
  const req = await api('purchase/create', { method: 'POST', headers: authHeaders, body: JSON.stringify({
    supplier: 'sup_po', items: [{ product: 'prod_po', quantity: 10, costPrice: 10 }], asRequisition: true,
  }) });
  check('采购申请创建成功（status=requisition）', req.status === 200 && req.body.result.status === 'requisition', JSON.stringify(req.body?.message || ''));
  const reqId = req.body.result._id;

  // 5. 未审核先下达 → 400
  const placeEarly = await apiPatch(`purchase/place/${reqId}`);
  check('未审核下达被拒（400）', placeEarly.status === 400, `status=${placeEarly.status} ${JSON.stringify(placeEarly.body?.message || '')}`);

  // 6. 审核通过 → auditStatus=approved（status 仍为 requisition）
  const audit = await apiPatch(`purchase/audit/${reqId}`, { status: 'approved' });
  check('申请单审核通过（auditStatus=approved）', audit.status === 200 && audit.body.result.auditStatus === 'approved', JSON.stringify(audit.body?.message || ''));
  const dbPool1 = new Pool({ connectionString: DB_URL });
  const row1 = await dbPool1.query(`SELECT "status","auditStatus" FROM "purchases" WHERE "_id" = $1`, [reqId]);
  check('审核后 status 仍为 requisition（待下达）', row1.rows[0].status === 'requisition' && row1.rows[0].auditStatus === 'approved', JSON.stringify(row1.rows[0]));
  await dbPool1.end();

  // 7. 下达（approved → ordered，留痕下达人）
  const place = await apiPatch(`purchase/place/${reqId}`);
  check('下达成功（status=ordered）', place.status === 200 && place.body.result.status === 'ordered', JSON.stringify(place.body?.message || ''));
  const dbPool2 = new Pool({ connectionString: DB_URL });
  const row2 = await dbPool2.query(`SELECT "status","orderedBy","orderedAt" FROM "purchases" WHERE "_id" = $1`, [reqId]);
  check('下达留痕（orderedBy=admin_po，orderedAt 非空）', row2.rows[0].status === 'ordered' && row2.rows[0].orderedBy === 'admin_po' && Boolean(row2.rows[0].orderedAt), JSON.stringify(row2.rows[0]));
  await dbPool2.end();

  // 8. 重复下达幂等（200 已下达）
  const place2 = await apiPatch(`purchase/place/${reqId}`);
  check('重复下达幂等（200 已下达）', place2.status === 200, JSON.stringify(place2.body?.message || ''));

  // 9. 收货（ordered 后）：库存入库
  const receive = await apiPatch(`purchase/receive/${reqId}`);
  check('下达后收货成功（status=received）', receive.status === 200 && receive.body.result.status === 'received', JSON.stringify(receive.body?.message || ''));
  const dbPool3 = new Pool({ connectionString: DB_URL });
  const stockRow = await dbPool3.query(`SELECT "stock" FROM "products" WHERE "_id" = 'prod_po'`);
  check('收货后库存入库（10）', Number(stockRow.rows[0].stock) === 10, JSON.stringify(stockRow.rows[0]));
  await dbPool3.end();

  // 10. 普通采购单流程兼容：create → audit → place → receive
  const normal = await api('purchase/create', { method: 'POST', headers: authHeaders, body: JSON.stringify({
    supplier: 'sup_po', items: [{ product: 'prod_po', quantity: 5, costPrice: 10 }],
  }) });
  check('普通采购单创建（status=pending）', normal.status === 200 && normal.body.result.status === 'pending');
  const normalId = normal.body.result._id;
  await apiPatch(`purchase/audit/${normalId}`, { status: 'approved' });
  const placeN = await apiPatch(`purchase/place/${normalId}`);
  check('普通单下达成功（ordered）', placeN.status === 200 && placeN.body.result.status === 'ordered');
  const recvN = await apiPatch(`purchase/receive/${normalId}`);
  check('普通单下达后收货成功（received）', recvN.status === 200 && recvN.body.result.status === 'received');

  // 11. 回滚脚本：移除 orderedBy/orderedAt 列；迁移重放恢复
  sync('node', ['scripts/rollback-021-purchase-order.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const rbPool = new Pool({ connectionString: DB_URL });
  const rbCols = await rbPool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'purchases' AND column_name IN ('orderedBy','orderedAt')`);
  check('回滚脚本移除 orderedBy/orderedAt 列', (rbCols.rows || []).length === 0, JSON.stringify(rbCols.rows));
  await rbPool.end();
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const rpPool = new Pool({ connectionString: DB_URL });
  const rpCols = await rpPool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'purchases' AND column_name IN ('orderedBy','orderedAt')`);
  check('迁移重放恢复 orderedBy/orderedAt 列', (rpCols.rows || []).length === 2);
  await rpPool.end();

  // 12. 浏览器：建单页申请选项 + 列表页下达按钮（先建一条已审核申请单保证按钮渲染）
  const uiReq = await api('purchase/create', { method: 'POST', headers: authHeaders, body: JSON.stringify({
    supplier: 'sup_po', items: [{ product: 'prod_po', quantity: 3, costPrice: 10 }], asRequisition: true,
  }) });
  await apiPatch(`purchase/audit/${uiReq.body.result._id}`, { status: 'approved' });
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8820'); } catch { /* ignore */ } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e?.stack || String(e)));
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('c0@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/purchase/create`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(3000);
  const createText = await page.locator('body').innerText().catch(() => '');
  check('建单页含采购申请选项', (createText || '').includes('采购申请') && (createText || '').includes('申请 → 审批 → 下达订单'), `errors=${pageErrors.slice(0, 1).join(' | ')}`);
  await page.goto(`${WEB}/purchase/orders`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(3000);
  const ordersText = await page.locator('body').innerText().catch(() => '');
  check('列表页含下达订单按钮', (ordersText || '').includes('下达订单'), `errors=${pageErrors.slice(0, 1).join(' | ')}`);

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-purchase-order', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
