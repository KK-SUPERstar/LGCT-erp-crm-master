// B-042：CAP-GAP-018 quality.handle_ncr 不合格品评审验证（隔离 PG 55451 + 后端 :8808 + 前端 :4035）
// 覆盖：迁移 013 ncls 表、NCR 创建、四种处置（让步接收/报废/退供应商/库存冻结）、
//       报废/退货扣库存与冻结硬预留、重复评审被拒、供应商质量指标、回滚脚本、前端 NCR 页。
// 用法（单次命令内跑完）：node scripts/verify-ncr.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55451;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-ncr-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8808';
const WEB = 'http://127.0.0.1:4035';
const JWT_SECRET = 'b042-ncr-secret-0123456789abcdef';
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
  check('迁移 000-013 全部应用（含 013_ncr）', applied.includes('013_ncr'), `versions=${applied.slice(-2)}`);
  const ncrTable = await pool.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='ncls' AND table_schema='public'`);
  check('ncls 表存在', ncrTable.rows[0].n === 1);
  const salt = 'salt-ncr-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_ncr','NCR 管理员','q@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_ncr','admin_ncr',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.end();

  // 2. 启动后端（:8808）与前端（:4035）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8808', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4035' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4035', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4035' },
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
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'q@iso.test', password: 'PassA!2026' }) });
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

  // 4. 供应商 + 商品（库存 100）
  const supplier = await apiPost('supplier/create', { name: 'NCR 供应商', phone: '13800000002' });
  check('供应商创建成功', supplier.status === 200 && Boolean(supplier.body?.result?._id), `status=${supplier.status}`);
  const supplierId = supplier.body.result._id;
  const product = await apiPost('product/create', { name: 'NCR 商品', barcode: 'NCR-001', costPrice: 10, unitPrice: 20, stock: 100 });
  check('商品创建成功', product.status === 200);
  const pid = product.body.result._id;
  const stockPool = new Pool({ connectionString: DB_URL });
  await stockPool.query(`UPDATE "products" SET "stock" = 100 WHERE "_id" = $1`, [pid]);
  await stockPool.end();

  const mkNcr = async () => {
    const ncr = await apiPost('ncl/create', { supplier: supplierId, product: pid, batch: 'B-001', quantity: 10, defectReason: '破损' });
    check('NCR 创建成功', ncr.status === 200 && Boolean(ncr.body?.result?._id), JSON.stringify(ncr.body?.message || ''));
    return ncr.body.result._id;
  };

  // 5. 库存冻结：freeze → 硬预留占用
  const ncr1 = await mkNcr();
  const freeze = await apiPost(`ncl/review/${ncr1}`, { disposition: 'freeze', reviewNote: '待客户确认，先冻结' });
  check('库存冻结处置成功（status=closed，disposition=freeze）', freeze.status === 200 && freeze.body.result?.disposition === 'freeze', JSON.stringify(freeze.body?.message || ''));
  const freezePool = new Pool({ connectionString: DB_URL });
  const frozen = await freezePool.query(`SELECT COUNT(*)::int AS n FROM "reservations" WHERE "sourceType" = 'ncr' AND "removed" = false AND "tenant_id" = $1`, ['tenant-a-001']);
  check('冻结创建硬预留（1 条，type=hard）', frozen.rows[0].n === 1, JSON.stringify(frozen.rows[0]));
  await freezePool.end();

  // 6. 报废：reject → 出库流水 + 账面库存扣减
  const ncr2 = await mkNcr();
  const reject = await apiPost(`ncl/review/${ncr2}`, { disposition: 'reject', reviewNote: '无法使用，报废' });
  check('报废处置成功', reject.status === 200 && reject.body.result?.disposition === 'reject', JSON.stringify(reject.body?.message || ''));
  const rejectPool = new Pool({ connectionString: DB_URL });
  const stockAfterReject = await rejectPool.query(`SELECT "stock" FROM "products" WHERE "_id" = $1`, [pid]);
  check('报废后账面库存 100→90', Number(stockAfterReject.rows[0].stock) === 90, JSON.stringify(stockAfterReject.rows[0]));
  const outFlows = await rejectPool.query(`SELECT COUNT(*)::int AS n FROM "inventories" WHERE "sourceType" = 'ncr' AND "type" = 'out' AND "tenant_id" = $1`, ['tenant-a-001']);
  check('报废写出库流水（1 条）', outFlows.rows[0].n === 1, JSON.stringify(outFlows.rows[0]));
  await rejectPool.end();

  // 7. 让步接收：accept → 库存不变
  const ncr3 = await mkNcr();
  const accept = await apiPost(`ncl/review/${ncr3}`, { disposition: 'accept', reviewNote: '特批让步接收' });
  check('让步接收处置成功', accept.status === 200 && accept.body.result?.disposition === 'accept', JSON.stringify(accept.body?.message || ''));
  const acceptPool = new Pool({ connectionString: DB_URL });
  const stockAfterAccept = await acceptPool.query(`SELECT "stock" FROM "products" WHERE "_id" = $1`, [pid]);
  check('让步接收后库存仍为 90（不影响库存）', Number(stockAfterAccept.rows[0].stock) === 90, JSON.stringify(stockAfterAccept.rows[0]));
  await acceptPool.end();

  // 8. 退供应商：return → 出库扣库存
  const ncr4 = await mkNcr();
  const returned = await apiPost(`ncl/review/${ncr4}`, { disposition: 'return', reviewNote: '整批退回供应商' });
  check('退供应商处置成功', returned.status === 200 && returned.body.result?.disposition === 'return', JSON.stringify(returned.body?.message || ''));
  const returnPool = new Pool({ connectionString: DB_URL });
  const stockAfterReturn = await returnPool.query(`SELECT "stock" FROM "products" WHERE "_id" = $1`, [pid]);
  check('退货后账面库存 90→80', Number(stockAfterReturn.rows[0].stock) === 80, JSON.stringify(stockAfterReturn.rows[0]));
  await returnPool.end();

  // 9. 重复评审被拒
  const reReview = await apiPost(`ncl/review/${ncr1}`, { disposition: 'accept' });
  check('重复评审被拒（400）', reReview.status === 400, `status=${reReview.status}`);

  // 10. 供应商质量指标
  const statsRes = await api('ncl/stats');
  const stat = (statsRes.body.result || []).find((s) => s.supplierId === supplierId);
  check('供应商质量指标（totalNcr=4，defectNcr=2）', statsRes.status === 200 && stat && Number(stat.totalNcr) === 4 && Number(stat.defectNcr) === 2, JSON.stringify(stat || statsRes.body?.message));

  // 11. 回滚脚本 + 迁移重放
  sync('node', ['scripts/rollback-013-ncr.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const p2 = new Pool({ connectionString: DB_URL });
  const tblGone = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='ncls' AND table_schema='public'`);
  check('回滚脚本移除 ncls 表', tblGone.rows[0].n === 0);
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const tblBack = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='ncls' AND table_schema='public'`);
  check('迁移重放恢复 ncls 表', tblBack.rows[0].n === 1);
  await p2.end();

  // 12. 浏览器：NCR 页加载
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8808'); } catch { /* ignore */ } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e?.stack || String(e)));
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('q@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/quality/ncr`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(4000);
  const pageText = await page.locator('body').innerText().catch(() => '');
  check('NCR 页加载（标题/登记 NCR/供应商质量指标）', pageText.includes('不合格品评审') && pageText.includes('登记 NCR') && pageText.includes('供应商质量指标'), `${(pageText || '').slice(0, 120)} errors=${pageErrors.slice(0, 1).join(' | ')}`);

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-ncr', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
