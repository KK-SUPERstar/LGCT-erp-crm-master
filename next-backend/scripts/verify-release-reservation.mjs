// B-032：CAP-GAP-008 allocation.release_reservation 预留释放验证（隔离 PG 55459 + 后端 :8816 + 前端 :4043）
// 覆盖：预留释放 API（reservation/release/:id 幂等）、释放写审计（cancelled）、
//       重复释放幂等（不重复写审计）、销售作废路径释放关联预留（sourceType='sale'）、
//       释放后可用量回升（TTP 口径）、前端预留页「释放」动作。
// 用法（单次命令内跑完）：node scripts/verify-release-reservation.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55459;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-release-reservation-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8816';
const WEB = 'http://127.0.0.1:4043';
const JWT_SECRET = 'b032-release-reservation-secret-0123456789';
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
  check('迁移 000-018 全部应用（本任务无新迁移，复用 006 预留表）', applied.includes('018_demand_priority'), `versions=${applied.slice(-2)}`);
  const salt = 'salt-rr-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_rr','预留释放管理员','a7@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_rr','admin_rr',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES
    ('prod_rr','tenant-a-001','预留释放商品','RR-001',100,10)`);
  await pool.query(`INSERT INTO "inventories" ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","date") VALUES
    ('inv_rr_100',false,'tenant-a-001','admin_rr','prod_rr','in',100,'default',now())`);
  await pool.end();

  // 2. 启动后端（:8816）与前端（:4043）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8816', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4043' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4043', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4043' },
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
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a7@iso.test', password: 'PassA!2026' }) });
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

  // 4. 软预留 30 → ATP 扣减 → 释放 API
  const soft = await apiPost('reservation/create', { product: 'prod_rr', warehouse: 'default', quantity: 30, type: 'soft', ttlMinutes: 30 });
  check('软预留创建成功（30）', soft.status === 200 && soft.body.result.type === 'soft');
  const softId = soft.body.result._id;
  const atpBefore = await api(`inventory/atp?product=prod_rr&warehouse=default&quantity=30`);
  check('预留占用 ATP（reserved=30，atp=70）', Number(atpBefore.body?.result?.reserved) === 30 && Number(atpBefore.body?.result?.atp) === 70, JSON.stringify(atpBefore.body?.result));

  const release1 = await apiPost(`reservation/release/${softId}`, { reason: '测试释放' });
  check('预留释放成功（200）', release1.status === 200, JSON.stringify(release1.body?.message || ''));
  const atpAfter = await api(`inventory/atp?product=prod_rr&warehouse=default&quantity=30`);
  check('释放后 ATP 回升（reserved=0，atp=100）', Number(atpAfter.body?.result?.reserved) === 0 && Number(atpAfter.body?.result?.atp) === 100, JSON.stringify(atpAfter.body?.result));

  // 5. 释放写审计（cancelled，quantity=30）
  const dbPool1 = new Pool({ connectionString: DB_URL });
  const audit1 = await dbPool1.query(`SELECT "type","quantity","reason" FROM "reservationaudits" WHERE "reservation" = $1 AND "removed" = false`, [softId]);
  check('释放写审计（cancelled，30，理由）', audit1.rows.length === 1 && audit1.rows[0].type === 'cancelled' && Number(audit1.rows[0].quantity) === 30, JSON.stringify(audit1.rows));
  await dbPool1.end();

  // 6. 重复释放幂等（200 提示已释放，不重复写审计）
  const release2 = await apiPost(`reservation/release/${softId}`, {});
  check('重复释放幂等（200 已释放）', release2.status === 200, JSON.stringify(release2.body?.message || ''));
  const dbPool2 = new Pool({ connectionString: DB_URL });
  const audit2 = await dbPool2.query(`SELECT COUNT(*)::int AS n FROM "reservationaudits" WHERE "reservation" = $1 AND "removed" = false`, [softId]);
  check('重复释放不重复写审计（仍 1 条）', audit2.rows[0].n === 1, JSON.stringify(audit2.rows[0]));
  await dbPool2.end();

  // 7. 销售作废路径释放预留：预留模式建单（硬预留 40）→ 删销售单 → 预留释放
  const client = await apiPost('client/create', { name: '释放路径客户', phone: '13900000004' });
  check('客户创建成功', client.status === 200);
  const clientId = client.body.result._id;
  const sale = await apiPost('sale/create', { client: clientId, items: [{ product: 'prod_rr', quantity: 40, price: 20 }], reserveStock: true });
  check('预留模式销售建单成功（硬预留 40）', sale.status === 200, JSON.stringify(sale.body?.message || ''));
  const saleId = sale.body.result._id;
  const dbPool3 = new Pool({ connectionString: DB_URL });
  const activeBefore = await dbPool3.query(`SELECT COUNT(*)::int AS n FROM "reservations" WHERE "removed" = false AND "sourceType" = 'sale' AND "sourceId" = $1`, [saleId]);
  check('建单后活跃预留 1 条（40）', activeBefore.rows[0].n === 1, JSON.stringify(activeBefore.rows[0]));
  await dbPool3.end();
  const saleDel = await apiPost(`sale/delete/${saleId}`, {});
  check('销售作废成功（200）', saleDel.status === 200, JSON.stringify(saleDel.body?.message || ''));
  const dbPool4 = new Pool({ connectionString: DB_URL });
  const activeAfter = await dbPool4.query(`SELECT COUNT(*)::int AS n FROM "reservations" WHERE "removed" = false AND "sourceType" = 'sale' AND "sourceId" = $1`, [saleId]);
  check('作废后关联预留释放（活跃 0）', activeAfter.rows[0].n === 0, JSON.stringify(activeAfter.rows[0]));
  const voidAudit = await dbPool4.query(`SELECT "type","reason" FROM "reservationaudits" WHERE "reservation" IN (SELECT "_id" FROM "reservations" WHERE "sourceType" = 'sale' AND "sourceId" = $1) AND "removed" = false`, [saleId]);
  check('作废路径释放写审计（cancelled，销售单作废）', voidAudit.rows.length >= 1 && voidAudit.rows.some((r) => r.type === 'cancelled' && String(r.reason || '').includes('销售单作废')), JSON.stringify(voidAudit.rows));
  await dbPool4.end();

  // 8. 不存在的预留释放 → 200 幂等提示
  const releaseGhost = await apiPost('reservation/release/nonexistent-id-123', {});
  check('不存在预留释放幂等（200）', releaseGhost.status === 200, JSON.stringify(releaseGhost.body?.message || ''));

  // 9. 浏览器：库存预留页「释放」动作
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8816'); } catch { /* ignore */ } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e?.stack || String(e)));
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('a7@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/inventory/reservations`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(3000);
  const resText = await page.locator('body').innerText().catch(() => '');
  check('库存预留页含「释放」动作', (resText || '').includes('释放'), `errors=${pageErrors.slice(0, 1).join(' | ')}`);

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-release-reservation', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
