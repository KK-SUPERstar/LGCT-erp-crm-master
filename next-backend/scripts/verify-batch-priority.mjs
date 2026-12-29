// B-027：CAP-GAP-003 allocation.pick_by_batch_priority 批次优先级拣选验证（隔离 PG 55457 + 后端 :8814 + 前端 :4041）
// 覆盖：迁移 017 priority/batchStatus 列、批次优先级拣选 API（优先级降序 → 仅 available → 效期）、
//       非 available 批次不参与、优先级排序生效、不足被拒、回滚脚本、前端批次优先级拣货页。
// 用法（单次命令内跑完）：node scripts/verify-batch-priority.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55457;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-batch-priority-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8814';
const WEB = 'http://127.0.0.1:4041';
const JWT_SECRET = 'b027-batch-priority-secret-0123456789ab';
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
  check('迁移 000-017 全部应用（含 017_batch_priority）', applied.includes('017_batch_priority'), `versions=${applied.slice(-2)}`);
  const colCheck = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'inventories' AND column_name IN ('priority','batchStatus')`);
  check('inventories 含 priority 与 batchStatus 列', (colCheck.rows || []).length === 2, JSON.stringify(colCheck.rows));
  const salt = 'salt-bp-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_bp','批次优先级管理员','a5@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_bp','admin_bp',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES
    ('prod_bp','tenant-a-001','批次优先级商品','BP-001',100,10)`);
  // 批次流水：低优先级 40（available）、高优先级 30（available）、冻结批次 50（blocked 不参与）
  await pool.query(`INSERT INTO "inventories" ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","batch","priority","batchStatus","date") VALUES
    ('inv_bp_low',false,'tenant-a-001','admin_bp','prod_bp','in',40,'default','B-LOW',1,'available',now()),
    ('inv_bp_high',false,'tenant-a-001','admin_bp','prod_bp','in',30,'default','B-HIGH',9,'available',now()),
    ('inv_bp_blocked',false,'tenant-a-001','admin_bp','prod_bp','in',50,'default','B-BLOCKED',99,'blocked',now())`);
  await pool.end();

  // 2. 启动后端（:8814）与前端（:4041）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8814', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4041' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4041', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4041' },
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
        const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a5@iso.test', password: 'PassA!2026' }) });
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

  // 4. 批次优先级拣选 70：仅 available（40+30=70），高优先级先
  const pick1 = await api(`inventory/batch-pick?product=prod_bp&warehouse=default&quantity=70`);
  const plan1 = pick1.body?.result?.plan || [];
  check('批次优先级拣选成功（plan 2 批）', pick1.status === 200 && plan1.length === 2, JSON.stringify(pick1.body?.message || ''));
  check('高优先级批次先拣（B-HIGH 30 在前）', plan1[0]?.batch === 'B-HIGH' && Number(plan1[0]?.quantity) === 30, JSON.stringify(plan1[0]));
  check('低优先级批次随后（B-LOW 40）', plan1[1]?.batch === 'B-LOW' && Number(plan1[1]?.quantity) === 40, JSON.stringify(plan1[1]));
  check('冻结批次不参与（B-BLOCKED 不在 plan）', !plan1.some((p) => p.batch === 'B-BLOCKED'), JSON.stringify(plan1.map((p) => p.batch)));
  check('可用合计 70（40+30，blocked 50 不计）', Number(pick1.body?.result?.totalAvailable) === 70, JSON.stringify(pick1.body?.result?.totalAvailable));

  // 5. 超出可用被拒（71 > 70）
  const pick2 = await api(`inventory/batch-pick?product=prod_bp&warehouse=default&quantity=71`);
  check('超出可用批次被拒（400）', pick2.status === 400, `status=${pick2.status} ${JSON.stringify(pick2.body?.message || '')}`);

  // 6. 批次不足参数校验
  const pick3 = await api(`inventory/batch-pick?product=prod_bp&warehouse=default&quantity=0`);
  check('数量为 0 被拒（400）', pick3.status === 400, `status=${pick3.status}`);

  // 7. 回滚脚本：移除 priority/batchStatus 列与索引；迁移重放恢复
  sync('node', ['scripts/rollback-017-batch-priority.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const rbPool = new Pool({ connectionString: DB_URL });
  const rbCols = await rbPool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'inventories' AND column_name IN ('priority','batchStatus')`);
  check('回滚脚本移除 priority 与 batchStatus 列', (rbCols.rows || []).length === 0, JSON.stringify(rbCols.rows));
  await rbPool.end();
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const rpPool = new Pool({ connectionString: DB_URL });
  const rpCols = await rpPool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'inventories' AND column_name IN ('priority','batchStatus')`);
  check('迁移重放恢复 priority 与 batchStatus 列', (rpCols.rows || []).length === 2);
  await rpPool.end();

  // 8. 浏览器：批次优先级拣货页
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8814'); } catch { /* ignore */ } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e?.stack || String(e)));
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('a5@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/inventory/batch-pick`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(3000);
  const pageText = await page.locator('body').innerText().catch(() => '');
  check('批次优先级拣货页加载（标题/生成计划）', (pageText || '').includes('批次优先级') && (pageText || '').includes('生成批次优先级拣货计划'), `errors=${pageErrors.slice(0, 1).join(' | ')}`);

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-batch-priority', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
