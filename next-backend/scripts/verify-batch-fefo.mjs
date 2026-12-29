// B-028：CAP-GAP-004 allocation.pick_fefo 效期批次拣货验证（隔离 PG 55443 + 后端 :8800 + 前端 :4027）
// 覆盖：迁移 007 inventories.batch/expiryDate、FEFO 拣货 API（效期优先选批、禁止过期批次出库）、
//       批次入库带 batch/expiryDate、回滚脚本、前端效期拣货页。
// 用法（单次命令内跑完）：node scripts/verify-batch-fefo.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55443;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-batch-fefo-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8800';
const WEB = 'http://127.0.0.1:4027';
const JWT_SECRET = 'b028-batch-fefo-secret-0123456789';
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
  for (const port of [PG_PORT, 8800, 4027]) {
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

  // 1. 隔离 PG + 迁移 000-007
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
  check('迁移 000-007 全部应用（含 007_batch_fefo）', applied.includes('007_batch_fefo'), `versions=${applied}`);
  const cols = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name='inventories' AND column_name IN ('batch','expiryDate')`);
  check('inventories 含 batch + expiryDate 列', cols.rows.length === 2, `cols=${cols.rows.map((r) => r.column_name).join(',')}`);
  const salt = 'salt-bf-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_bf','效期拣货管理员','a@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_bf','admin_bf',$1,$2,'[]'::jsonb)`, [salt, hash]);
  // 基础数据：商品 + 华东仓 + 四个批次（含一个过期批次）
  await pool.query(`INSERT INTO "warehouses" ("_id","tenant_id","name","code","isDefault") VALUES
    ('wh_a001','tenant-a-001','华东一号仓','WH-EAST-01',false),
    ('wh_default_tenant-a-001','tenant-a-001','默认仓库',null,true)`);
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES
    ('prod_bf','tenant-a-001','效期商品','BF-001',0,10)`);
  await pool.query(`INSERT INTO "inventories" ("_id","tenant_id","createdBy","product","type","quantity","warehouse","batch","expiryDate","date") VALUES
    ('inv_bf_a','tenant-a-001','admin_bf','prod_bf','in',30,'wh_a001','BATCH-A',now() + interval '2 days',now()),
    ('inv_bf_b','tenant-a-001','admin_bf','prod_bf','in',20,'wh_a001','BATCH-B',now() + interval '10 days',now()),
    ('inv_bf_c','tenant-a-001','admin_bf','prod_bf','in',50,'wh_a001','BATCH-C',NULL,now()),
    ('inv_bf_d','tenant-a-001','admin_bf','prod_bf','in',999,'wh_a001','BATCH-EXPIRED',now() - interval '1 day',now())`);
  await pool.end();

  // 2. 启动后端（:8800）与前端（:4027）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8800', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4027' },
    stdio: 'inherit',
  }).pid;
  let apiReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${API}/api/health`); if (r.status < 500) { apiReady = true; break; } } catch { /* retry */ }
  }
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '4027'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'ignore',
  }).pid;
  let webReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${WEB}/login`); if (r.status < 500) { webReady = true; break; } } catch { /* retry */ }
  }
  check('隔离环境就绪（PG 55443 + 后端 :8800 + 前端 :4027）', apiReady && webReady);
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

  // 4. FEFO 拣货：40 → BATCH-A 30 + BATCH-B 10（效期优先；过期批次排除）
  const pick40 = await api(`inventory/fefo?product=prod_bf&warehouse=wh_a001&quantity=40`);
  const plan40 = pick40.body?.result?.plan || [];
  const seq40 = plan40.map((p) => p.batch).join(',');
  check('FEFO 拣货 40：BATCH-A 30 + BATCH-B 10（效期优先）', pick40.status === 200 && seq40 === 'BATCH-A,BATCH-B'
    && Math.abs(Number(plan40[0].quantity) - 30) < 0.01 && Math.abs(Number(plan40[1].quantity) - 10) < 0.01, JSON.stringify(plan40));
  check('过期批次 BATCH-EXPIRED 被排除', !seq40.includes('BATCH-EXPIRED'), `seq=${seq40}`);

  // 5. FEFO 拣货：60 → A 30 + B 20 + C 10（无批次效期排最后）
  const pick60 = await api(`inventory/fefo?product=prod_bf&warehouse=wh_a001&quantity=60`);
  const plan60 = pick60.body?.result?.plan || [];
  const seq60 = plan60.map((p) => p.batch).join(',');
  check('FEFO 拣货 60：A + B + C（无批次效期排最后）', pick60.status === 200 && seq60 === 'BATCH-A,BATCH-B,BATCH-C', `seq=${seq60}`);

  // 6. 超量拣货被拒（非过期可用 100 < 1000，禁止过期批次出库）
  const pickBig = await api(`inventory/fefo?product=prod_bf&warehouse=wh_a001&quantity=1000`);
  check('超可用量拣货被拒（400，禁止过期批次出库）', pickBig.status === 400, `status=${pickBig.status} ${JSON.stringify(pickBig.body?.message || '')}`);

  // 7. 批次入库 API：inventory/create 带 batch/expiryDate 落库
  const invBatch = await api('inventory/create', { method: 'POST', body: JSON.stringify({ product: 'prod_bf', type: 'in', quantity: 5, warehouse: 'wh_a001', batch: 'BATCH-NEW', expiryDate: '2027-01-15T00:00:00Z' }) });
  check('批次入库（batch + expiryDate）成功', invBatch.status === 200, JSON.stringify(invBatch.body?.message || ''));
  const p2 = new Pool({ connectionString: DB_URL });
  const batchRow = await p2.query(`SELECT "batch","expiryDate" FROM "inventories" WHERE "batch" = 'BATCH-NEW'`);
  check('批次入库落库 batch/expiryDate', batchRow.rows.length === 1 && batchRow.rows[0].batch === 'BATCH-NEW' && Boolean(batchRow.rows[0].expiryDate), JSON.stringify(batchRow.rows[0]));
  const pick5 = await api(`inventory/fefo?product=prod_bf&warehouse=wh_a001&quantity=5`);
  const plan5 = pick5.body?.result?.plan || [];
  check('新批次按效期参与 FEFO（最早效期优先）', plan5.length > 0 && plan5[0].batch === 'BATCH-A', JSON.stringify(plan5));

  // 8. 回滚脚本：batch/expiryDate 列移除 → 迁移重放恢复
  sync('node', ['scripts/rollback-007-batch-fefo.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const colsGone = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_name='inventories' AND column_name IN ('batch','expiryDate')`);
  check('回滚脚本移除 batch/expiryDate 列', colsGone.rows[0].n === 0);
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const colsBack = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_name='inventories' AND column_name IN ('batch','expiryDate')`);
  check('迁移重放恢复 batch/expiryDate 列', colsBack.rows[0].n === 2);
  await p2.end();

  // 9. 浏览器：效期拣货页
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8800'); } catch { /* ignore */ } });
  const page = await context.newPage();
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('a@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/inventory/fefo`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(1500);
  const fefoText = await page.locator('body').innerText().catch(() => '');
  check('效期拣货页加载（标题/FEFO 按钮/效期说明）', fefoText.includes('效期拣货') && fefoText.includes('生成 FEFO 拣货计划') && fefoText.includes('过期批次'), fefoText.slice(0, 150));

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-batch-fefo', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
