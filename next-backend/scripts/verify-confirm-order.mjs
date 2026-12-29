// B-048：CAP-GAP-024 sales.confirm_order 销售草稿→确认状态机验证（隔离 PG 55465 + 后端 :8822 + 前端 :4050）
// 覆盖：草稿建单（asDraft=true → status=draft、应收不生成）、确认守卫（价格审核未通过拒绝 400）、
//       审价通过后确认成功（draft→confirmed）、已确认幂等、非草稿建单兼容（confirmed）、
//       草稿作废兼容（B-046）、应收/统计口径排除草稿、前端建单页草稿选项与列表页确认按钮。
// 用法（单次命令内跑完）：node scripts/verify-confirm-order.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55465;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-confirm-order-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8822';
const WEB = 'http://127.0.0.1:4050';
const JWT_SECRET = 'b048-confirm-order-secret-0123456789';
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, opts = {}) {
  const res = await fetch(`${API}/api/${path}`, opts);
  let body = null;
  try { body = await res.json(); } catch { /* ignore */ }
  return { status: res.status, body };
}

function killTree(pid) {
  if (!pid) return;
  try { spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
}

try {
  // 1. 隔离 PostgreSQL（55465）
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  sync(join(PG_BIN, 'initdb.exe'), ['-D', DATA_DIR, '-U', 'postgres', '--encoding=UTF8'], { env: { ...process.env, PGPASSWORD: '' } });
  sync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-o', `-p ${PG_PORT}`, '-l', join(DATA_DIR, 'pg.log'), 'start'], { env: { ...process.env } });
  const adminPool = new Pool({ connectionString: `postgresql://postgres@127.0.0.1:${PG_PORT}/postgres`, user: 'postgres' });
  for (let i = 0; i < 60; i++) { try { await adminPool.query('SELECT 1'); break; } catch { await sleep(500); } }
  await adminPool.query('CREATE DATABASE lgct_erp_iso');
  await adminPool.end();
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const pool = new Pool({ connectionString: DB_URL });
  const applied = (await pool.query(`SELECT "version" FROM "schema_migrations" ORDER BY "version"`)).rows.map((r) => r.version);
  check('迁移 000-022 全部应用（B-048 无新迁移，status 列复用）', applied.includes('022_sale_cancel') && applied.length >= 22, `versions=${applied.slice(-2)}`);
  const salt = 'salt-co-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_co','确认管理员','e0@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_co','admin_co',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES
    ('prod_co','tenant-a-001','确认商品','CO-001',100,10)`);
  await pool.query(`INSERT INTO "clients" ("_id","tenant_id","name","phone") VALUES
    ('client_co','tenant-a-001','确认客户','13900000007')`);
  await pool.query(`INSERT INTO "inventories" ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","date") VALUES
    ('inv_co_100',false,'tenant-a-001','admin_co','prod_co','in',100,'default',now())`);
  await pool.end();

  // 2. 启动后端（:8822，用 next start 加载已构建 .next，避免 standalone server.js 拷贝失败）与前端（:4050）
  backendPid = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '8822', '-H', '127.0.0.1'], {
    cwd: BACKEND,
    env: { ...process.env, DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4050' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4050', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4050' },
    stdio: 'ignore', detached: true,
  }).pid;

  // 3. 等待后端与前端就绪并登录（先等 web，避免登录限流 429）
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`${API}/api/login`, { method: 'POST' }); if (r.status < 500) break; } catch { /* ignore */ } await sleep(1000); }
  let webReady = false;
  for (let i = 0; i < 150; i++) {
    try { const r = await fetch(`${WEB}/login`); if (r.status < 500) { webReady = true; break; } } catch { /* ignore */ }
    await sleep(1000);
  }
  const login = await (async () => {
    for (let i = 0; i < 6; i++) {
      try {
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'e0@iso.test', password: 'PassA!2026' }) });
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
  const authHeaders = { authorization: `Bearer ${login}`, 'content-type': 'application/json' };
  const apiPost = (path, body) => api(path, { method: 'POST', headers: authHeaders, body: JSON.stringify(body) });
  const apiPatch = (path, body) => api(path, { method: 'PATCH', headers: authHeaders, body: JSON.stringify(body || {}) });

  // 4. 草稿建单（asDraft=true）：status=draft、priceAuditStatus=pending、应收不生成
  const draft = await apiPost('sale/create', { client: 'client_co', items: [{ product: 'prod_co', quantity: 30, price: 20 }], asDraft: true });
  check('草稿建单成功（status=draft）', draft.status === 200 && draft.body.result.status === 'draft', JSON.stringify(draft.body?.message || ''));
  const draftId = draft.body.result._id;
  const dbPool = new Pool({ connectionString: DB_URL });
  const draftRow = await dbPool.query(`SELECT "status","priceAuditStatus","receivableStatus","paidAmount" FROM "sales" WHERE "_id" = $1`, [draftId]);
  check('草稿：priceAuditStatus=pending、应收 pending、paidAmount=0', draftRow.rows[0].priceAuditStatus === 'pending' && draftRow.rows[0].receivableStatus === 'pending' && Number(draftRow.rows[0].paidAmount) === 0, JSON.stringify(draftRow.rows[0]));
  await dbPool.end();

  // 5. 确认守卫：价格审核未通过 → 400
  const confirmEarly = await apiPatch(`sale/confirm/${draftId}`, {});
  check('未审价确认被拒（400）', confirmEarly.status === 400, `status=${confirmEarly.status} ${JSON.stringify(confirmEarly.body?.message || '')}`);

  // 6. 价格审核通过 → 确认成功（draft→confirmed）
  const auditRes = await apiPatch(`sale/priceAudit/${draftId}`, { status: 'approved' });
  check('价格审核通过（approved）', auditRes.status === 200 && auditRes.body.result.priceAuditStatus === 'approved', JSON.stringify(auditRes.body?.message || ''));
  const confirmOk = await apiPatch(`sale/confirm/${draftId}`, {});
  check('确认成功（status=confirmed）', confirmOk.status === 200 && confirmOk.body.result.status === 'confirmed', JSON.stringify(confirmOk.body?.message || ''));

  // 7. 已确认幂等
  const confirmAgain = await apiPatch(`sale/confirm/${draftId}`, {});
  check('重复确认幂等（200 已确认）', confirmAgain.status === 200, `status=${confirmAgain.status} ${JSON.stringify(confirmAgain.body?.message || '')}`);

  // 8. 非草稿建单兼容（缺省 confirmed）
  const normal = await apiPost('sale/create', { client: 'client_co', items: [{ product: 'prod_co', quantity: 10, price: 20 }] });
  check('普通建单兼容（status=confirmed）', normal.status === 200 && normal.body.result.status === 'confirmed', JSON.stringify(normal.body?.message || ''));
  const normalConfirm = await apiPatch(`sale/confirm/${normal.body.result._id}`, {});
  check('普通单确认幂等（confirmed 直接幂等）', normalConfirm.status === 200, `status=${normalConfirm.status}`);

  // 9. 草稿 + autoReceivableConfirm：应收仍 pending（草稿不生成应收）
  const draftPos = await apiPost('sale/create', { client: 'client_co', items: [{ product: 'prod_co', quantity: 5, price: 20 }], asDraft: true, autoReceivableConfirm: true });
  check('草稿+即时应收：应收仍 pending', draftPos.status === 200 && draftPos.body.result.receivableStatus === 'pending', JSON.stringify(draftPos.body?.result?.receivableStatus || ''));
  const cancelDraft = await apiPatch(`sale/cancel/${draftPos.body.result._id}`, { reason: '草稿作废测试' });
  check('草稿作废兼容（B-046 状态机）', cancelDraft.status === 200 && cancelDraft.body.result.status === 'cancelled', JSON.stringify(cancelDraft.body?.message || ''));

  // 10. 应收/统计口径排除草稿（新建一条未确认草稿验证排除）
  const draftKeep = await apiPost('sale/create', { client: 'client_co', items: [{ product: 'prod_co', quantity: 1, price: 20 }], asDraft: true });
  const receivableRes = await api('sale/receivables', { headers: authHeaders });
  const receivableIds = ((receivableRes.body?.result || [])).map((r) => r._id || r.sale || r.docId);
  const leaked = receivableIds.includes(draftKeep.body.result._id);
  check('应收台账不含草稿', receivableRes.status === 200 && !leaked, `count=${receivableRes.body?.result?.length}`);
  const analyticsRes = await api('sale/analytics', { headers: authHeaders });
  const analyticsDraft = (analyticsRes.body?.result?.sales || []).some((s) => s._id === draftKeep.body.result._id);
  check('销售统计不含草稿', analyticsRes.status === 200 && !analyticsDraft, `count=${analyticsRes.body?.result?.count}`);

  // 11. 浏览器：建单页草稿选项 + 列表页确认按钮（先建一条已审价草稿保证按钮渲染）
  const uiDraft = await apiPost('sale/create', { client: 'client_co', items: [{ product: 'prod_co', quantity: 2, price: 20 }], asDraft: true });
  await apiPatch(`sale/priceAudit/${uiDraft.body.result._id}`, { status: 'approved' });
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext();
  // 前端默认 API 指向生产 8899；种子 server_url 指向隔离后端，避免浏览器登录打到生产
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8822'); } catch { /* ignore */ } });
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  let loginOk = false;
  for (let attempt = 0; attempt < 3 && !loginOk; attempt++) {
    await page.goto(`${WEB}/login`, { waitUntil: 'load', timeout: 90_000 });
    try {
      await page.waitForSelector('#email', { timeout: 60_000 });
      await page.fill('#email', 'e0@iso.test');
      await page.fill('#password', 'PassA!2026');
      await page.getByRole('button', { name: '登录' }).click();
      await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 30_000 }).catch((e) => console.log('url after login:', page.url()));
      await sleep(3000);
      const cookies = await context.cookies();
      console.log('cookies after login:', cookies.map((c) => `${c.name}=${c.value.slice(0, 12)}…`).join(', '));
      loginOk = true;
    } catch (e) {
      console.log(`login attempt ${attempt + 1} failed: ${e.message?.slice(0, 120)} url=${page.url()}`);
      await sleep(5000);
    }
  }
  await page.goto(`${WEB}/sale/create`, { waitUntil: 'load', timeout: 90_000 });
  let draftCheckbox = 0;
  try {
    await page.waitForSelector('text=创建为草稿', { timeout: 60_000 });
    draftCheckbox = await page.getByLabel('创建为草稿').count();
  } catch (e) {
    console.log('create page diag:', (await page.locator('body').innerText().catch(() => '')).slice(0, 200).replace(/\n/g, ' | '));
  }
  check('建单页含创建草稿选项', draftCheckbox >= 1, `count=${draftCheckbox}`);
  await page.goto(`${WEB}/sale`, { waitUntil: 'load', timeout: 90_000 });
  let confirmBtn = 0;
  try {
    await page.waitForSelector('text=确认', { timeout: 60_000 });
    confirmBtn = await page.getByRole('button', { name: '确认' }).count();
  } catch (e) {
    console.log('sale list diag:', (await page.locator('body').innerText().catch(() => '')).slice(0, 300).replace(/\n/g, ' | '));
  }
  check('列表页含确认按钮（已审价草稿行）', confirmBtn >= 1, `count=${confirmBtn}`);
  await browser.close();
  browser = null;

  console.log(JSON.stringify({ ok: results.every((r) => r.ok), suite: 'erp-confirm-order', cases: results.length, failed: results.filter((r) => !r.ok).map((r) => r.name) }));
  if (!results.every((r) => r.ok)) throw new Error('verification failed');
} finally {
  if (browser) { try { await browser.close(); } catch { /* ignore */ } }
  killTree(backendPid);
  killTree(frontendPid);
  try { spawnSync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', timeout: 30_000 }); } catch { /* ignore */ }
  try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
}
