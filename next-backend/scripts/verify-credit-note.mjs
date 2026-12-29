// B-044：CAP-GAP-020 returns.credit_note 贷项凭证验证（隔离 PG 55453 + 后端 :8810 + 前端 :4037）
// 覆盖：迁移 015 creditnotes 表、销售退货财务确认生成贷项凭证（按行反冲收入/销项税/成本）、
//       反冲金额为负、销项税按税率计算、重复确认幂等、作废、回滚脚本、前端贷项凭证页。
// 用法（单次命令内跑完）：node scripts/verify-credit-note.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55453;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-credit-note-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8810';
const WEB = 'http://127.0.0.1:4037';
const JWT_SECRET = 'b044-credit-note-secret-0123456789ab';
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
  check('迁移 000-015 全部应用（含 015_credit_note）', applied.includes('015_credit_note'), `versions=${applied.slice(-2)}`);
  const cnTable = await pool.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='creditnotes' AND table_schema='public'`);
  check('creditnotes 表存在', cnTable.rows[0].n === 1);
  const salt = 'salt-cn-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_cn','贷项管理员','c@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_cn','admin_cn',$1,$2,'[]'::jsonb)`, [salt, hash]);
  // 税率设置（全局 settings，JSONB 数值）
  await pool.query(`INSERT INTO "settings" ("_id","settingKey","settingValue") VALUES ('setting_tax_rate','tax_rate','13')`);
  await pool.end();

  // 2. 启动后端（:8810）与前端（:4037）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8810', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4037' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4037', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4037' },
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
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'c@iso.test', password: 'PassA!2026' }) });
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

  // 4. 客户 + 商品 + 销售单（10 × 10 = 100）
  const client = await apiPost('client/create', { name: '贷项客户', phone: '13900000000' });
  check('客户创建成功', client.status === 200 && Boolean(client.body?.result?._id), `status=${client.status}`);
  const clientId = client.body.result._id;
  const product = await apiPost('product/create', { name: '贷项商品', barcode: 'CN-001', costPrice: 8, unitPrice: 20 });
  check('商品创建成功', product.status === 200);
  const pid = product.body.result._id;
  const stockPool = new Pool({ connectionString: DB_URL });
  await stockPool.query(`UPDATE "products" SET "stock" = 100 WHERE "_id" = $1`, [pid]);
  await stockPool.end();
  const sale = await apiPost('sale/create', { client: clientId, items: [{ product: pid, quantity: 10, price: 10 }], autoReceivableConfirm: true });
  check('销售单创建成功', sale.status === 200 && Boolean(sale.body?.result?._id), JSON.stringify(sale.body?.message || ''));
  const saleId = sale.body.result._id;

  // 5. 销售退货（2 件 × 10 = 20）→ 财务确认 → 生成贷项凭证
  const ret = await apiPost('salesreturn/create', { client: clientId, sale: saleId, items: [{ product: pid, quantity: 2, price: 10 }], reason: '质量问题退货' });
  check('销售退货创建成功', ret.status === 200 && Boolean(ret.body?.result?._id), JSON.stringify(ret.body?.message || ''));
  const retId = ret.body.result._id;
  const finance = await apiPost(`salesreturn/finance/${retId}`, { status: 'confirmed', note: '同意退货' });
  check('退货财务确认成功', finance.status === 200, JSON.stringify(finance.body?.message || ''));

  // 6. 贷项凭证生成：反冲收入 -20、销项税 -2.6（13%）、成本 -16（2×8）
  const dbPool = new Pool({ connectionString: DB_URL });
  const cnRow = await dbPool.query(`SELECT * FROM "creditnotes" WHERE "return" = $1 AND "tenant_id" = $2`, [retId, 'tenant-a-001']);
  check('贷项凭证生成（1 条）', cnRow.rows.length === 1, JSON.stringify(cnRow.rows[0]?.number || ''));
  const cn = cnRow.rows[0];
  check('贷项凭证单号（CN-00001）', String(cn.number || '').startsWith('CN-'), JSON.stringify(cn.number));
  check('反冲收入 -20', Number(cn.totalAmount) === -20, `totalAmount=${cn.totalAmount}`);
  check('销项税 -2.6（13% × 20）', Number(cn.taxAmount) === -2.6, `taxAmount=${cn.taxAmount}`);
  check('反冲成本 -16（2 × 8）', Number(cn.costAmount) === -16, `costAmount=${cn.costAmount}`);
  const cnItem = (cn.items || [])[0];
  check('行级反冲（amount=-20, taxAmount=-2.6, costAmount=-16）', cnItem && Number(cnItem.amount) === -20 && Number(cnItem.taxAmount) === -2.6 && Number(cnItem.costAmount) === -16, JSON.stringify(cnItem || ''));
  const saleRow = await dbPool.query(`SELECT "returnDeducted" FROM "sales" WHERE "_id" = $1`, [saleId]);
  check('销售单 returnDeducted=20', Number(saleRow.rows[0].returnDeducted) === 20, JSON.stringify(saleRow.rows[0]));
  await dbPool.end();

  // 7. 重复确认幂等（不生成第二张贷项凭证）
  const finance2 = await apiPost(`salesreturn/finance/${retId}`, { status: 'confirmed', note: '重复确认' });
  check('重复确认幂等（200 提示已处理）', finance2.status === 200, JSON.stringify(finance2.body?.message || ''));
  const dbPool2 = new Pool({ connectionString: DB_URL });
  const cnCount = await dbPool2.query(`SELECT COUNT(*)::int AS n FROM "creditnotes" WHERE "return" = $1 AND "tenant_id" = $2`, [retId, 'tenant-a-001']);
  check('重复确认不生成第二张贷项凭证', cnCount.rows[0].n === 1, JSON.stringify(cnCount.rows[0]));
  await dbPool2.end();

  // 8. 作废贷项凭证
  const voidRes = await apiPost(`creditnote/void/${cn._id}`, {});
  check('贷项凭证作废成功', voidRes.status === 200 && voidRes.body.result?.status === 'void', JSON.stringify(voidRes.body?.message || ''));

  // 9. 贷项凭证列表 API
  const listRes = await api('creditnote/list');
  check('贷项凭证列表返回 1 条（status=void）', listRes.status === 200 && listRes.body.result?.length === 1 && listRes.body.result[0].status === 'void', JSON.stringify(listRes.body?.message || ''));

  // 10. 回滚脚本 + 迁移重放
  sync('node', ['scripts/rollback-015-credit-note.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const p2 = new Pool({ connectionString: DB_URL });
  const tblGone = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='creditnotes' AND table_schema='public'`);
  check('回滚脚本移除 creditnotes 表', tblGone.rows[0].n === 0);
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const tblBack = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='creditnotes' AND table_schema='public'`);
  check('迁移重放恢复 creditnotes 表', tblBack.rows[0].n === 1);
  await p2.end();

  // 11. 浏览器：贷项凭证页加载
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8810'); } catch { /* ignore */ } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e?.stack || String(e)));
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('c@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/credit-note`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(4000);
  const pageText = await page.locator('body').innerText().catch(() => '');
  check('贷项凭证页加载（标题/反冲说明/作废）', pageText.includes('贷项凭证') && pageText.includes('反冲') && pageText.includes('销项税'), `${(pageText || '').slice(0, 120)} errors=${pageErrors.slice(0, 1).join(' | ')}`);

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-credit-note', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
