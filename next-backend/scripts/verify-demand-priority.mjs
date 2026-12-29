// B-030：CAP-GAP-006 allocation.prioritize_demand 需求优先级分配验证（隔离 PG 55458 + 后端 :8815 + 前端 :4042）
// 覆盖：迁移 018 sales.priority + saleallocations 表、销售建单带优先级、按优先级分配 API
//       （priority DESC → dueDate ASC → created ASC，逐单决策 allocated/partial/skipped 留痕）、
//       超出可分配被拒、分配决策列表、回滚脚本、前端需求优先级分配页与建单页优先级字段。
// 用法（单次命令内跑完）：node scripts/verify-demand-priority.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55458;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-demand-priority-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8815';
const WEB = 'http://127.0.0.1:4042';
const JWT_SECRET = 'b030-demand-priority-secret-0123456789';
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
  check('迁移 000-018 全部应用（含 018_demand_priority）', applied.includes('018_demand_priority'), `versions=${applied.slice(-2)}`);
  const colCheck = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'sales' AND column_name = 'priority'`);
  check('sales 含 priority 列', (colCheck.rows || []).length === 1);
  const tableCheck = (await pool.query(`SELECT to_regclass('saleallocations') AS t`)).rows[0].t;
  check('saleallocations 表存在', Boolean(tableCheck));
  const salt = 'salt-dp-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_dp','需求优先级管理员','a6@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_dp','admin_dp',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES
    ('prod_dp','tenant-a-001','需求优先级商品','DP-001',200,10)`);
  await pool.query(`INSERT INTO "inventories" ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","date") VALUES
    ('inv_dp_200',false,'tenant-a-001','admin_dp','prod_dp','in',200,'default',now())`);
  await pool.end();

  // 2. 启动后端（:8815）与前端（:4042）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8815', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4042' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4042', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4042' },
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
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a6@iso.test', password: 'PassA!2026' }) });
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

  // 4. 客户 + 两张销售单（高优先级 60、低优先级 50）
  const client = await apiPost('client/create', { name: '需求优先级客户', phone: '13900000003' });
  check('客户创建成功', client.status === 200);
  const clientId = client.body.result._id;
  const saleHigh = await apiPost('sale/create', { client: clientId, priority: 9, items: [{ product: 'prod_dp', quantity: 60, price: 20 }] });
  check('高优先级销售单创建（priority=9，需 60）', saleHigh.status === 200 && Number(saleHigh.body?.result?.priority) === 9, JSON.stringify(saleHigh.body?.message || ''));
  const saleLow = await apiPost('sale/create', { client: clientId, priority: 1, items: [{ product: 'prod_dp', quantity: 50, price: 20 }] });
  check('低优先级销售单创建（priority=1，需 50）', saleLow.status === 200 && Number(saleLow.body?.result?.priority) === 1);

  // 5. 按优先级分配 100：高优先级单全部分配 60，低优先级部分分配 40
  const alloc = await apiPost('sale/allocate', { product: 'prod_dp', warehouse: 'default', quantity: 100 });
  const plan = alloc.body?.result?.plan || [];
  check('按优先级分配成功（plan 2 单）', alloc.status === 200 && plan.length === 2, JSON.stringify(alloc.body?.message || ''));
  check('高优先级单先分配（60 allocated）', plan[0]?.sale === saleHigh.body.result._id && plan[0]?.decision === 'allocated' && Number(plan[0]?.allocated) === 60, JSON.stringify(plan[0]));
  check('低优先级单部分分配（30 partial）', plan[1]?.sale === saleLow.body.result._id && plan[1]?.decision === 'partial' && Number(plan[1]?.allocated) === 30, JSON.stringify(plan[1]));
  check('分配汇总（requested=100，allocatable=90，remaining=0）',
    Number(alloc.body?.result?.requested) === 100 && Number(alloc.body?.result?.allocatable) === 90 && Number(alloc.body?.result?.remaining) === 0,
    JSON.stringify(alloc.body?.result));

  // 6. 分配决策记录（2 条，priority/decision 留痕）
  const dbPool = new Pool({ connectionString: DB_URL });
  const allocRows = await dbPool.query(`SELECT "sale","quantity","priority","decision" FROM "saleallocations" WHERE "removed" = false ORDER BY "allocatedAt"`);
  check('分配决策写库（2 条：60/priority=9 allocated，30/priority=1 partial）',
    allocRows.rows.length === 2 && Number(allocRows.rows[0].quantity) === 60 && Number(allocRows.rows[0].priority) === 9 && allocRows.rows[0].decision === 'allocated'
      && Number(allocRows.rows[1].quantity) === 30 && Number(allocRows.rows[1].priority) === 1 && allocRows.rows[1].decision === 'partial',
    JSON.stringify(allocRows.rows));
  await dbPool.end();

  // 7. 分配决策列表 API
  const allocList = await api('sale/allocations');
  const listRows = allocList.body?.result || [];
  check('分配决策列表返回 2 条', allocList.status === 200 && listRows.length === 2, JSON.stringify(listRows.map((r) => r.saleNumber)));

  // 8. 耗尽库存后分配被拒（出库 90 → 可分配 0 → 400）
  const drain = await apiPost('inventory/create', { product: 'prod_dp', type: 'out', quantity: 90, warehouse: 'default' });
  check('出库流水 90（可分配 90→0）', drain.status === 200, JSON.stringify(drain.body?.message || ''));
  const allocOver = await apiPost('sale/allocate', { product: 'prod_dp', warehouse: 'default', quantity: 10 });
  check('库存耗尽分配被拒（400）', allocOver.status === 400, `status=${allocOver.status} ${JSON.stringify(allocOver.body?.message || '')}`);

  // 9. 回滚脚本：移除 saleallocations 表与 sales.priority 列；迁移重放恢复
  sync('node', ['scripts/rollback-018-demand-priority.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const rbPool = new Pool({ connectionString: DB_URL });
  const rbTable = (await rbPool.query(`SELECT to_regclass('saleallocations') AS t`)).rows[0].t;
  const rbCol = (await rbPool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'sales' AND column_name = 'priority'`)).rows.length;
  check('回滚脚本移除 saleallocations 表与 sales.priority 列', !rbTable && rbCol === 0, `table=${rbTable} col=${rbCol}`);
  await rbPool.end();
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const rpPool = new Pool({ connectionString: DB_URL });
  const rpTable = (await rpPool.query(`SELECT to_regclass('saleallocations') AS t`)).rows[0].t;
  const rpCol = (await rpPool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'sales' AND column_name = 'priority'`)).rows.length;
  check('迁移重放恢复 saleallocations 表与 sales.priority 列', Boolean(rpTable) && rpCol === 1);
  await rpPool.end();

  // 10. 浏览器：需求优先级分配页 + 销售建单页优先级字段
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8815'); } catch { /* ignore */ } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e?.stack || String(e)));
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('a6@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/sale/allocate`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(3000);
  const allocText = await page.locator('body').innerText().catch(() => '');
  check('需求优先级分配页加载（标题/按优先级分配/决策记录）', (allocText || '').includes('需求优先级') && (allocText || '').includes('按优先级分配'), `errors=${pageErrors.slice(0, 1).join(' | ')}`);
  await page.goto(`${WEB}/sale/create`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(3000);
  const createText = await page.locator('body').innerText().catch(() => '');
  check('销售建单页含需求优先级字段', (createText || '').includes('需求优先级'), `errors=${pageErrors.slice(0, 1).join(' | ')}`);

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-demand-priority', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
