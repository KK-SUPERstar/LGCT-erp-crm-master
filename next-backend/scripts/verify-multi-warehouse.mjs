// B-024：ERP 多仓基础与按仓库存聚合验证（隔离 PG 55441 + 后端 :8898 + 前端 :4025）
// 覆盖：迁移 005（warehouses 表/inventories.warehouse/products.defaultWarehouse）、仓库 CRUD API、
//       按仓可用库存聚合 API、采购收货/销售出库/退货带仓维度、默认仓旧行为兼容、回滚脚本、前端仓库管理页与单据仓选择。
// 用法（单次命令内跑完）：node scripts/verify-multi-warehouse.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55441;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-multi-warehouse-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8898';
const WEB = 'http://127.0.0.1:4025';
const JWT_SECRET = 'b024-multi-warehouse-secret-0123456789';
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
  for (const port of [PG_PORT, 8898, 4025]) {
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

  // 1. 隔离 PG + 迁移 000-005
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
  check('迁移 000-005 全部应用（含 005_multi_warehouse）', applied.includes('005_multi_warehouse'), `versions=${applied}`);
  const whTable = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name='warehouses' ORDER BY ordinal_position`);
  check('warehouses 表含 tenant_id 等列', whTable.rows.some((r) => r.column_name === 'tenant_id') && whTable.rows.some((r) => r.column_name === 'isDefault'), `cols=${whTable.rows.map((r) => r.column_name).join(',')}`);
  const defaultWh = await pool.query(`SELECT "_id","tenant_id","name","isDefault" FROM "warehouses" WHERE "tenant_id" = 'default'`);
  check('默认仓回填（tenant=default, isDefault=true）', defaultWh.rows.length === 1 && defaultWh.rows[0].isDefault === true, JSON.stringify(defaultWh.rows));
  const invCol = await pool.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_name='inventories' AND column_name='warehouse'`);
  check('inventories 含 warehouse 列', invCol.rows[0].n === 1);
  const prodCol = await pool.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_name='products' AND column_name='defaultWarehouse'`);
  check('products 含 defaultWarehouse 列（兼容回填）', prodCol.rows[0].n === 1);
  const salt = 'salt-mw-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_mw','多仓管理员','a@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_mw','admin_mw',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "warehouses" ("_id","tenant_id","name","code","isDefault") VALUES
    ('wh_a001','tenant-a-001','华东一号仓','WH-EAST-01',false),
    ('wh_default_tenant-a-001','tenant-a-001','默认仓库',null,true)`);
  await pool.end();

  // 2. 启动后端（:8898）与前端（:4025）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8898', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4025' },
    stdio: 'inherit',
  }).pid;
  let apiReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${API}/api/health`); if (r.status < 500) { apiReady = true; break; } } catch { /* retry */ }
  }
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '4025'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'ignore',
  }).pid;
  let webReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${WEB}/login`); if (r.status < 500) { webReady = true; break; } } catch { /* retry */ }
  }
  check('隔离环境就绪（PG 55441 + 后端 :8898 + 前端 :4025）', apiReady && webReady);
  if (!apiReady || !webReady) { killTree(backendPid); killTree(frontendPid); throw new Error('server not ready'); }

  // 3. 登录与 API 封装
  const login = await fetch(`${API}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@iso.test', password: 'PassA!2026' }),
  });
  const loginBody = await login.json();
  const token = (login.headers.get('set-cookie') || '').split(';')[0].replace(/^erp_token=/, '');
  check('登录成功', login.status === 200 && Boolean(token));
  const H = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const api = async (path, opts = {}) => {
    const r = await fetch(`${API}/api/${path}`, { ...opts, headers: { ...H, ...(opts.headers || {}) } });
    let body = null;
    try { body = await r.json(); } catch { /* ignore */ }
    return { status: r.status, body };
  };

  // 4. 仓库 CRUD API
  const whList = await api('warehouse/list?page=1&items=10');
  const whNames = (whList.body?.result || []).map((w) => w.name);
  check('仓库列表含默认仓与华东一号仓', whNames.includes('默认仓库') && whNames.includes('华东一号仓'), `names=${whNames}`);
  const whCreate = await api('warehouse/create', { method: 'POST', body: JSON.stringify({ name: '华南仓', code: 'WH-SOUTH', isDefault: false }) });
  check('创建仓库「华南仓」', whCreate.status === 200 && Boolean(whCreate.body?.result?._id), JSON.stringify(whCreate.body?.message || ''));
  const whSouth = whCreate.body?.result?._id;
  const whBad = await api('warehouse/create', { method: 'POST', body: JSON.stringify({}) });
  check('空名称创建仓库被拒（400）', whBad.status === 400, `status=${whBad.status}`);

  // 5. 基础数据 + 按仓入库（inventory/create 带 warehouse）
  const product = await api('product/create', { method: 'POST', body: JSON.stringify({ name: '多仓商品', barcode: 'MW-001', costPrice: 10, unitPrice: 20 }) });
  check('商品创建成功', product.status === 200 && Boolean(product.body?.result?._id));
  const pid = product.body.result._id;
  const whEast = 'wh_a001';
  const invIn = await api('inventory/create', { method: 'POST', body: JSON.stringify({ product: pid, type: 'in', quantity: 50, warehouse: whEast }) });
  check('向华东仓入库 50（inventory/create）', invIn.status === 200, JSON.stringify(invIn.body?.message || ''));
  const availEast = await api(`inventory/availability?product=${pid}&warehouse=${whEast}`);
  check('按仓可用库存：华东仓 50', availEast.status === 200 && Math.abs(Number(availEast.body?.result?.[0]?.available) - 50) < 0.01, `status=${availEast.status} ${JSON.stringify(availEast.body?.result)}`);
  const p = new Pool({ connectionString: DB_URL });
  const stockAfterIn = await p.query(`SELECT "stock","defaultWarehouse" FROM "products" WHERE "_id" = $1`, [pid]);
  check('非默认仓入库不动 products.stock（默认仓合计口径）', Number(stockAfterIn.rows[0].stock) === 0 && stockAfterIn.rows[0].defaultWarehouse === 'default', JSON.stringify(stockAfterIn.rows[0]));

  // 6. 采购单：创建 → 审核 → 定向华东仓收货
  const supplier = await api('supplier/create', { method: 'POST', body: JSON.stringify({ name: '多仓供应商' }) });
  check('供应商创建成功', supplier.status === 200);
  const pur = await api('purchase/create', { method: 'POST', body: JSON.stringify({ supplier: supplier.body.result._id, items: [{ product: pid, quantity: 30, costPrice: 12 }], warehouse: whEast }) });
  check('采购单创建成功（定向华东仓）', pur.status === 200 && Boolean(pur.body?.result?._id), JSON.stringify(pur.body?.message || ''));
  const purId = pur.body.result._id;
  const audit = await api(`purchase/audit/${purId}`, { method: 'PATCH', body: JSON.stringify({ status: 'approved' }) });
  check('采购单审核通过', audit.status === 200, JSON.stringify(audit.body?.message || ''));
  const receive = await api(`purchase/receive/${purId}?warehouse=${whEast}`, { method: 'PATCH', body: JSON.stringify({}) });
  check('采购收货入华东仓成功', receive.status === 200, JSON.stringify(receive.body?.message || ''));
  const availEast2 = await api(`inventory/availability?product=${pid}&warehouse=${whEast}`);
  check('收货后华东仓可用 80（50+30）', Math.abs(Number(availEast2.body?.result?.[0]?.available) - 80) < 0.01, JSON.stringify(availEast2.body?.result));
  const purFlow = await p.query(`SELECT "warehouse","type","quantity" FROM "inventories" WHERE "sourceType"='purchase' AND "sourceId"=$1`, [purId]);
  check('收货流水带仓维度（华东仓, in, 30）', purFlow.rows.length === 1 && purFlow.rows[0].warehouse === whEast && Number(purFlow.rows[0].quantity) === 30, JSON.stringify(purFlow.rows));

  // 7. 销售出库：华东仓出 20 → 可用 60；默认仓出库被拒（默认仓无库存）
  const client = await api('client/create', { method: 'POST', body: JSON.stringify({ name: '多仓客户' }) });
  check('客户创建成功', client.status === 200);
  const saleEast = await api('sale/create', { method: 'POST', body: JSON.stringify({ client: client.body.result._id, warehouse: whEast, items: [{ product: pid, quantity: 20, price: 25, costPrice: 11 }], autoReceivableConfirm: true }) });
  check('华东仓销售出库 20 成功', saleEast.status === 200, JSON.stringify(saleEast.body?.message || ''));
  const availEast3 = await api(`inventory/availability?product=${pid}&warehouse=${whEast}`);
  check('出库后华东仓可用 60（80-20）', Math.abs(Number(availEast3.body?.result?.[0]?.available) - 60) < 0.01, JSON.stringify(availEast3.body?.result));
  const saleDefault = await api('sale/create', { method: 'POST', body: JSON.stringify({ client: client.body.result._id, warehouse: 'default', items: [{ product: pid, quantity: 1, price: 25, costPrice: 11 }] }) });
  check('默认仓出库被拒（默认仓无库存，按仓聚合口径）', saleDefault.status === 400, `status=${saleDefault.status} ${JSON.stringify(saleDefault.body?.message || '')}`);
  const saleBadWh = await api('sale/create', { method: 'POST', body: JSON.stringify({ client: client.body.result._id, warehouse: 'wh_not_exist', items: [{ product: pid, quantity: 1, price: 25, costPrice: 11 }] }) });
  check('不存在的仓出库被拒', saleBadWh.status === 400 || saleBadWh.status === 404, `status=${saleBadWh.status}`);

  // 8. 销售退货回补华东仓
  const saleId = saleEast.body.result._id;
  const ret = await api('salesreturn/create', { method: 'POST', body: JSON.stringify({ sale: saleId, client: client.body.result._id, warehouse: whEast, items: [{ product: pid, quantity: 5, reason: '测试退货' }] }) });
  check('销售退货回补华东仓 5 成功', ret.status === 200, JSON.stringify(ret.body?.message || ''));
  const availEast4 = await api(`inventory/availability?product=${pid}&warehouse=${whEast}`);
  check('退货后华东仓可用 65（60+5）', Math.abs(Number(availEast4.body?.result?.[0]?.available) - 65) < 0.01, JSON.stringify(availEast4.body?.result));

  // 9. 默认仓旧行为：inventory/create 不带 warehouse → products.stock 同步
  const invDefault = await api('inventory/create', { method: 'POST', body: JSON.stringify({ product: pid, type: 'in', quantity: 10 }) });
  check('默认仓入库 10（缺省仓）', invDefault.status === 200, JSON.stringify(invDefault.body?.message || ''));
  const stockDefault = await p.query(`SELECT "stock" FROM "products" WHERE "_id" = $1`, [pid]);
  check('默认仓入库同步 products.stock=10（旧行为）', Number(stockDefault.rows[0].stock) === 10, JSON.stringify(stockDefault.rows[0]));
  const availDefault = await api(`inventory/availability?product=${pid}&warehouse=default`);
  check('默认仓可用 10（按仓聚合与 stock 一致）', Math.abs(Number(availDefault.body?.result?.[0]?.available) - 10) < 0.01, JSON.stringify(availDefault.body?.result));

  // 10. 跨仓可见性：availability 全量返回按 (商品,仓) 聚合
  const availAll = await api(`inventory/availability?product=${pid}`);
  const rows = availAll.body?.result || [];
  check('可用库存全量返回两个仓（华东仓 65 + 默认仓 10）', rows.length === 2 && rows.some((r) => r.warehouse === whEast && Math.abs(Number(r.available) - 65) < 0.01) && rows.some((r) => r.warehouse === 'default' && Math.abs(Number(r.available) - 10) < 0.01), JSON.stringify(rows));

  // 11. 仓库删除（软删）后不可再用于入库
  const whDel = await api(`warehouse/delete/${whSouth}`, { method: 'POST', body: JSON.stringify({}) });
  check('删除仓库「华南仓」', whDel.status === 200, JSON.stringify(whDel.body?.message || ''));
  const invBadWh = await api('inventory/create', { method: 'POST', body: JSON.stringify({ product: pid, type: 'in', quantity: 1, warehouse: whSouth }) });
  check('已删仓库不可用于入库（被拒）', invBadWh.status === 400 || invBadWh.status === 404, `status=${invBadWh.status}`);

  // 12. 浏览器：仓库管理页 + 采购建单页仓库选择（须在回滚段之前：回滚会清空 warehouses 表）
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8898'); } catch { /* ignore */ } });
  const page = await context.newPage();
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('a@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  const whResponses = [];
  page.on('response', (res) => {
    if (res.url().includes('/api/warehouse/list')) whResponses.push(res.url());
  });
  await page.goto(`${WEB}/warehouse`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(1500);
  const whPageText = await page.locator('body').innerText().catch(() => '');
  const rowTexts = await page.locator('table tr').allInnerTexts().catch(() => []);
  console.log('[diag] warehouse api calls:', JSON.stringify(whResponses), '| table rows:', JSON.stringify(rowTexts));
  check('仓库管理页加载（列表含默认仓/华东一号仓）', whPageText.includes('仓库管理') && whPageText.includes('默认仓库') && whPageText.includes('华东一号仓'), whPageText.slice(0, 150));

  await page.goto(`${WEB}/purchase/create`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(1500);
  const section = page.locator('section', { has: page.locator('h2:text-is("币种与仓库")') }).first();
  const secText = await section.innerText().catch(() => '');
  check('采购建单页含「币种与仓库」卡片', (await section.count()) > 0 && secText.includes('币种') && secText.includes('仓库'), secText.slice(0, 100));
  await section.locator('[role="combobox"]').nth(1).click();
  await sleep(600);
  let eastOption = await page.getByRole('option', { name: '华东一号仓' }).count();
  if (eastOption === 0) {
    await section.locator('[role="combobox"]').nth(1).click({ force: true });
    await sleep(600);
    eastOption = await page.getByRole('option', { name: '华东一号仓' }).count();
  }
  check('采购建单页仓库选择含仓库选项', eastOption > 0, `options=${eastOption}`);
  await browser.close();
  browser = null;

  // 13. 回滚脚本：warehouses 表与仓维度列移除 → 迁移重放恢复
  sync('node', ['scripts/rollback-005-multi-warehouse.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const whGone = await p.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='warehouses'`);
  check('回滚脚本移除 warehouses 表', whGone.rows[0].n === 0);
  const colsGone = await p.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE (table_name='inventories' AND column_name='warehouse') OR (table_name='products' AND column_name='defaultWarehouse')`);
  check('回滚脚本移除仓维度列', colsGone.rows[0].n === 0);
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const whBack = await p.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='warehouses'`);
  const colsBack = await p.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE (table_name='inventories' AND column_name='warehouse') OR (table_name='products' AND column_name='defaultWarehouse')`);
  check('迁移重放恢复 warehouses 表与仓维度列', whBack.rows[0].n === 1 && colsBack.rows[0].n === 2, `wh=${whBack.rows[0].n} cols=${colsBack.rows[0].n}`);
  await p.end();

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-multi-warehouse', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
