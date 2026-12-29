// B-045：CAP-GAP-021 sales.allocate_stock ATP 与库存预留拆分验证（隔离 PG 55454 + 后端 :8811 + 前端 :4038）
// 覆盖：ATP 可用量查询 API、销售建单预留模式（硬预留不扣库存）、ATP 扣减活跃预留、
//       出库确认时消耗预留并扣库存写流水、非预留模式旧行为、超 ATP 承诺被拒、回滚（复用 006 回滚）验证预留表。
// 用法（单次命令内跑完）：node scripts/verify-allocate-stock.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55454;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-allocate-stock-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8811';
const WEB = 'http://127.0.0.1:4038';
const JWT_SECRET = 'b045-allocate-stock-secret-012345678';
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
  check('迁移 000-015 全部应用（含 013/014/015 质量/贷项）', applied.includes('015_credit_note'), `versions=${applied.slice(-2)}`);
  const salt = 'salt-as-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_as','ATP 管理员','a2@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_as','admin_as',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.end();

  // 2. 启动后端（:8811）与前端（:4038）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8811', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4038' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4038', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4038' },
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
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a2@iso.test', password: 'PassA!2026' }) });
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

  // 4. 客户 + 商品（库存流水 100）
  const client = await apiPost('client/create', { name: 'ATP 客户', phone: '13900000001' });
  check('客户创建成功', client.status === 200 && Boolean(client.body?.result?._id), `status=${client.status}`);
  const clientId = client.body.result._id;
  const product = await apiPost('product/create', { name: 'ATP 商品', barcode: 'AS-001', costPrice: 10, unitPrice: 20 });
  check('商品创建成功', product.status === 200);
  const pid = product.body.result._id;
  const seedPool = new Pool({ connectionString: DB_URL });
  await seedPool.query(`UPDATE "products" SET "stock" = 100 WHERE "_id" = $1`, [pid]);
  await seedPool.query(`INSERT INTO "inventories" ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","date") VALUES
    ('inv_as_100',false,'tenant-a-001','admin_as',$1,'in',100,'default',now())`, [pid]);
  await seedPool.end();

  // 5. ATP 查询：available=100、reserved=0、atp=100、足够 60
  const atp1 = await api(`inventory/atp?product=${pid}&warehouse=default&quantity=60`);
  check('ATP 查询（available=100，reserved=0，atp=100）', atp1.status === 200 && Number(atp1.body.result?.available) === 100 && Number(atp1.body.result?.reserved) === 0 && Number(atp1.body.result?.atp) === 100, JSON.stringify(atp1.body?.result));
  check('ATP 充足判定（sufficient=true for 60）', atp1.body.result?.sufficient === true, JSON.stringify(atp1.body.result?.sufficient));

  // 6. 预留模式销售建单（60）：硬预留、库存不扣、无出库流水
  const sale1 = await apiPost('sale/create', { client: clientId, items: [{ product: pid, quantity: 60, price: 20 }], reserveStock: true });
  check('预留模式销售建单成功', sale1.status === 200 && Boolean(sale1.body?.result?._id), JSON.stringify(sale1.body?.message || ''));
  const sale1Id = sale1.body.result._id;
  const dbPool1 = new Pool({ connectionString: DB_URL });
  const stockAfterReserve = await dbPool1.query(`SELECT "stock" FROM "products" WHERE "_id" = $1`, [pid]);
  check('建单不扣库存（stock 仍 100）', Number(stockAfterReserve.rows[0].stock) === 100, JSON.stringify(stockAfterReserve.rows[0]));
  const resRows = await dbPool1.query(`SELECT "type","sourceType","quantity" FROM "reservations" WHERE "sourceType" = 'sale' AND "sourceId" = $1 AND "removed" = false`, [sale1Id]);
  check('建单创建硬预留（1 条，type=hard，qty=60）', resRows.rows.length === 1 && resRows.rows[0].type === 'hard' && Number(resRows.rows[0].quantity) === 60, JSON.stringify(resRows.rows));
  const outFlowsBefore = await dbPool1.query(`SELECT COUNT(*)::int AS n FROM "inventories" WHERE "sourceType" = 'sale' AND "type" = 'out' AND "tenant_id" = $1`, ['tenant-a-001']);
  check('建单未写出库流水（0 条）', outFlowsBefore.rows[0].n === 0, JSON.stringify(outFlowsBefore.rows[0]));
  await dbPool1.end();

  // 7. ATP 扣减活跃预留：reserved=60、atp=40
  const atp2 = await api(`inventory/atp?product=${pid}&warehouse=default&quantity=60`);
  check('ATP 扣减预留（reserved=60，atp=40）', atp2.status === 200 && Number(atp2.body.result?.reserved) === 60 && Number(atp2.body.result?.atp) === 40, JSON.stringify(atp2.body?.result));
  check('ATP 不足判定（sufficient=false for 60）', atp2.body.result?.sufficient === false, JSON.stringify(atp2.body.result?.sufficient));

  // 8. 超 ATP 承诺被拒：再建预留单 60（atp=40 < 60）
  const saleOver = await apiPost('sale/create', { client: clientId, items: [{ product: pid, quantity: 60, price: 20 }], reserveStock: true });
  check('超 ATP 承诺被拒（400）', saleOver.status === 400, `status=${saleOver.status} ${JSON.stringify(saleOver.body?.message || '')}`);

  // 9. 出库确认：消耗预留 + 扣库存 + 写出库流水
  const delivery = await apiPost(`sale/delivery/${sale1Id}`, {});
  check('出库确认成功（预留模式）', delivery.status === 200, JSON.stringify(delivery.body?.message || ''));
  const dbPool2 = new Pool({ connectionString: DB_URL });
  const stockAfterDelivery = await dbPool2.query(`SELECT "stock" FROM "products" WHERE "_id" = $1`, [pid]);
  check('出库后扣库存（100→40）', Number(stockAfterDelivery.rows[0].stock) === 40, JSON.stringify(stockAfterDelivery.rows[0]));
  const resAfter = await dbPool2.query(`SELECT COUNT(*)::int AS n FROM "reservations" WHERE "sourceType" = 'sale' AND "sourceId" = $1 AND "removed" = false`, [sale1Id]);
  check('出库消耗预留（活跃预留 0）', resAfter.rows[0].n === 0, JSON.stringify(resAfter.rows[0]));
  const outFlowsAfter = await dbPool2.query(`SELECT COUNT(*)::int AS n FROM "inventories" WHERE "sourceType" = 'sale' AND "type" = 'out' AND "tenant_id" = $1`, ['tenant-a-001']);
  check('出库写出库流水（1 条）', outFlowsAfter.rows[0].n === 1, JSON.stringify(outFlowsAfter.rows[0]));
  await dbPool2.end();

  // 10. 重复出库确认幂等
  const delivery2 = await apiPost(`sale/delivery/${sale1Id}`, {});
  check('重复出库确认幂等（200 已出库）', delivery2.status === 200, JSON.stringify(delivery2.body?.message || ''));

  // 11. 非预留模式旧行为：建单即扣库存
  const sale2 = await apiPost('sale/create', { client: clientId, items: [{ product: pid, quantity: 10, price: 20 }] });
  check('非预留模式建单成功', sale2.status === 200, JSON.stringify(sale2.body?.message || ''));
  const dbPool3 = new Pool({ connectionString: DB_URL });
  const stockAfterNormal = await dbPool3.query(`SELECT "stock" FROM "products" WHERE "_id" = $1`, [pid]);
  check('非预留模式建单即扣库存（40→30）', Number(stockAfterNormal.rows[0].stock) === 30, JSON.stringify(stockAfterNormal.rows[0]));
  await dbPool3.end();

  // 12. 浏览器：销售建单页含库存预留（ATP）选项
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8811'); } catch { /* ignore */ } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e?.stack || String(e)));
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('a2@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/sale/create`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(4000);
  const pageText = await page.locator('body').innerText().catch(() => '');
  check('销售建单页含库存预留（ATP）选项', pageText.includes('库存预留') && pageText.includes('ATP'), `${(pageText || '').slice(0, 120)} errors=${pageErrors.slice(0, 1).join(' | ')}`);

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-allocate-stock', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
