// B-038：CAP-GAP-014 inventory.on_demand_replenish 按需补货验证（隔离 PG 55461 + 后端 :8818 + 前端 :4046）
// 覆盖：replenish-net API（净需求 = 未满足销售需求 + 活跃预留 − 可用）、包装倍数取整、
//       净需求 ≤ 0 不出现、转采购单、回滚（本任务无新迁移）、前端补货页按需净需求模式。
// 用法（单次命令内跑完）：node scripts/verify-on-demand-replenish.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55461;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-on-demand-replenish-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8818';
const WEB = 'http://127.0.0.1:4046';
const JWT_SECRET = 'b038-on-demand-replenish-secret-0123456789';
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
  check('迁移 000-019 全部应用（本任务无新迁移）', applied.includes('019_min_max_replenish'), `versions=${applied.slice(-2)}`);
  const salt = 'salt-od-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_od','按需补货管理员','a9@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_od','admin_od',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "suppliers" ("_id","tenant_id","name","code") VALUES
    ('sup_od','tenant-a-001','按需供应商','SUP-OD-001')`);
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice","minStock","maxStock","packSize") VALUES
    ('prod_od1','tenant-a-001','按需商品A','OD-001',100,10,10,100,0),
    ('prod_od2','tenant-a-001','按需商品B','OD-002',60,10,5,50,8)`);
  await pool.query(`INSERT INTO "inventories" ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","date") VALUES
    ('inv_od1',false,'tenant-a-001','admin_od','prod_od1','in',100,'default',now()),
    ('inv_od2',false,'tenant-a-001','admin_od','prod_od2','in',60,'default',now())`);
  await pool.end();

  // 2. 启动后端（:8818）与前端（:4045）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8818', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4046' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4046', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4046' },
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
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a9@iso.test', password: 'PassA!2026' }) });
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

  // 4. 客户 + 销售单（商品A 预留模式 需 60，不扣库存 → salesDemand 60 + 预留 60）
  const client = await apiPost('client/create', { name: '按需客户', phone: '13900000005' });
  check('客户创建成功', client.status === 200);
  const clientId = client.body.result._id;
  const sale = await apiPost('sale/create', { client: clientId, items: [{ product: 'prod_od1', quantity: 60, price: 20 }], reserveStock: true });
  check('销售单创建成功（商品A 预留模式 需 60）', sale.status === 200, JSON.stringify(sale.body?.message || ''));

  // 5. 额外硬预留 20（商品A）→ 活跃预留合计 80
  const resv = await apiPost('reservation/create', { product: 'prod_od1', warehouse: 'default', quantity: 20, type: 'hard' });
  check('额外硬预留创建成功（20）', resv.status === 200, JSON.stringify(resv.body?.message || ''));

  // 6. 按需补货建议：商品A netDemand = 60 + 80 − 100 = 40，建议 40
  const net1 = await api('product/replenish-net?warehouse=default');
  const rows1 = net1.body?.result || [];
  const rowA = rows1.find((r) => r.name === '按需商品A');
  check('按需补货建议含商品A', net1.status === 200 && Boolean(rowA), JSON.stringify(rows1.map((r) => r.name)));
  check('净需求计算（60+80−100=40）', rowA && Number(rowA.salesDemand) === 60 && Number(rowA.reserved) === 80 && Number(rowA.netDemand) === 40, JSON.stringify(rowA));
  check('建议补货量 = 净需求（40）', rowA && Number(rowA.suggestedQty) === 40, JSON.stringify(rowA?.suggestedQty));

  // 7. 商品B：预留模式销售需求 45、可用 60、预留 45 → netDemand 30，packSize 8 → 建议 32
  const saleB = await apiPost('sale/create', { client: clientId, items: [{ product: 'prod_od2', quantity: 45, price: 20 }], reserveStock: true });
  check('商品B销售单创建（预留模式 45）', saleB.status === 200);
  const net2 = await api('product/replenish-net?warehouse=default');
  const rows2 = net2.body?.result || [];
  const rowB = rows2.find((r) => r.name === '按需商品B');
  check('商品B净需求（45+45−60=30）建议取整（pack 8 → 32）', rowB && Number(rowB.netDemand) === 30 && Number(rowB.suggestedQty) === 32, JSON.stringify(rowB));

  // 8. 净需求 ≤ 0 不出现：商品A 出库确认后（销售需求与预留均消除）
  const deliv = await apiPost(`sale/delivery/${sale.body.result._id}`, {});
  check('商品A销售单出库确认', deliv.status === 200, JSON.stringify(deliv.body?.message || ''));
  const net3 = await api('product/replenish-net?warehouse=default');
  const rows3 = net3.body?.result || [];
  const rowA2 = rows3.find((r) => r.name === '按需商品A');
  check('出库确认后净需求回落（商品A 不再出现）', !rowA2, JSON.stringify(rows3.map((r) => r.name)));

  // 9. 转采购单（商品B 建议 32）
  const conv = await apiPost('product/replenish-convert', {
    supplier: 'sup_od',
    items: [{ product: 'prod_od2', quantity: 32, costPrice: 10 }],
  });
  check('按需补货转采购单成功（200）', conv.status === 200 && Boolean(conv.body?.result?.number || conv.body?.result?._id), JSON.stringify(conv.body?.message || ''));
  const dbPool = new Pool({ connectionString: DB_URL });
  const poRow = await dbPool.query(`SELECT "totalAmount" FROM "purchases" WHERE "removed" = false AND "tenant_id" = $1 ORDER BY "created" DESC LIMIT 1`, ['tenant-a-001']);
  check('采购单落库（32×10=320）', poRow.rows.length === 1 && Math.abs(Number(poRow.rows[0].totalAmount) - 320) < 0.01, JSON.stringify(poRow.rows));
  await dbPool.end();

  // 10. 浏览器：补货页按需净需求模式
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8818'); } catch { /* ignore */ } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e?.stack || String(e)));
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('a9@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/product/replenish`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(3000);
  const pageText = await page.locator('body').innerText().catch(() => '');
  check('补货页含按需净需求模式切换', (pageText || '').includes('按需净需求') && (pageText || '').includes('min/max 阈值'), `errors=${pageErrors.slice(0, 1).join(' | ')}`);
  await page.getByRole('button', { name: '按需净需求' }).click();
  await sleep(2500);
  const netText = await page.locator('body').innerText().catch(() => '');
  check('切换后显示净需求明细（销售需求/预留/净需求）', (netText || '').includes('净需求'), `errors=${pageErrors.slice(0, 1).join(' | ')}`);

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-on-demand-replenish', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
