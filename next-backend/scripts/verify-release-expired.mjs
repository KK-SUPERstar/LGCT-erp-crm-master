// B-031：CAP-GAP-007 allocation.release_expired 预留 TTL 到期释放与审计验证
// （隔离 PG 55445 + 后端 :8802 + 前端 :4029）
// 覆盖：迁移 009 reservationaudits、软预留 TTL 到期自动释放并写审计、手动释放 API、
//       取消释放写审计、审计列表 API、回滚脚本、前端释放过期入口。
// 用法（单次命令内跑完）：node scripts/verify-release-expired.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55445;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-release-expired-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8802';
const WEB = 'http://127.0.0.1:4029';
const JWT_SECRET = 'b031-release-expired-secret-0123456789';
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
  for (const port of [PG_PORT, 8802, 4029]) {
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

  // 1. 隔离 PG + 迁移 000-009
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
  check('迁移 000-009 全部应用（含 009_reservation_audit）', applied.includes('009_reservation_audit'), `versions=${applied}`);
  const auTable = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name='reservationaudits' ORDER BY ordinal_position`);
  const auCols = auTable.rows.map((r) => r.column_name);
  check('reservationaudits 表含 tenant_id/type/releasedAt', auCols.includes('tenant_id') && auCols.includes('type') && auCols.includes('releasedAt'), `cols=${auCols.join(',')}`);
  const salt = 'salt-re-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_re','释放审计管理员','a@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_re','admin_re',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "warehouses" ("_id","tenant_id","name","code","isDefault") VALUES
    ('wh_default_tenant-a-001','tenant-a-001','默认仓库',null,true)`);
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES
    ('prod_re','tenant-a-001','释放商品','RE-001',100,10)`);
  await pool.query(`INSERT INTO "inventories" ("_id","tenant_id","createdBy","product","type","quantity","warehouse","date") VALUES
    ('inv_re_100','tenant-a-001','admin_re','prod_re','in',100,'default',now())`);
  await pool.end();

  // 2. 启动后端（:8802）与前端（:4029）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8802', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4029' },
    stdio: 'inherit',
  }).pid;
  let apiReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${API}/api/health`); if (r.status < 500) { apiReady = true; break; } } catch { /* retry */ }
  }
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '4029'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'ignore',
  }).pid;
  let webReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${WEB}/login`); if (r.status < 500) { webReady = true; break; } } catch { /* retry */ }
  }
  check('隔离环境就绪（PG 55445 + 后端 :8802 + 前端 :4029）', apiReady && webReady);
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

  // 4. 软预留 TTL 1 分钟；到期后列表读取自动释放 + 写审计（expired）
  const soft = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_re', warehouse: 'default', quantity: 20, type: 'soft', ttlMinutes: 1 }) });
  check('短 TTL 软预留创建成功（20，1 分钟）', soft.status === 200, JSON.stringify(soft.body?.message || ''));
  const softId = soft.body.result._id;
  console.log('[wait] 等待 70 秒验证 TTL 到期自动释放与审计…');
  await sleep(70_000);
  const list = await api('reservation/list');
  const gone = !(list.body?.result || []).some((r) => r._id === softId);
  check('TTL 到期后列表自动释放软预留', gone, JSON.stringify((list.body?.result || []).map((r) => r.quantity)));
  const p2 = new Pool({ connectionString: DB_URL });
  const auditExpired = await p2.query(`SELECT "type","quantity","reason" FROM "reservationaudits" WHERE "reservation" = $1`, [softId]);
  check('到期释放写审计（type=expired，reason=TTL 到期自动释放）', auditExpired.rows.length === 1 && auditExpired.rows[0].type === 'expired' && auditExpired.rows[0].reason.includes('TTL'), JSON.stringify(auditExpired.rows));

  // 5. 手动释放 API：再创建一个短 TTL 软预留，立即手动释放 → 审计 cancelled
  const soft2 = await api('reservation/create', { method: 'POST', body: JSON.stringify({ product: 'prod_re', warehouse: 'default', quantity: 5, type: 'soft', ttlMinutes: 30 }) });
  check('手动释放用软预留创建（5）', soft2.status === 200);
  const soft2Id = soft2.body.result._id;
  const expireNow = await api('reservation/expire', { method: 'POST', body: JSON.stringify({}) });
  check('手动释放过期 API 执行（未到期返回 0）', expireNow.status === 200 && expireNow.body?.result?.released === 0, JSON.stringify(expireNow.body));
  const cancel = await api(`reservation/cancel/${soft2Id}`, { method: 'POST', body: JSON.stringify({ reason: '测试手动释放' }) });
  check('手动取消释放成功', cancel.status === 200, JSON.stringify(cancel.body?.message || ''));
  const auditCancel = await p2.query(`SELECT "type","reason" FROM "reservationaudits" WHERE "reservation" = $1`, [soft2Id]);
  check('手动取消写审计（type=cancelled，reason=测试手动释放）', auditCancel.rows.length === 1 && auditCancel.rows[0].type === 'cancelled' && auditCancel.rows[0].reason === '测试手动释放', JSON.stringify(auditCancel.rows));

  // 6. 审计列表 API
  const audits = await api('reservation/audits');
  const auditRows = audits.body?.result || [];
  check('审计列表返回 2 条（expired + cancelled）', audits.status === 200 && auditRows.length === 2, JSON.stringify(auditRows.map((r) => r.type)));

  // 7. 回滚脚本：reservationaudits 表移除 → 迁移重放恢复
  sync('node', ['scripts/rollback-009-reservation-audit.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const auGone = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='reservationaudits'`);
  check('回滚脚本移除 reservationaudits 表', auGone.rows[0].n === 0);
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const auBack = await p2.query(`SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='reservationaudits'`);
  check('迁移重放恢复 reservationaudits 表', auBack.rows[0].n === 1);
  await p2.end();

  // 8. 浏览器：库存预留页「释放过期预留」入口
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8802'); } catch { /* ignore */ } });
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
  const resText = await page.locator('body').innerText().catch(() => '');
  check('库存预留页含「释放过期预留」入口', resText.includes('释放过期预留'), resText.slice(0, 150));

  await browser.close();
  browser = null;

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-release-expired', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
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
