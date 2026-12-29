// B-047：CAP-GAP-023 sales.check_credit 客户账期与信用审批验证（隔离 PG 55455 + 后端 :8812 + 前端 :4039）
// 覆盖：迁移 016 creditapprovals 表 + sales.dueDate 列、客户账期字段、信用 API 返回账期、
//       额度内建单（dueDate 按账期计算）、超额度拒绝（400）、信用特批放行（写审批记录）、
//       无理由特批被拒、审批记录列表、回滚脚本、前端客户页账期与销售建单页信用特批。
// 用法（单次命令内跑完）：node scripts/verify-credit-terms.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55455;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-credit-terms-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8812';
const WEB = 'http://127.0.0.1:4039';
const JWT_SECRET = 'b047-credit-terms-secret-0123456789';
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
  check('迁移 000-016 全部应用（含 016_credit_terms）', applied.includes('016_credit_terms'), `versions=${applied.slice(-2)}`);
  const salt = 'salt-as-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_ct','账期管理员','a3@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_ct','admin_ct',$1,$2,'[]'::jsonb)`, [salt, hash]);
  const colCheck = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'sales' AND column_name = 'dueDate'`);
  check('sales 含 dueDate 列', (colCheck.rows || []).length === 1);
  const tableCheck = (await pool.query(`SELECT to_regclass('creditapprovals') AS t`)).rows[0].t;
  check('creditapprovals 表存在', Boolean(tableCheck));
  await pool.end();

  // 2. 启动后端（:8812）与前端（:4039）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8812', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4039' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4039', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4039' },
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
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a3@iso.test', password: 'PassA!2026' }) });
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

  // 4. 客户（信用额度 100，账期 15 天）
  const client = await apiPost('client/create', { name: '账期客户', phone: '13900000002', creditLimit: 100, creditDays: 15 });
  check('客户创建成功（含信用额度/账期）', client.status === 200 && Boolean(client.body?.result?._id), `status=${client.status}`);
  const clientId = client.body.result._id;
  const creditInfo = await api(`client/credit/${clientId}`);
  check('信用 API 返回账期（creditDays=15）', creditInfo.status === 200 && Number(creditInfo.body?.result?.creditDays) === 15, JSON.stringify(creditInfo.body?.result));
  const product = await apiPost('product/create', { name: '账期商品', barcode: 'CT-001', costPrice: 10, unitPrice: 20 });
  check('商品创建成功', product.status === 200);
  const pid = product.body.result._id;
  const seedPool = new Pool({ connectionString: DB_URL });
  await seedPool.query(`UPDATE "products" SET "stock" = 100 WHERE "_id" = $1`, [pid]);
  await seedPool.end();

  // 5. 额度内建单（50）：成功，dueDate = date + 15 天
  const saleDate = '2026-01-01T00:00:00.000Z';
  const sale1 = await apiPost('sale/create', { client: clientId, items: [{ product: pid, quantity: 2, price: 25 }], date: saleDate });
  check('额度内建单成功（50 ≤ 100）', sale1.status === 200 && Boolean(sale1.body?.result?._id), JSON.stringify(sale1.body?.message || ''));
  const dueDate1 = new Date(saleDate).getTime() + 15 * 86400000;
  const dbPool1 = new Pool({ connectionString: DB_URL });
  const dueRow = await dbPool1.query(`SELECT "dueDate" FROM "sales" WHERE "_id" = $1`, [sale1.body.result._id]);
  const dueMs = dueRow.rows[0]?.dueDate ? new Date(dueRow.rows[0].dueDate).getTime() : 0;
  check('dueDate 按账期计算（date+15 天）', Math.abs(dueMs - dueDate1) < 60000, `dueDate=${dueRow.rows[0]?.dueDate}`);
  await dbPool1.end();

  // 6. 超额度建单（60 + 已用 50 = 110 > 100）→ 400
  const saleOver = await apiPost('sale/create', { client: clientId, items: [{ product: pid, quantity: 3, price: 20 }] });
  check('超额度建单被拒（400）', saleOver.status === 400, `status=${saleOver.status} ${JSON.stringify(saleOver.body?.message || '')}`);

  // 7. 超额度但无理由特批 → 400
  const saleNoReason = await apiPost('sale/create', { client: clientId, items: [{ product: pid, quantity: 3, price: 20 }], creditApproved: true });
  check('无理由特批被拒（400）', saleNoReason.status === 400, `status=${saleNoReason.status}`);

  // 8. 超额度带理由特批 → 200，写审批记录
  const saleApproved = await apiPost('sale/create', {
    client: clientId, items: [{ product: pid, quantity: 3, price: 20 }],
    creditApproved: true, creditApprovalReason: '客户回款记录良好，特批放行',
  });
  check('信用特批放行（200）', saleApproved.status === 200, JSON.stringify(saleApproved.body?.message || ''));
  const dbPool2 = new Pool({ connectionString: DB_URL });
  const apprRows = await dbPool2.query(`SELECT "amount","usedAmount","creditLimit","reason","status","approver" FROM "creditapprovals" WHERE "sale" = $1 AND "removed" = false`, [saleApproved.body.result._id]);
  check('特批写审批记录（amount=60，used=50，额度=100，理由留痕）',
    apprRows.rows.length === 1 && Number(apprRows.rows[0].amount) === 60 && Number(apprRows.rows[0].usedAmount) === 50
      && Number(apprRows.rows[0].creditLimit) === 100 && apprRows.rows[0].reason === '客户回款记录良好，特批放行' && apprRows.rows[0].status === 'approved',
    JSON.stringify(apprRows.rows));
  await dbPool2.end();

  // 9. 审批记录列表 API
  const apprList = await api('creditapproval/list');
  const listRows = apprList.body?.result || [];
  check('审批记录列表返回 1 条', apprList.status === 200 && listRows.length === 1 && listRows[0].saleNumber && listRows[0].clientName === '账期客户', JSON.stringify(listRows.map((r) => r.saleNumber)));

  // 10. 回滚脚本：移除 creditapprovals 表与 sales.dueDate 列；迁移重放恢复
  sync('node', ['scripts/rollback-016-credit-terms.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const rbPool = new Pool({ connectionString: DB_URL });
  const rbTable = (await rbPool.query(`SELECT to_regclass('creditapprovals') AS t`)).rows[0].t;
  const rbCol = (await rbPool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'sales' AND column_name = 'dueDate'`)).rows.length;
  check('回滚脚本移除 creditapprovals 表与 sales.dueDate 列', !rbTable && rbCol === 0, `table=${rbTable} col=${rbCol}`);
  await rbPool.end();
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const rpPool = new Pool({ connectionString: DB_URL });
  const rpTable = (await rpPool.query(`SELECT to_regclass('creditapprovals') AS t`)).rows[0].t;
  const rpCol = (await rpPool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'sales' AND column_name = 'dueDate'`)).rows.length;
  check('迁移重放恢复 creditapprovals 表与 sales.dueDate 列', Boolean(rpTable) && rpCol === 1);
  await rpPool.end();

  // 11. 浏览器：客户页账期列 + 销售建单页信用特批
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8812'); } catch { /* ignore */ } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e?.stack || String(e)));
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('a3@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/customer`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(3000);
  const custText = await page.locator('body').innerText().catch(() => '');
  check('客户页含账期列', (custText || '').includes('账期'), `errors=${pageErrors.slice(0, 1).join(' | ')}`);
  await page.goto(`${WEB}/sale/create`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(3000);
  const saleText = await page.locator('body').innerText().catch(() => '');
  check('销售建单页含信用特批选项', (saleText || '').includes('信用特批'), `errors=${pageErrors.slice(0, 1).join(' | ')}`);

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-credit-terms', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
