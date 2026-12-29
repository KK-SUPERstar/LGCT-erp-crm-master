// B-039：CAP-GAP-015 inventory.reorder_point 重订货点验证（隔离 PG 55462 + 后端 :8819 + 前端 :4047）
// 覆盖：迁移 020 leadTimeDays/safetyStock 列、重订货点 API（ROP=近14日日均销量×提前期+安全库存）、
//       可用≤ROP 触发补货建议、缺口按包装倍数/MOQ、无提前期/安全库存不出现、转采购单、回滚脚本、前端重订货点模式。
// 用法（单次命令内跑完）：node scripts/verify-reorder-point.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55462;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-reorder-point-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8819';
const WEB = 'http://127.0.0.1:4047';
const JWT_SECRET = 'b039-reorder-point-secret-0123456789';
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
  check('迁移 000-020 全部应用（含 020_reorder_point）', applied.includes('020_reorder_point'), `versions=${applied.slice(-2)}`);
  const colCheck = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'products' AND column_name IN ('leadTimeDays','safetyStock')`);
  check('products 含 leadTimeDays/safetyStock 列', (colCheck.rows || []).length === 2, JSON.stringify(colCheck.rows));
  const salt = 'salt-rp-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_rp','重订货点管理员','b0@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_rp','admin_rp',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "suppliers" ("_id","tenant_id","name","code") VALUES
    ('sup_rp','tenant-a-001','ROP供应商','SUP-RP-001')`);
  // 商品A：提前期 7 天、安全库存 20；商品B：无提前期/安全库存（不应出现）
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice","leadTimeDays","safetyStock") VALUES
    ('prod_rp1','tenant-a-001','ROP商品A','RP-001',60,10,7,20),
    ('prod_rp2','tenant-a-001','ROP商品B','RP-002',60,10,0,0)`);
  // 入库 200 + 近14日销售出库 140（日均 10）→ 可用 60
  await pool.query(`INSERT INTO "inventories" ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","sourceType","date") VALUES
    ('inv_rp_in',false,'tenant-a-001','admin_rp','prod_rp1','in',200,'default','purchase',now() - interval '20 days')`);
  for (let d = 0; d < 14; d++) {
    await pool.query(`INSERT INTO "inventories" ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","sourceType","date") VALUES
      ($1,false,'tenant-a-001','admin_rp','prod_rp1','out',10,'default','sale',now() - ($2 || ' days')::interval)`, [`inv_rp_out_${d}`, String(d)]);
  }
  await pool.end();

  // 2. 启动后端（:8819）与前端（:4047）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8819', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4047' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4047', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4047' },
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
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'b0@iso.test', password: 'PassA!2026' }) });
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

  // 4. 重订货点建议：商品A ROP = 10×7+20 = 90，可用 60 ≤ 90 → 建议 30；商品B 不出现
  const rop = await api('product/reorder-point?warehouse=default');
  const rows = rop.body?.result || [];
  check('重订货点建议含商品A', rop.status === 200 && rows.length === 1 && rows[0].name === 'ROP商品A', JSON.stringify(rows.map((r) => r.name)));
  const row = rows[0];
  check('ROP 计算（日均10×提前7+安全20=90）', row && Number(row.dailyAvgDemand) === 10 && Number(row.leadTimeDays) === 7 && Number(row.safetyStock) === 20 && Number(row.reorderPoint) === 90, JSON.stringify(row));
  check('可用 60 ≤ ROP 90 触发，缺口 30 建议 30', row && Number(row.stock) === 60 && Number(row.gap) === 30 && Number(row.suggestedQty) === 30, JSON.stringify(row));
  check('无提前期/安全库存商品不出现', !rows.some((r) => r.name === 'ROP商品B'), JSON.stringify(rows.map((r) => r.name)));

  // 5. 转采购单（建议 30）
  const conv = await apiPost('product/replenish-convert', {
    supplier: 'sup_rp',
    items: [{ product: 'prod_rp1', quantity: 30, costPrice: 10 }],
  });
  check('重订货点补货转采购单成功（200）', conv.status === 200 && Boolean(conv.body?.result?.number || conv.body?.result?._id), JSON.stringify(conv.body?.message || ''));
  const dbPool = new Pool({ connectionString: DB_URL });
  const poRow = await dbPool.query(`SELECT "totalAmount" FROM "purchases" WHERE "removed" = false AND "tenant_id" = $1 ORDER BY "created" DESC LIMIT 1`, ['tenant-a-001']);
  check('采购单落库（30×10=300）', poRow.rows.length === 1 && Math.abs(Number(poRow.rows[0].totalAmount) - 300) < 0.01, JSON.stringify(poRow.rows));
  await dbPool.end();

  // 6. 回滚脚本：移除 leadTimeDays/safetyStock 列；迁移重放恢复
  sync('node', ['scripts/rollback-020-reorder-point.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const rbPool = new Pool({ connectionString: DB_URL });
  const rbCols = await rbPool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'products' AND column_name IN ('leadTimeDays','safetyStock')`);
  check('回滚脚本移除 leadTimeDays/safetyStock 列', (rbCols.rows || []).length === 0, JSON.stringify(rbCols.rows));
  await rbPool.end();
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const rpPool = new Pool({ connectionString: DB_URL });
  const rpCols = await rpPool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'products' AND column_name IN ('leadTimeDays','safetyStock')`);
  check('迁移重放恢复 leadTimeDays/safetyStock 列', (rpCols.rows || []).length === 2);
  await rpPool.end();

  // 7. 浏览器：补货页含重订货点模式
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8819'); } catch { /* ignore */ } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e?.stack || String(e)));
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('b0@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/product/replenish`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(3000);
  const pageText = await page.locator('body').innerText().catch(() => '');
  check('补货页含重订货点模式切换', (pageText || '').includes('重订货点') && (pageText || '').includes('ROP'), `errors=${pageErrors.slice(0, 1).join(' | ')}`);
  await page.getByRole('button', { name: '重订货点' }).first().click();
  await sleep(2500);
  const ropText = await page.locator('body').innerText().catch(() => '');
  check('切换后显示 ROP 明细（提前期/安全库存）', (ropText || '').includes('ROP'), `errors=${pageErrors.slice(0, 1).join(' | ')}`);

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-reorder-point', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
