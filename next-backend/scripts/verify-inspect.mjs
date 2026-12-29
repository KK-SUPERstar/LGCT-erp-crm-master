// B-043：CAP-GAP-019 quality.inspect 来料检验验证（隔离 PG 55452 + 后端 :8809 + 前端 :4036）
// 覆盖：迁移 014 inspections 表 + inventories.qcStatus、采购收货入 QC 待检（pending 不计入可用）、
//       检验判定通过转可用（passed）、不合格拒收（failed）、重复判定被拒、回滚脚本、前端来料检验页。
// 用法（单次命令内跑完）：node scripts/verify-inspect.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55452;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-inspect-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8809';
const WEB = 'http://127.0.0.1:4036';
const JWT_SECRET = 'b043-inspect-secret-0123456789abcd';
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
  check('迁移 000-014 全部应用（含 014_quality_inspect）', applied.includes('014_quality_inspect'), `versions=${applied.slice(-2)}`);
  const inspTable = await pool.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='inspections' AND table_schema='public'`);
  check('inspections 表存在', inspTable.rows[0].n === 1);
  const qcCol = await pool.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_name='inventories' AND column_name='qcStatus'`);
  check('inventories 含 qcStatus 列', qcCol.rows[0].n === 1);
  const salt = 'salt-insp-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_insp','检验管理员','i@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_insp','admin_insp',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.end();

  // 2. 启动后端（:8809）与前端（:4036）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8809', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4036' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4036', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4036' },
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
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'i@iso.test', password: 'PassA!2026' }) });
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

  // 4. 供应商 + 商品
  const supplier = await apiPost('supplier/create', { name: '检验供应商', phone: '13800000003' });
  check('供应商创建成功', supplier.status === 200 && Boolean(supplier.body?.result?._id), `status=${supplier.status}`);
  const supplierId = supplier.body.result._id;
  const product = await apiPost('product/create', { name: '检验商品', barcode: 'INSP-001', costPrice: 10, unitPrice: 20 });
  check('商品创建成功', product.status === 200);
  const pid = product.body.result._id;
  const seedPool = new Pool({ connectionString: DB_URL });
  await seedPool.query(`UPDATE "products" SET "stock" = 100 WHERE "_id" = $1`, [pid]);
  await seedPool.end();

  const mkPo = async () => {
    const po = await apiPost('purchase/create', { supplier: supplierId, items: [{ product: pid, quantity: 20, costPrice: 10 }] });
    const poId = po.body.result._id;
    await api(`purchase/audit/${poId}`, { method: 'PATCH', headers: authHeaders, body: JSON.stringify({ status: 'approved' }) });
    const recv = await apiPost(`purchase/receive/${poId}`, {});
    return poId;
  };

  // 5. 采购收货 → QC 待检（pending），可用库存不含待检
  const po1 = await mkPo();
  const dbPool1 = new Pool({ connectionString: DB_URL });
  const pendingRows = await dbPool1.query(`SELECT "qcStatus" FROM "inventories" WHERE "sourceType" = 'purchase' AND "sourceId" = $1 AND "product" = $2 AND "removed" = false`, [po1, pid]);
  check('收货入 QC 待检（qcStatus=pending）', pendingRows.rows[0]?.qcStatus === 'pending', JSON.stringify(pendingRows.rows[0]));
  const availPending = await api(`inventory/availability?product=${pid}&warehouse=default`);
  const availPendingRow = (availPending.body.result || []).find((r) => r.product === pid);
  check('待检库存不计入可用（待检行不出现在可用查询）', availPending.status === 200 && !availPendingRow, `rows=${JSON.stringify((availPending.body.result || []).map((r) => ({ w: r.warehouse, a: r.available })))}`);
  await dbPool1.end();

  // 6. 创建检验单 → 判定通过 → 转可用
  const insp1 = await apiPost('inspection/create', { purchase: po1, product: pid, batch: 'IQ-001', quantity: 20, items: [{ name: '外观', standard: '无破损', actual: '合格' }] });
  check('检验单创建成功', insp1.status === 200 && Boolean(insp1.body?.result?._id), JSON.stringify(insp1.body?.message || ''));
  const insp1Id = insp1.body.result._id;
  const judgePassed = await apiPost(`inspection/judge/${insp1Id}`, { conclusion: 'passed', conclusionNote: '全检合格' });
  check('判定通过（status=passed）', judgePassed.status === 200 && judgePassed.body.result?.status === 'passed', JSON.stringify(judgePassed.body?.message || ''));
  const dbPool2 = new Pool({ connectionString: DB_URL });
  const passedRows = await dbPool2.query(`SELECT "qcStatus" FROM "inventories" WHERE "sourceType" = 'purchase' AND "sourceId" = $1 AND "product" = $2 AND "removed" = false`, [po1, pid]);
  check('通过后待检转可用（qcStatus=passed）', passedRows.rows[0]?.qcStatus === 'passed', JSON.stringify(passedRows.rows[0]));
  const availPassed = await api(`inventory/availability?product=${pid}&warehouse=default`);
  const availPassedRow = (availPassed.body.result || []).find((r) => r.product === pid);
  check('通过后待检计入可用（available=20）', availPassed.status === 200 && availPassedRow && Number(availPassedRow.available) === 20, `available=${availPassedRow?.available}`);
  await dbPool2.end();

  // 7. 新采购单 → 收货待检 → 判定不合格 → 拒收
  const po2 = await mkPo();
  const insp2 = await apiPost('inspection/create', { purchase: po2, product: pid, batch: 'IQ-002', quantity: 15, items: [{ name: '规格', standard: 'A 型', actual: 'B 型' }] });
  const insp2Id = insp2.body.result._id;
  const judgeFailed = await apiPost(`inspection/judge/${insp2Id}`, { conclusion: 'failed', conclusionNote: '规格不符' });
  check('判定不合格（status=failed）', judgeFailed.status === 200 && judgeFailed.body.result?.status === 'failed', JSON.stringify(judgeFailed.body?.message || ''));
  const dbPool3 = new Pool({ connectionString: DB_URL });
  const failedRows = await dbPool3.query(`SELECT "qcStatus" FROM "inventories" WHERE "sourceType" = 'purchase' AND "sourceId" = $1 AND "product" = $2 AND "removed" = false`, [po2, pid]);
  check('不合格拒收（qcStatus=failed）', failedRows.rows[0]?.qcStatus === 'failed', JSON.stringify(failedRows.rows[0]));
  const availFailed = await api(`inventory/availability?product=${pid}&warehouse=default`);
  const availFailedRow = (availFailed.body.result || []).find((r) => r.product === pid);
  check('拒收库存不计入可用（available 仍 20）', availFailed.status === 200 && availFailedRow && Number(availFailedRow.available) === 20, `available=${availFailedRow?.available}`);
  await dbPool3.end();

  // 8. 重复判定被拒
  const reJudge = await apiPost(`inspection/judge/${insp1Id}`, { conclusion: 'failed' });
  check('重复判定被拒（400）', reJudge.status === 400, `status=${reJudge.status}`);

  // 9. 回滚脚本 + 迁移重放
  sync('node', ['scripts/rollback-014-quality-inspect.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const p2 = new Pool({ connectionString: DB_URL });
  const tblGone = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='inspections' AND table_schema='public'`);
  check('回滚脚本移除 inspections 表', tblGone.rows[0].n === 0);
  const colGone = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_name='inventories' AND column_name='qcStatus'`);
  check('回滚脚本移除 qcStatus 列', colGone.rows[0].n === 0);
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const tblBack = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='inspections' AND table_schema='public'`);
  check('迁移重放恢复 inspections 表', tblBack.rows[0].n === 1);
  const colBack = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_name='inventories' AND column_name='qcStatus'`);
  check('迁移重放恢复 qcStatus 列', colBack.rows[0].n === 1);
  await p2.end();

  // 10. 浏览器：来料检验页加载
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8809'); } catch { /* ignore */ } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e?.stack || String(e)));
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('i@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/quality/inspect`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(4000);
  const pageText = await page.locator('body').innerText().catch(() => '');
  check('来料检验页加载（标题/创建检验单/检验状态机）', pageText.includes('来料检验') && pageText.includes('创建检验单') && pageText.includes('待检库存'), `${(pageText || '').slice(0, 120)} errors=${pageErrors.slice(0, 1).join(' | ')}`);

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-inspect', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
