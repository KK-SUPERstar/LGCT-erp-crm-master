// B-029：CAP-GAP-005 allocation.pick_fifo 批次 FIFO 拣货验证（隔离 PG 55444 + 后端 :8801 + 前端 :4028）
// 覆盖：迁移 008 batchcosts 表、采购收货写批次成本、FIFO 拣货 API（按入库日期先进先出）、
//       销售出库 FIFO 扣减批次成本、回滚脚本、前端批次拣货页。
// 用法（单次命令内跑完）：node scripts/verify-batch-fifo.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55444;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-batch-fifo-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8801';
const WEB = 'http://127.0.0.1:4028';
const JWT_SECRET = 'b029-batch-fifo-secret-0123456789';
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
async function cleanupPorts() {
  for (const port of [PG_PORT, 8801, 4028]) {
    try {
      const out = spawnSync('netstat.exe', ['-ano', '-p', 'tcp'], { encoding: 'utf8', stdio: 'ignore' }).stdout || '';
      for (const line of out.split('\n')) {
        if (line.includes(`:${port} `) && line.includes('LISTENING')) {
          const pid = Number(line.trim().split(/\s+/).pop());
          if (pid) { console.log(`[cleanup] 端口 ${port} 被 PID ${pid} 占用，终止`); killTree(pid); }
        }
      }
    } catch { /* ignore */ }
  }
  await sleep(1500);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  await cleanupPorts();

  // 1. 隔离 PG + 迁移 000-008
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
  check('迁移 000-008 全部应用（含 008_batch_fifo_cost）', applied.includes('008_batch_fifo_cost'), `versions=${applied}`);
  const bcTable = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name='batchcosts' ORDER BY ordinal_position`);
  const bcCols = bcTable.rows.map((r) => r.column_name);
  check('batchcosts 表含 tenant_id/unitCost/remaining', bcCols.includes('tenant_id') && bcCols.includes('unitCost') && bcCols.includes('remaining'), `cols=${bcCols.join(',')}`);
  const salt = 'salt-fi-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_fi','批次拣货管理员','a@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_fi','admin_fi',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "warehouses" ("_id","tenant_id","name","code","isDefault") VALUES
    ('wh_a001','tenant-a-001','华东一号仓','WH-EAST-01',false),
    ('wh_default_tenant-a-001','tenant-a-001','默认仓库',null,true)`);
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES
    ('prod_fi','tenant-a-001','批次商品','FI-001',0,10)`);
  await pool.end();

  // 2. 启动后端（:8801）与前端（:4028）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8801', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4028' },
    stdio: 'inherit',
  }).pid;
  let apiReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${API}/api/health`); if (r.status < 500) { apiReady = true; break; } } catch { /* retry */ }
  }
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '4028'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'ignore',
  }).pid;
  let webReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${WEB}/login`); if (r.status < 500) { webReady = true; break; } } catch { /* retry */ }
  }
  check('隔离环境就绪（PG 55444 + 后端 :8801 + 前端 :4028）', apiReady && webReady);
  if (!apiReady || !webReady) { killTree(backendPid); killTree(frontendPid); throw new Error('server not ready'); }

  // 3. 登录
  const login = await fetch(`${API}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@iso.test', password: 'PassA!2026' }),
  });
  const token = (login.headers.get('set-cookie') || '').split(';')[0].replace(/^erp_token=/, '');
  check('登录成功', login.status === 200 && Boolean(token));
  const H = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const api = async (path, opts = {}) => {
    const r = await fetch(`${API}/api/${path}`, { ...opts, headers: { ...H, ...(opts.headers || {}) } });
    let body = null;
    try { body = await r.json(); } catch { /* ignore */ }
    return { status: r.status, body };
  };

  // 4. 采购收货写批次成本：采购 100（成本 12）→ 审核 → 收货 → batchcosts 1 行
  const supplier = await api('supplier/create', { method: 'POST', body: JSON.stringify({ name: '批次供应商' }) });
  check('供应商创建成功', supplier.status === 200);
  const pur = await api('purchase/create', { method: 'POST', body: JSON.stringify({ supplier: supplier.body.result._id, items: [{ product: 'prod_fi', quantity: 100, costPrice: 12 }], warehouse: 'wh_a001' }) });
  check('采购单创建成功', pur.status === 200 && Boolean(pur.body?.result?._id), JSON.stringify(pur.body?.message || ''));
  const purId = pur.body.result._id;
  const audit = await api(`purchase/audit/${purId}`, { method: 'PATCH', body: JSON.stringify({ status: 'approved' }) });
  check('采购单审核通过', audit.status === 200, JSON.stringify(audit.body?.message || ''));
  const receive = await api(`purchase/receive/${purId}?warehouse=wh_a001`, { method: 'PATCH', body: JSON.stringify({}) });
  check('采购收货成功', receive.status === 200, JSON.stringify(receive.body?.message || ''));
  const p2 = new Pool({ connectionString: DB_URL });
  const bcRows = await p2.query(`SELECT "batch","unitCost","quantity","remaining" FROM "batchcosts" WHERE "product" = 'prod_fi' AND "warehouse" = 'wh_a001'`);
  check('收货写入批次成本（1 行，unitCost=12，remaining=100）', bcRows.rows.length === 1 && Number(bcRows.rows[0].unitCost) === 12 && Number(bcRows.rows[0].remaining) === 100, JSON.stringify(bcRows.rows));

  // 5. FIFO 拣货 API：100 → 最早批次整批
  const pick100 = await api(`inventory/fifo?product=prod_fi&warehouse=wh_a001&quantity=100`);
  const plan100 = pick100.body?.result?.plan || [];
  check('FIFO 拣货 100：整批扣减', pick100.status === 200 && plan100.length === 1 && Math.abs(Number(plan100[0].quantity) - 100) < 0.01, JSON.stringify(plan100));
  const pickBig = await api(`inventory/fifo?product=prod_fi&warehouse=wh_a001&quantity=101`);
  check('超批次库存拣货被拒（400）', pickBig.status === 400, `status=${pickBig.status}`);

  // 6. 销售出库 FIFO 扣减批次成本（fifoPick）：出库 40 → batchcosts.remaining 60
  const client = await api('client/create', { method: 'POST', body: JSON.stringify({ name: 'FIFO 出库客户' }) });
  check('客户创建成功', client.status === 200);
  const sale = await api('sale/create', { method: 'POST', body: JSON.stringify({
    client: client.body.result._id,
    warehouse: 'wh_a001',
    fifoPick: true,
    items: [{ product: 'prod_fi', quantity: 40, price: 20, costPrice: 12 }],
    autoReceivableConfirm: true,
  }) });
  check('销售出库（FIFO 扣批次）成功', sale.status === 200, JSON.stringify(sale.body?.message || ''));
  const bcAfter = await p2.query(`SELECT "remaining" FROM "batchcosts" WHERE "product" = 'prod_fi' AND "warehouse" = 'wh_a001'`);
  check('出库后批次成本 remaining 100→60', Number(bcAfter.rows[0].remaining) === 60, JSON.stringify(bcAfter.rows[0]));

  // 7. 回滚脚本：batchcosts 表移除 → 迁移重放恢复
  sync('node', ['scripts/rollback-008-batch-fifo.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const bcGone = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='batchcosts'`);
  check('回滚脚本移除 batchcosts 表', bcGone.rows[0].n === 0);
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const bcBack = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='batchcosts'`);
  check('迁移重放恢复 batchcosts 表', bcBack.rows[0].n === 1);
  await p2.end();

  // 8. 浏览器：批次拣货页
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8801'); } catch { /* ignore */ } });
  const page = await context.newPage();
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('a@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/inventory/fifo`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(1500);
  const fifoText = await page.locator('body').innerText().catch(() => '');
  check('批次拣货页加载（标题/FIFO 按钮/批次说明）', fifoText.includes('批次拣货') && fifoText.includes('生成 FIFO 拣货计划') && fifoText.includes('先进先出'), fifoText.slice(0, 150));

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-batch-fifo', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
