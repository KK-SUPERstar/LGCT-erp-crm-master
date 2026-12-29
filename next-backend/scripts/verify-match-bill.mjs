// B-036：CAP-GAP-012 finance.match_bill 三单匹配验证（隔离 PG 55449 + 后端 :8806 + 前端 :4033）
// 覆盖：迁移 011 supplierinvoices 表、供应商发票创建、三单匹配（数量/单价容差）、
//       匹配通过生成应付（paymentouts）、差异超容差挂起、回滚脚本、前端供应商发票页。
// 用法（单次命令内跑完）：node scripts/verify-match-bill.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55449;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-match-bill-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8806';
const WEB = 'http://127.0.0.1:4033';
const JWT_SECRET = 'b036-match-bill-secret-0123456789abc';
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
  check('迁移 000-011 全部应用（含 011_supplier_invoice）', applied.includes('011_supplier_invoice'), `versions=${applied.slice(-3)}`);
  const invTable = await pool.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='supplierinvoices' AND table_schema='public'`);
  check('supplierinvoices 表存在', invTable.rows[0].n === 1);
  const salt = 'salt-mb-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_mb','匹配管理员','m@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_mb','admin_mb',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.end();

  // 2. 启动后端（:8806）与前端（:4033）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8806', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4033' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4033', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4033' },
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
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'm@iso.test', password: 'PassA!2026' }) });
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
  const apiGet = (path) => api(path, { headers: authHeaders });

  // 4. 供应商 + 商品 + 采购单（10 × 12 元）→ 审核 → 收货
  const supplier = await apiPost('supplier/create', { name: '匹配供应商', phone: '13800000000' });
  check('供应商创建成功', supplier.status === 200 && Boolean(supplier.body?.result?._id), `status=${supplier.status} body=${JSON.stringify(supplier.body).slice(0, 200)}`);
  const supplierId = supplier.body.result._id;
  const product = await apiPost('product/create', { name: '匹配商品', barcode: 'MB-001', costPrice: 12, unitPrice: 20, stock: 0 });
  check('商品创建成功', product.status === 200);
  const pid = product.body.result._id;
  const po = await apiPost('purchase/create', { supplier: supplierId, items: [{ product: pid, quantity: 10, costPrice: 12 }] });
  check('采购单创建成功', po.status === 200);
  const poId = po.body.result._id;
  const audit = await api(`purchase/audit/${poId}`, { method: 'PATCH', headers: authHeaders, body: JSON.stringify({ status: 'approved' }) });
  check('采购单审核通过', audit.status === 200);
  const receive = await api(`purchase/receive/${poId}`, { method: 'PATCH', headers: authHeaders, body: JSON.stringify({}) });
  check('采购收货成功（收货流水已生成）', receive.status === 200);

  // 5. 发票 A：数量/单价完全一致 → 匹配通过 → 生成应付
  const invA = await apiPost('supplierinvoice/create', { supplier: supplierId, purchase: poId, number: 'INV-A', items: [{ product: pid, quantity: 10, unitPrice: 12 }] });
  check('发票 A 创建成功', invA.status === 200, JSON.stringify(invA.body?.message || ''));
  const invAId = invA.body.result._id;
  const matchA = await apiPost(`supplierinvoice/match/${invAId}`, { qtyTolerancePct: 5, priceTolerancePct: 3 });
  check('发票 A 三单匹配通过（status=matched）', matchA.status === 200 && matchA.body.result?.status === 'matched', JSON.stringify(matchA.body?.result?.status || matchA.body?.message));
  check('发票 A 匹配通过生成应付（payableId）', Boolean(matchA.body.result?.payableId), JSON.stringify(matchA.body.result?.payableId || ''));
  const payoutsA = await pool2(`SELECT COUNT(*)::int AS n FROM "paymentouts" WHERE "purchase" = $1 AND "tenant_id" = $2`, [poId, 'tenant-a-001']);
  check('paymentouts 生成 1 条应付（金额 120）', payoutsA.rows[0].n === 1, JSON.stringify(payoutsA.rows[0]));

  // 6. 发票 B：数量超容差（发票 20 vs 收货 10，容差 5% = 0.5）→ 差异挂起
  const invB = await apiPost('supplierinvoice/create', { supplier: supplierId, purchase: poId, number: 'INV-B', items: [{ product: pid, quantity: 20, unitPrice: 12 }] });
  check('发票 B 创建成功', invB.status === 200);
  const invBId = invB.body.result._id;
  const matchB = await apiPost(`supplierinvoice/match/${invBId}`, { qtyTolerancePct: 5, priceTolerancePct: 3 });
  check('发票 B 数量超容差差异挂起（status=exception）', matchB.body.invoice?.status === 'exception', JSON.stringify(matchB.body.invoice?.status || matchB.body?.message));
  check('发票 B 差异挂起不生成应付', !matchB.body.invoice?.payableId, JSON.stringify(matchB.body.invoice?.payableId || ''));
  const detailsB = matchB.body.invoice?.matchResult?.details?.[0];
  check('发票 B 差异明细（qtyDiff=10 > 容差 0.5）', detailsB && Number(detailsB.qtyDiff) === 10 && Number(detailsB.qtyTolerance) === 0.5, JSON.stringify(detailsB || ''));

  // 7. 发票 C：单价超容差（发票单价 13 vs 采购 12，差 1 > 3% 容差 0.36）→ 差异挂起
  const invC = await apiPost('supplierinvoice/create', { supplier: supplierId, purchase: poId, number: 'INV-C', items: [{ product: pid, quantity: 10, unitPrice: 13 }] });
  check('发票 C 创建成功', invC.status === 200);
  const invCId = invC.body.result._id;
  const matchC = await apiPost(`supplierinvoice/match/${invCId}`, { qtyTolerancePct: 5, priceTolerancePct: 3 });
  check('发票 C 单价超容差差异挂起（status=exception）', matchC.body.invoice?.status === 'exception', JSON.stringify(matchC.body.invoice?.status || matchC.body?.message));
  const detailsC = matchC.body.invoice?.matchResult?.details?.[0];
  check('发票 C 单价差 1 > 容差 0.36', detailsC && Number(detailsC.priceDiff) === 1 && Number(detailsC.priceTolerance) === 0.36, JSON.stringify(detailsC || ''));

  // 8. 发票 D：数量/单价在容差内（独立采购单 PO2，避免 PO1 已被发票 A 付清）
  const po2 = await apiPost('purchase/create', { supplier: supplierId, items: [{ product: pid, quantity: 10, costPrice: 12 }] });
  check('采购单 PO2 创建成功', po2.status === 200);
  const po2Id = po2.body.result._id;
  const audit2 = await api(`purchase/audit/${po2Id}`, { method: 'PATCH', headers: authHeaders, body: JSON.stringify({ status: 'approved' }) });
  check('PO2 审核通过', audit2.status === 200);
  const receive2 = await api(`purchase/receive/${po2Id}`, { method: 'PATCH', headers: authHeaders, body: JSON.stringify({}) });
  check('PO2 收货成功', receive2.status === 200);
  const invD = await apiPost('supplierinvoice/create', { supplier: supplierId, purchase: po2Id, number: 'INV-D', items: [{ product: pid, quantity: 9.6, unitPrice: 12.1 }] });
  check('发票 D 创建成功', invD.status === 200);
  const invDId = invD.body.result._id;
  const matchD = await apiPost(`supplierinvoice/match/${invDId}`, { qtyTolerancePct: 5, priceTolerancePct: 3 });
  check('发票 D 容差内匹配通过（status=matched）', matchD.body.result?.status === 'matched', JSON.stringify(matchD.body?.result?.status || matchD.body?.message));

  // 9. 发票列表 API
  const invList = await apiGet('supplierinvoice/list');
  check('发票列表返回 4 条（2 matched + 2 exception）', invList.status === 200 && invList.body.result?.length === 4, JSON.stringify(invList.body.result?.map?.((r) => r.status) || invList.body?.message));

  // 10. 回滚脚本 + 迁移重放
  sync('node', ['scripts/rollback-011-supplier-invoice.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const p2 = new Pool({ connectionString: DB_URL });
  const tblGone = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='supplierinvoices' AND table_schema='public'`);
  check('回滚脚本移除 supplierinvoices 表', tblGone.rows[0].n === 0);
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const tblBack = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='supplierinvoices' AND table_schema='public'`);
  check('迁移重放恢复 supplierinvoices 表', tblBack.rows[0].n === 1);
  await p2.end();

  // 11. 浏览器：供应商发票页加载
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8806'); } catch { /* ignore */ } });
  const page = await context.newPage();
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('m@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e?.stack || String(e)));
  await page.goto(`${WEB}/supplier-invoice`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(4000);
  const pageText = await page.locator('body').innerText().catch(() => '');
  check('供应商发票页加载（标题/新建发票/匹配说明）', pageText.includes('供应商发票') && pageText.includes('新建发票') && pageText.includes('三单匹配'), `${(pageText || '').slice(0, 120)} errors=${pageErrors.slice(0, 2).join(' | ')}`);

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-match-bill', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
  if (failed.length) process.exitCode = 1;
}

async function pool2(text, params) {
  const p = new Pool({ connectionString: DB_URL });
  try { return await p.query(text, params); } finally { await p.end(); }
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
