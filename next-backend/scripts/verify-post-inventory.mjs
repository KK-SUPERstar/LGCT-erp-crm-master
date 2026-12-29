// B-049：CAP-GAP-025 sales.post_inventory 扣库时点移到出库确认验证（隔离 PG 55466 + 后端 :8823 + 前端 :4051）
// 覆盖：普通建单不扣库存（软预留承诺）、承诺占用可用量（ATP 口径）、出库确认时扣库+写库位流水、
//       FIFO 批次流水（批次号+批次成本）、预留模式建硬预留出库扣库、legacy 无预留单仅置状态、
//       未出库作废释放软预留、浏览器出库入口。
// 用法（单次命令内跑完）：node scripts/verify-post-inventory.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55466;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-post-inventory-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8823';
const WEB = 'http://127.0.0.1:4051';
const JWT_SECRET = 'b049-post-inventory-secret-0123456789';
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, opts = {}) {
  const res = await fetch(`${API}/api/${path}`, opts);
  let body = null;
  try { body = await res.json(); } catch { /* ignore */ }
  return { status: res.status, body };
}

function killTree(pid) {
  if (!pid) return;
  try { spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
}

try {
  // 1. 隔离 PostgreSQL（55466）
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  sync(join(PG_BIN, 'initdb.exe'), ['-D', DATA_DIR, '-U', 'postgres', '--encoding=UTF8'], { env: { ...process.env, PGPASSWORD: '' } });
  sync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-o', `-p ${PG_PORT}`, '-l', join(DATA_DIR, 'pg.log'), 'start'], { env: { ...process.env } });
  const adminPool = new Pool({ connectionString: `postgresql://postgres@127.0.0.1:${PG_PORT}/postgres`, user: 'postgres' });
  for (let i = 0; i < 60; i++) { try { await adminPool.query('SELECT 1'); break; } catch { await sleep(500); } }
  await adminPool.query('CREATE DATABASE lgct_erp_iso');
  await adminPool.end();
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const pool = new Pool({ connectionString: DB_URL });
  const applied = (await pool.query(`SELECT "version" FROM "schema_migrations" ORDER BY "version"`)).rows.map((r) => r.version);
  check('迁移 000-022 全部应用（B-049 无新迁移）', applied.includes('022_sale_cancel') && applied.length >= 22, `versions=${applied.slice(-2)}`);
  const salt = 'salt-pi-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_pi','出库管理员','f0@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_pi','admin_pi',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES
    ('prod_pi','tenant-a-001','出库商品','PI-001',100,10),
    ('prod_pi2','tenant-a-001','批次商品','PI-002',50,10)`);
  await pool.query(`INSERT INTO "clients" ("_id","tenant_id","name","phone") VALUES
    ('client_pi','tenant-a-001','出库客户','13900000008')`);
  await pool.query(`INSERT INTO "inventories" ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","date") VALUES
    ('inv_pi_100',false,'tenant-a-001','admin_pi','prod_pi','in',100,'default',now()),
    ('inv_pi2_50',false,'tenant-a-001','admin_pi','prod_pi2','in',50,'default',now())`);
  // 批次跟踪（批次商品）：两批 FIFO 批次（B1 成本 10 余 20、B2 成本 12 余 20）
  await pool.query(`INSERT INTO "batchcosts" ("_id","removed","tenant_id","product","warehouse","batch","unitCost","remaining","date") VALUES
    ('bc_pi2_b1',false,'tenant-a-001','prod_pi2','default','B1',10,20,now() - interval '5 days'),
    ('bc_pi2_b2',false,'tenant-a-001','prod_pi2','default','B2',12,20,now() - interval '1 days')`);
  await pool.end();

  // 2. 启动后端（:8823，next start 加载已构建 .next）与前端（:4051）
  backendPid = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '8823', '-H', '127.0.0.1'], {
    cwd: BACKEND,
    env: { ...process.env, DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4051' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4051', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4051' },
    stdio: 'ignore', detached: true,
  }).pid;

  // 3. 等待就绪并登录
  for (let i = 0; i < 150; i++) { try { const r = await fetch(`${API}/api/login`, { method: 'POST' }); if (r.status < 500) break; } catch { /* ignore */ } await sleep(1000); }
  let webReady = false;
  for (let i = 0; i < 150; i++) {
    try { const r = await fetch(`${WEB}/login`); if (r.status < 500) { webReady = true; break; } } catch { /* ignore */ }
    await sleep(1000);
  }
  const login = await (async () => {
    for (let i = 0; i < 6; i++) {
      try {
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'f0@iso.test', password: 'PassA!2026' }) });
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
  const authHeaders = { authorization: `Bearer ${login}`, 'content-type': 'application/json' };
  const apiPost = (path, body) => api(path, { method: 'POST', headers: authHeaders, body: JSON.stringify(body) });
  const apiPatch = (path, body) => api(path, { method: 'PATCH', headers: authHeaders, body: JSON.stringify(body || {}) });

  // 4. 普通建单：库存不扣（软预留承诺）
  const saleA = await apiPost('sale/create', { client: 'client_pi', items: [{ product: 'prod_pi', quantity: 30, price: 20 }] });
  check('普通建单成功', saleA.status === 200, JSON.stringify(saleA.body?.message || ''));
  const saleAId = saleA.body.result._id;
  const dbPool = new Pool({ connectionString: DB_URL });
  const stockAfterCreate = await dbPool.query(`SELECT "stock" FROM "products" WHERE "_id" = 'prod_pi'`);
  check('建单不扣库存（仍 100）', Number(stockAfterCreate.rows[0].stock) === 100, JSON.stringify(stockAfterCreate.rows[0]));
  const resvA = await dbPool.query(`SELECT "type","expiresAt" FROM "reservations" WHERE "removed" = false AND "sourceType" = 'sale' AND "sourceId" = $1`, [saleAId]);
  check('建单生成软预留（soft + TTL）', resvA.rows.length === 1 && resvA.rows[0].type === 'soft' && resvA.rows[0].expiresAt !== null, JSON.stringify(resvA.rows));
  const outFlowsAtCreate = await dbPool.query(`SELECT COUNT(*)::int AS n FROM "inventories" WHERE "removed" = false AND "sourceType" = 'sale' AND "sourceId" = $1`, [saleAId]);
  check('建单不写出库流水', outFlowsAtCreate.rows[0].n === 0, JSON.stringify(outFlowsAtCreate.rows[0]));
  await dbPool.end();

  // 5. 承诺占用可用量：另一单 80 > 可用 70（100−30 软预留）被拒
  const saleB = await apiPost('sale/create', { client: 'client_pi', items: [{ product: 'prod_pi', quantity: 80, price: 20 }] });
  check('超可用建单被拒（软预留占用）', saleB.status === 400, `status=${saleB.status} ${JSON.stringify(saleB.body?.message || '')}`);
  const saleC = await apiPost('sale/create', { client: 'client_pi', items: [{ product: 'prod_pi', quantity: 70, price: 20 }] });
  check('恰好可用 70 可建单（ATP 口径）', saleC.status === 200, `status=${saleC.status}`);

  // 6. 出库确认：扣库 + 库位流水 + 消耗预留
  const delA = await apiPatch(`sale/delivery/${saleAId}`);
  check('出库确认成功', delA.status === 200 && delA.body.result.deliveryStatus === 'confirmed', JSON.stringify(delA.body?.message || ''));
  const dbPool2 = new Pool({ connectionString: DB_URL });
  const stockAfterDelivery = await dbPool2.query(`SELECT "stock" FROM "products" WHERE "_id" = 'prod_pi'`);
  check('出库确认扣库存（100→70）', Number(stockAfterDelivery.rows[0].stock) === 70, JSON.stringify(stockAfterDelivery.rows[0]));
  const resvAfter = await dbPool2.query(`SELECT COUNT(*)::int AS n FROM "reservations" WHERE "removed" = false AND "sourceType" = 'sale' AND "sourceId" = $1`, [saleAId]);
  check('出库消耗预留（0）', resvAfter.rows[0].n === 0, JSON.stringify(resvAfter.rows[0]));
  const flowsA = await dbPool2.query(`SELECT "warehouse","batch","unitCost","quantity" FROM "inventories" WHERE "removed" = false AND "sourceType" = 'sale' AND "sourceId" = $1`, [saleAId]);
  check('出库写库位流水（warehouse=default）', flowsA.rows.length >= 1 && flowsA.rows.every((f) => f.warehouse === 'default'), JSON.stringify(flowsA.rows));
  await dbPool2.end();

  // 7. FIFO 批次流水：批次 B1（成本10）先出（批次商品 prod_pi2，批次表 B1/B2）
  const saleD = await apiPost('sale/create', { client: 'client_pi', items: [{ product: 'prod_pi2', quantity: 25, price: 20 }] });
  const delD = await apiPatch(`sale/delivery/${saleD.body.result._id}`);
  check('批次单出库成功', delD.status === 200, JSON.stringify(delD.body?.message || ''));
  const dbPool3 = new Pool({ connectionString: DB_URL });
  const batchFlows = await dbPool3.query(`SELECT "batch","unitCost","quantity" FROM "inventories" WHERE "removed" = false AND "sourceType" = 'sale' AND "sourceId" = $1 ORDER BY "created"`, [saleD.body.result._id]);
  check('批次流水按 FIFO（B1 20@10 + B2 5@12 拆分）', batchFlows.rows.length === 2
    && batchFlows.rows[0].batch === 'B1' && Number(batchFlows.rows[0].unitCost) === 10 && Number(batchFlows.rows[0].quantity) === 20
    && batchFlows.rows[1].batch === 'B2' && Number(batchFlows.rows[1].unitCost) === 12 && Number(batchFlows.rows[1].quantity) === 5, JSON.stringify(batchFlows.rows));
  const bcAfter = await dbPool3.query(`SELECT "batch","remaining" FROM "batchcosts" WHERE "removed" = false AND "product" = 'prod_pi2' ORDER BY "date" ASC`);
  check('批次成本表 FIFO 扣减（B1 余 0、B2 余 15）', Number(bcAfter.rows[0].remaining) === 0 && Number(bcAfter.rows[1].remaining) === 15, JSON.stringify(bcAfter.rows));
  await dbPool3.end();

  // 8. 预留模式：建硬预留，出库确认扣库（批次商品 prod_pi2）
  const saleE = await apiPost('sale/create', { client: 'client_pi', items: [{ product: 'prod_pi2', quantity: 10, price: 20 }], reserveStock: true });
  check('预留模式建单成功（硬预留）', saleE.status === 200, JSON.stringify(saleE.body?.message || ''));
  const dbPool4 = new Pool({ connectionString: DB_URL });
  const resvE = await dbPool4.query(`SELECT "type" FROM "reservations" WHERE "removed" = false AND "sourceType" = 'sale' AND "sourceId" = $1`, [saleE.body.result._id]);
  check('预留模式建硬预留', resvE.rows.length === 1 && resvE.rows[0].type === 'hard', JSON.stringify(resvE.rows));
  await dbPool4.end();
  const delE = await apiPatch(`sale/delivery/${saleE.body.result._id}`);
  check('预留模式出库确认成功', delE.status === 200, JSON.stringify(delE.body?.message || ''));

  // 9. legacy 兼容：无预留的销售单（模拟旧数据）出库仅置状态，不重复扣库
  const dbPool5 = new Pool({ connectionString: DB_URL });
  await dbPool5.query(`INSERT INTO "sales" ("_id","removed","tenant_id","number","createdBy","client","date","items","totalAmount","totalCost","grossProfit","paidAmount","paymentStatus","payments","receivableStatus","settlementStatus","returnDeducted","status","deliveryStatus","priceAuditStatus","updated","created")
    VALUES ('sale_legacy',false,'tenant-a-001',9999,'admin_pi','client_pi',now(),'[]'::jsonb,0,0,0,0,'unpaid','[]'::jsonb,'pending','open',0,'confirmed','pending','pending',now(),now())`);
  await dbPool5.end();
  const delLegacy = await apiPatch(`sale/delivery/sale_legacy`);
  check('legacy 无预留单出库仅置状态（200）', delLegacy.status === 200 && delLegacy.body.result.deliveryStatus === 'confirmed', JSON.stringify(delLegacy.body?.message || ''));
  const dbPool6 = new Pool({ connectionString: DB_URL });
  const legacyFlows = await dbPool6.query(`SELECT COUNT(*)::int AS n FROM "inventories" WHERE "removed" = false AND "sourceId" = 'sale_legacy'`);
  check('legacy 单不写重复流水', legacyFlows.rows[0].n === 0, JSON.stringify(legacyFlows.rows[0]));
  await dbPool6.end();

  // 10. 未出库作废：释放软预留（批次商品 prod_pi2，可用 15）
  const saleF = await apiPost('sale/create', { client: 'client_pi', items: [{ product: 'prod_pi2', quantity: 5, price: 20 }] });
  const cancelF = await apiPatch(`sale/cancel/${saleF.body.result._id}`, { reason: '未出库作废测试' });
  check('未出库作废成功（释放软预留）', cancelF.status === 200 && cancelF.body.result.status === 'cancelled', JSON.stringify(cancelF.body?.message || ''));
  const dbPool7 = new Pool({ connectionString: DB_URL });
  const resvF = await dbPool7.query(`SELECT COUNT(*)::int AS n FROM "reservations" WHERE "removed" = false AND "sourceType" = 'sale' AND "sourceId" = $1`, [saleF.body.result._id]);
  check('作废后软预留释放（0）', resvF.rows[0].n === 0, JSON.stringify(resvF.rows[0]));
  await dbPool7.end();

  // 11. 浏览器：待出库详情页确认出库入口
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8823'); } catch { /* ignore */ } });
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  await page.goto(`${WEB}/login`, { waitUntil: 'load', timeout: 90_000 });
  await page.waitForSelector('#email', { timeout: 60_000 });
  await page.fill('#email', 'f0@iso.test');
  await page.fill('#password', 'PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 30_000 }).catch(() => {});
  const saleCId = saleC.body.result._id;
  await page.goto(`${WEB}/sale-delivery/${saleCId}`, { waitUntil: 'load', timeout: 90_000 });
  await page.waitForSelector('text=确认出库', { timeout: 60_000 }).catch(() => {});
  const deliveryBtn = await page.getByRole('button', { name: '确认出库' }).count();
  check('待出库详情页含确认出库入口', deliveryBtn >= 1, `count=${deliveryBtn}`);
  await browser.close();
  browser = null;

  console.log(JSON.stringify({ ok: results.every((r) => r.ok), suite: 'erp-post-inventory', cases: results.length, failed: results.filter((r) => !r.ok).map((r) => r.name) }));
  if (!results.every((r) => r.ok)) throw new Error('verification failed');
} finally {
  if (browser) { try { await browser.close(); } catch { /* ignore */ } }
  killTree(backendPid);
  killTree(frontendPid);
  try { spawnSync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', timeout: 30_000 }); } catch { /* ignore */ }
  try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
}
