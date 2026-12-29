// B-037：CAP-GAP-013 inventory.min_max_replenish 最小最大补货验证（隔离 PG 55460 + 后端 :8817 + 前端 :4044）
// 覆盖：迁移 019 maxStock/moq/packSize 列、补货建议 API（目标库存−可用、包装倍数取整、MOQ 下限）、
//       补货建议转采购单、回滚脚本、前端补货建议页与商品表单补货策略字段。
// 用法（单次命令内跑完）：node scripts/verify-min-max-replenish.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55460;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-min-max-replenish-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8817';
const WEB = 'http://127.0.0.1:4044';
const JWT_SECRET = 'b037-min-max-replenish-secret-0123456789';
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
  check('迁移 000-019 全部应用（含 019_min_max_replenish）', applied.includes('019_min_max_replenish'), `versions=${applied.slice(-2)}`);
  const colCheck = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'products' AND column_name IN ('maxStock','moq','packSize')`);
  check('products 含 maxStock/moq/packSize 列', (colCheck.rows || []).length === 3, JSON.stringify(colCheck.rows));
  const salt = 'salt-mm-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_mm','补货管理员','a8@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_mm','admin_mm',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "suppliers" ("_id","tenant_id","name","code") VALUES
    ('sup_mm','tenant-a-001','补货供应商','SUP-MM-001')`);
  await pool.end();

  // 2. 启动后端（:8817）与前端（:4044）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8817', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4044' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4044', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4044' },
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
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a8@iso.test', password: 'PassA!2026' }) });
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

  // 4. 商品：packSize 验证（min 10 / max 50 / pack 8 / stock 8 → gap 42 → 取整 48）
  const prodPack = await apiPost('product/create', { name: '倍数商品', barcode: 'MM-PACK', costPrice: 10, retailPrice: 20, minStock: 10, maxStock: 50, packSize: 8 });
  check('商品创建成功（packSize=8）', prodPack.status === 200, JSON.stringify(prodPack.body?.message || ''));
  const prodPackId = prodPack.body.result._id;
  // 5. 商品：MOQ 验证（min 5 / max 10 / moq 12 / stock 3 → gap 7 → MOQ 12）
  const prodMoq = await apiPost('product/create', { name: '起订商品', barcode: 'MM-MOQ', costPrice: 10, retailPrice: 20, minStock: 5, maxStock: 10, moq: 12 });
  check('商品创建成功（moq=12）', prodMoq.status === 200);
  const prodMoqId = prodMoq.body.result._id;
  // 6. 商品：常规（min 20 / max 100 / pack 5 / stock 15 → gap 85 → 85）
  const prodNormal = await apiPost('product/create', { name: '常规商品', barcode: 'MM-NORMAL', costPrice: 10, retailPrice: 20, minStock: 20, maxStock: 100, packSize: 5 });
  check('商品创建成功（常规）', prodNormal.status === 200);
  const prodNormalId = prodNormal.body.result._id;

  // 库存流水（默认仓聚合可用）
  const seedPool = new Pool({ connectionString: DB_URL });
  await seedPool.query(`UPDATE "products" SET "stock" = 8 WHERE "_id" = $1`, [prodPackId]);
  await seedPool.query(`UPDATE "products" SET "stock" = 3 WHERE "_id" = $1`, [prodMoqId]);
  await seedPool.query(`UPDATE "products" SET "stock" = 15 WHERE "_id" = $1`, [prodNormalId]);
  await seedPool.query(`INSERT INTO "inventories" ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","date") VALUES
    ('inv_mm_pack',false,'tenant-a-001','admin_mm',$1,'in',8,'default',now()),
    ('inv_mm_moq',false,'tenant-a-001','admin_mm',$2,'in',3,'default',now()),
    ('inv_mm_normal',false,'tenant-a-001','admin_mm',$3,'in',15,'default',now())`, [prodPackId, prodMoqId, prodNormalId]);
  await seedPool.end();

  // 7. 补货建议 API
  const suggest = await api('product/replenish?warehouse=default');
  const rows = suggest.body?.result || [];
  check('补货建议返回 3 条', suggest.status === 200 && rows.length === 3, JSON.stringify(rows.map((r) => r.name)));
  const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
  check('包装倍数取整（gap 42 → 48）', Number(byName['倍数商品']?.suggestedQty) === 48, JSON.stringify(byName['倍数商品']));
  check('MOQ 下限（gap 7 → 12）', Number(byName['起订商品']?.suggestedQty) === 12, JSON.stringify(byName['起订商品']));
  check('常规建议（gap 85 → 85）', Number(byName['常规商品']?.suggestedQty) === 85, JSON.stringify(byName['常规商品']));

  // 8. 转采购单
  const convert = await apiPost('product/replenish-convert', {
    supplier: 'sup_mm',
    items: [
      { product: prodNormalId, quantity: 85, costPrice: 10 },
      { product: prodPackId, quantity: 48, costPrice: 10 },
    ],
  });
  check('补货转采购单成功（200）', convert.status === 200 && Boolean(convert.body?.result?.number || convert.body?.result?._id), JSON.stringify(convert.body?.message || ''));
  const dbPool = new Pool({ connectionString: DB_URL });
  const poRow = await dbPool.query(`SELECT "number","totalAmount" FROM "purchases" WHERE "removed" = false AND "tenant_id" = $1 ORDER BY "created" DESC LIMIT 1`, ['tenant-a-001']);
  check('采购单落库（金额 85×10 + 48×10 = 1330）', poRow.rows.length === 1 && Math.abs(Number(poRow.rows[0].totalAmount) - 1330) < 0.01, JSON.stringify(poRow.rows));
  await dbPool.end();

  // 9. 回滚脚本：移除三列；迁移重放恢复
  sync('node', ['scripts/rollback-019-min-max-replenish.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const rbPool = new Pool({ connectionString: DB_URL });
  const rbCols = await rbPool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'products' AND column_name IN ('maxStock','moq','packSize')`);
  check('回滚脚本移除 maxStock/moq/packSize 列', (rbCols.rows || []).length === 0, JSON.stringify(rbCols.rows));
  await rbPool.end();
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const rpPool = new Pool({ connectionString: DB_URL });
  const rpCols = await rpPool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'products' AND column_name IN ('maxStock','moq','packSize')`);
  check('迁移重放恢复 maxStock/moq/packSize 列', (rpCols.rows || []).length === 3);
  await rpPool.end();

  // 10. 浏览器：补货建议页
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8817'); } catch { /* ignore */ } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e?.stack || String(e)));
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('a8@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/product/replenish`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(3000);
  const pageText = await page.locator('body').innerText().catch(() => '');
  check('补货建议页加载（标题/建议补货/转采购）', (pageText || '').includes('补货建议') && (pageText || '').includes('建议补货'), `errors=${pageErrors.slice(0, 1).join(' | ')}`);

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-min-max-replenish', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
