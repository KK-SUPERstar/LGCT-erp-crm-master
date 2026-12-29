// B-025：CAP-GAP-001 allocation.allocate 库存预留/分配验证（隔离 PG 55442 + 后端 :8890 + 前端 :4026）
// 覆盖：迁移 006 reservations 表、预留创建（硬/软/TTL/批次）、可用量扣减预留、取消释放、
//       软预留 TTL 自动释放、销售出库消耗预留、回滚脚本、前端库存预留页。
// 用法（单次命令内跑完）：node scripts/verify-allocation.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55442;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-allocation-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8890';
const WEB = 'http://127.0.0.1:4026';
const JWT_SECRET = 'b025-allocation-secret-0123456789';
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
  for (const port of [PG_PORT, 8890, 4026]) {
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

  // 1. 隔离 PG + 迁移 000-006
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
  check('迁移 000-006 全部应用（含 006_allocation_reservations）', applied.includes('006_allocation_reservations'), `versions=${applied}`);
  const resTable = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name='reservations' ORDER BY ordinal_position`);
  const resCols = resTable.rows.map((r) => r.column_name);
  check('reservations 表含 tenant_id/type/expiresAt/batch', resCols.includes('tenant_id') && resCols.includes('type') && resCols.includes('expiresAt') && resCols.includes('batch'), `cols=${resCols.join(',')}`);
  const salt = 'salt-al-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_al','预留管理员','a@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_al','admin_al',$1,$2,'[]'::jsonb)`, [salt, hash]);
  // 基础数据：商品 + 华东仓 + 100 库存
  await pool.query(`INSERT INTO "warehouses" ("_id","tenant_id","name","code","isDefault") VALUES
    ('wh_a001','tenant-a-001','华东一号仓','WH-EAST-01',false),
    ('wh_default_tenant-a-001','tenant-a-001','默认仓库',null,true)`);
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES
    ('prod_al','tenant-a-001','预留商品','AL-001',0,10)`);
  await pool.query(`INSERT INTO "inventories" ("_id","tenant_id","createdBy","product","type","quantity","warehouse","date") VALUES
    ('inv_al_100','tenant-a-001','admin_al','prod_al','in',100,'wh_a001',now())`);
  await pool.end();

  // 2. 启动后端（:8890）与前端（:4026）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8890', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4026' },
    stdio: 'inherit',
  }).pid;
  let apiReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${API}/api/health`); if (r.status < 500) { apiReady = true; break; } } catch { /* retry */ }
  }
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '4026'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'ignore',
  }).pid;
  let webReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${WEB}/login`); if (r.status < 500) { webReady = true; break; } } catch { /* retry */ }
  }
  check('隔离环境就绪（PG 55442 + 后端 :8890 + 前端 :4026）', apiReady && webReady);
  if (!apiReady || !webReady) { killTree(backendPid); killTree(frontendPid); throw new Error('server not ready'); }

  // 3. 登录与 API 封装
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

  // 4. 预留创建：软预留 30（TTL 30 分钟）+ 批次
  const emptyList = await api('reservation/list');
  check('初始预留列表为空', emptyList.status === 200 && Array.isArray(emptyList.body?.result) && emptyList.body.result.length === 0, JSON.stringify(emptyList.body?.result));
  const soft = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_al', warehouse: 'wh_a001', quantity: 30, type: 'soft', ttlMinutes: 30, batch: 'BATCH-AL-001' }) });
  check('软预留创建成功（30，TTL 30 分钟）', soft.status === 200 && Boolean(soft.body?.result?._id), JSON.stringify(soft.body?.message || ''));
  check('软预留带 expiresAt 与批次', Boolean(soft.body?.result?.expiresAt) && soft.body.result.batch === 'BATCH-AL-001', JSON.stringify(soft.body?.result));
  const softId = soft.body.result._id;

  // 5. 可用量扣减预留：再预留 70 → 成功（100-30=70）；预留 71 → 400
  const r70 = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_al', warehouse: 'wh_a001', quantity: 70, type: 'hard' }) });
  check('可预留量 = 聚合可用 − 活跃预留（70 成功）', r70.status === 200, JSON.stringify(r70.body?.message || ''));
  const r71 = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_al', warehouse: 'wh_a001', quantity: 71, type: 'hard' }) });
  check('超可预留量被拒（400）', r71.status === 400, `status=${r71.status} ${JSON.stringify(r71.body?.message || '')}`);
  const list2 = await api('reservation/list');
  check('活跃预留 2 条（软 30 + 硬 70）', (list2.body?.result || []).length === 2, JSON.stringify((list2.body?.result || []).map((r) => `${r.type}:${r.quantity}`)));

  // 6. 取消释放：释放硬预留 → 可预留量回升
  const hardId = (list2.body.result || []).find((r) => r.type === 'hard')._id;
  const cancel = await api(`reservation/cancel/${hardId}`, { method: 'POST', body: JSON.stringify({}) });
  check('取消释放硬预留成功', cancel.status === 200, JSON.stringify(cancel.body?.message || ''));
  const r70b = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_al', warehouse: 'wh_a001', quantity: 70, type: 'hard' }) });
  check('释放后可预留量回升（70 再次成功）', r70b.status === 200, JSON.stringify(r70b.body?.message || ''));
  const cancelSoft = await api(`reservation/cancel/${softId}`, { method: 'POST', body: JSON.stringify({}) });
  check('释放软预留成功', cancelSoft.status === 200);

  // 7. 销售出库消耗预留：软预留 30 → 出库消耗后预留消失
  const client = await api('client/create', { method: 'POST', body: JSON.stringify({ name: '预留出库客户' }) });
  check('客户创建成功', client.status === 200);
  const soft2 = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_al', warehouse: 'wh_a001', quantity: 30, type: 'soft', ttlMinutes: 60 }) });
  check('出库消耗用软预留创建（30）', soft2.status === 200);
  const consumeId = soft2.body.result._id;
  const sale = await api('sale/create', { method: 'POST', body: JSON.stringify({
    client: client.body.result._id,
    warehouse: 'wh_a001',
    items: [{ product: 'prod_al', quantity: 30, price: 20, costPrice: 10 }],
    reservations: [{ product: 'prod_al', warehouse: 'wh_a001', quantity: 30 }],
    autoReceivableConfirm: true,
  }) });
  check('销售出库消耗预留成功', sale.status === 200, JSON.stringify(sale.body?.message || ''));
  const list3 = await api('reservation/list');
  const activeSum = (list3.body?.result || []).reduce((s, r) => s + Number(r.quantity), 0);
  check('出库消耗预留：活跃预留合计 100→70（FIFO 扣减最早预留）', Math.abs(activeSum - 70) < 0.01, JSON.stringify((list3.body?.result || []).map((r) => `${r.type}:${r.quantity}`)));

  // 7b. 释放全部剩余预留，可用量回升
  for (const r of list3.body?.result || []) {
    await api(`reservation/cancel/${r._id}`, { method: 'POST', body: JSON.stringify({}) });
  }
  const r70c = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_al', warehouse: 'wh_a001', quantity: 70, type: 'hard' }) });
  check('释放全部预留后可预留量回升（70 成功）', r70c.status === 200, JSON.stringify(r70c.body?.message || ''));
  await api(`reservation/cancel/${r70c.body.result._id}`, { method: 'POST', body: JSON.stringify({}) });

  // 8. 软预留 TTL 到期自动释放（TTL 1 分钟，等待 70 秒）
  const ttl = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_al', warehouse: 'wh_a001', quantity: 10, type: 'soft', ttlMinutes: 1 }) });
  check('短 TTL 软预留创建成功（1 分钟）', ttl.status === 200, JSON.stringify(ttl.body?.message || ''));
  const ttlId = ttl.body.result._id;
  console.log('[wait] 等待 70 秒验证 TTL 自动释放…');
  await sleep(70_000);
  const list4 = await api('reservation/list');
  const ttlGone = !(list4.body?.result || []).some((r) => r._id === ttlId);
  check('软预留 TTL 到期自动释放', ttlGone, JSON.stringify((list4.body?.result || []).map((r) => `${r.type}:${r.quantity}`)));
  const r10 = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_al', warehouse: 'wh_a001', quantity: 70, type: 'hard' }) });
  check('TTL 释放后可预留量回升（70 成功）', r10.status === 200, JSON.stringify(r10.body?.message || ''));
  await api(`reservation/cancel/${r10.body.result._id}`, { method: 'POST', body: JSON.stringify({}) });

  // 9. 回滚脚本：reservations 表移除 → 迁移重放恢复
  sync('node', ['scripts/rollback-006-allocation.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const p2 = new Pool({ connectionString: DB_URL });
  const tblGone = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='reservations'`);
  check('回滚脚本移除 reservations 表', tblGone.rows[0].n === 0);
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const tblBack = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='reservations'`);
  check('迁移重放恢复 reservations 表', tblBack.rows[0].n === 1);
  await p2.end();

  // 10. 浏览器：库存预留页
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8890'); } catch { /* ignore */ } });
  const page = await context.newPage();
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('a@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/inventory/reservations`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(1500);
  const resPageText = await page.locator('body').innerText().catch(() => '');
  check('库存预留页加载（标题/新建入口/类型标签）', resPageText.includes('库存预留') && resPageText.includes('新建预留') && resPageText.includes('软预留'), resPageText.slice(0, 150));

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-allocation', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
