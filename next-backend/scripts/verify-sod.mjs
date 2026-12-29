// B-050：CAP-GAP-026 security.check_sod 职责分离策略矩阵验证（隔离 PG 55467 + 后端 :8824 + 前端 :4052）
// 覆盖：SoD 注册表统一强制——创建人自审被拒（403）、其他审核人通过、owner 豁免、
//       销售价格审核/应收确认/采购审核/审批中心 decide 四类动作、策略查询（securityPolicy）。
// 用法（单次命令内跑完）：node scripts/verify-sod.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55467;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-sod-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8824';
const WEB = 'http://127.0.0.1:4052';
const JWT_SECRET = 'b050-sod-secret-0123456789abcdef';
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

async function loginAs(email, password) {
  const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0].replace(/^erp_token=/, '');
  return { authorization: `Bearer ${cookie}`, 'content-type': 'application/json' };
}

try {
  // 1. 隔离 PostgreSQL（55467）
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
  check('迁移 000-022 全部应用（B-050 无新迁移）', applied.includes('022_sale_cancel') && applied.length >= 22, `versions=${applied.slice(-2)}`);
  const mk = async (id, name, email, role, perms) => {
    const salt = `salt-${id}-1234`;
    const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
    const mode = perms ? perms.mode : null;
    const list = perms ? JSON.stringify(perms.list) : null;
    await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id","permissionMode","permissions") VALUES ($1,$2,$3,$4,true,'tenant-a-001',$5,$6::jsonb)`, [id, name, email, role, mode, list]);
    await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES ('${id}_pw','${id}',$1,$2,'[]'::jsonb)`, [salt, hash]);
  };
  await mk('admin_creator', '创建人', 'creator@iso.test', 'business', { mode: 'custom', list: ['sale', 'purchase', 'customer', 'product', 'inventory'] });
  await mk('admin_finance', '财务审核', 'finance@iso.test', 'finance');
  await mk('admin_owner', '老板', 'owner@iso.test', 'owner');
  await pool.query(`INSERT INTO "products" ("_id","tenant_id","name","barcode","stock","costPrice") VALUES
    ('prod_sod','tenant-a-001','SoD商品','SOD-001',100,10)`);
  await pool.query(`INSERT INTO "clients" ("_id","tenant_id","name","phone") VALUES
    ('client_sod','tenant-a-001','SoD客户','13900000009')`);
  await pool.query(`INSERT INTO "suppliers" ("_id","tenant_id","name","phone") VALUES
    ('sup_sod','tenant-a-001','SoD供应商','13900000010')`);
  await pool.query(`INSERT INTO "inventories" ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","date") VALUES
    ('inv_sod_100',false,'tenant-a-001','admin_creator','prod_sod','in',100,'default',now())`);
  await pool.end();

  // 2. 启动后端（:8824）与前端（:4052）
  backendPid = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '8824', '-H', '127.0.0.1'], {
    cwd: BACKEND,
    env: { ...process.env, DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4052' },
    stdio: 'ignore', detached: true,
  }).pid;
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '-p', '4052', '-H', '127.0.0.1'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', PORT: '4052' },
    stdio: 'ignore', detached: true,
  }).pid;

  // 3. 等待就绪并登录三个账号
  for (let i = 0; i < 150; i++) { try { const r = await fetch(`${API}/api/login`, { method: 'POST' }); if (r.status < 500) break; } catch { /* ignore */ } await sleep(1000); }
  const creator = await (async () => { for (let i = 0; i < 6; i++) { try { const h = await loginAs('creator@iso.test', 'PassA!2026'); const probe = await api('sale/list', { headers: h, method: 'GET' }); if (probe.status === 200) return h; } catch { /* ignore */ } await sleep(3000); } return null; })();
  const finance = await (async () => { for (let i = 0; i < 6; i++) { try { const h = await loginAs('finance@iso.test', 'PassA!2026'); const probe = await api('sale/list', { headers: h, method: 'GET' }); if (probe.status === 200) return h; } catch { /* ignore */ } await sleep(3000); } return null; })();
  const owner = await (async () => { for (let i = 0; i < 6; i++) { try { return await loginAs('owner@iso.test', 'PassA!2026'); } catch { /* ignore */ } await sleep(3000); } return null; })();
  check('三角色登录成功', Boolean(creator && finance && owner));

  const apiPost = (h, path, body) => api(path, { method: 'POST', headers: h, body: JSON.stringify(body) });
  const apiPatch = (h, path, body) => api(path, { method: 'PATCH', headers: h, body: JSON.stringify(body || {}) });

  // 4. SoD：创建人自审销售价格被拒（403），财务审核通过
  const saleA = await apiPost(creator, 'sale/create', { client: 'client_sod', items: [{ product: 'prod_sod', quantity: 30, price: 20 }] });
  check('创建人建销售单成功', saleA.status === 200, JSON.stringify(saleA.body?.message || ''));
  const saleAId = saleA.body.result._id;
  const selfAudit = await apiPatch(creator, `sale/priceAudit/${saleAId}`, { status: 'approved' });
  check('创建人自审价格被拒（SoD 403）', selfAudit.status === 403, `status=${selfAudit.status} ${JSON.stringify(selfAudit.body?.message || '')}`);
  const auditOk = await apiPatch(finance, `sale/priceAudit/${saleAId}`, { status: 'approved' });
  check('财务审核价格通过（200）', auditOk.status === 200 && auditOk.body.result.priceAuditStatus === 'approved', JSON.stringify(auditOk.body?.message || ''));

  // 5. SoD：创建人自确认应收被拒（403），财务确认
  const selfReceivable = await apiPatch(creator, `sale/receivable/${saleAId}`, {});
  check('创建人自确认应收被拒（SoD 403）', selfReceivable.status === 403, `status=${selfReceivable.status} ${JSON.stringify(selfReceivable.body?.message || '')}`);
  const recvOk = await apiPatch(finance, `sale/receivable/${saleAId}`, {});
  check('财务确认应收成功（200）', recvOk.status === 200, JSON.stringify(recvOk.body?.message || ''));

  // 6. SoD：创建人自审采购被拒（403），财务审核通过
  const purA = await apiPost(creator, 'purchase/create', { supplier: 'sup_sod', items: [{ product: 'prod_sod', quantity: 10, costPrice: 10 }] });
  check('创建人建采购单成功', purA.status === 200, JSON.stringify(purA.body?.message || ''));
  const purId = purA.body.result._id;
  const selfPurAudit = await apiPatch(creator, `purchase/audit/${purId}`, { status: 'approved' });
  check('创建人自审采购被拒（SoD 403）', selfPurAudit.status === 403, `status=${selfPurAudit.status} ${JSON.stringify(selfPurAudit.body?.message || '')}`);
  const purAuditOk = await apiPatch(finance, `purchase/audit/${purId}`, { status: 'approved' });
  check('财务审核采购通过（200）', purAuditOk.status === 200 && purAuditOk.body.result.auditStatus === 'approved', JSON.stringify(purAuditOk.body?.message || ''));

  // 7. SoD：审批中心 decide 创建人自批被拒（403），财务审批通过
  const saleB = await apiPost(creator, 'sale/create', { client: 'client_sod', items: [{ product: 'prod_sod', quantity: 5, price: 20 }] });
  const saleBId = saleB.body.result._id;
  const selfDecide = await apiPatch(creator, 'approval/decide', { kind: 'salePrice', id: saleBId, action: 'approve' });
  check('创建人审批中心自批被拒（SoD 403）', selfDecide.status === 403, `status=${selfDecide.status} ${JSON.stringify(selfDecide.body?.message || '')}`);
  const decideOk = await apiPatch(finance, 'approval/decide', { kind: 'salePrice', id: saleBId, action: 'approve' });
  check('财务审批中心通过（200）', decideOk.status === 200, JSON.stringify(decideOk.body?.message || ''));

  // 8. owner 豁免：owner 建单自审通过
  const saleC = await apiPost(owner, 'sale/create', { client: 'client_sod', items: [{ product: 'prod_sod', quantity: 5, price: 20 }] });
  const ownerAudit = await apiPatch(owner, `sale/priceAudit/${saleC.body.result._id}`, { status: 'approved' });
  check('owner 自审豁免（200）', ownerAudit.status === 200, `status=${ownerAudit.status} ${JSON.stringify(ownerAudit.body?.message || '')}`);

  // 9. 策略查询：审批中心列表响应顶层含 securityPolicy（ok 的 extra 展开在响应顶层）
  const policyRes = await api('approval/list', { headers: finance, method: 'GET' });
  const policy = policyRes.body?.securityPolicy;
  check('审批中心响应含 SoD 策略注册表', policyRes.status === 200 && Array.isArray(policy) && policy.length >= 9 && policy.every((r) => r.action && r.label && r.exemptOwner !== undefined), `count=${policy?.length}`);

  // 10. 浏览器：审批中心页面（财务登录）
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8824'); } catch { /* ignore */ } });
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  await page.goto(`${WEB}/login`, { waitUntil: 'load', timeout: 90_000 });
  await page.waitForSelector('#email', { timeout: 60_000 });
  await page.fill('#email', 'finance@iso.test');
  await page.fill('#password', 'PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 30_000 }).catch(() => {});
  await page.goto(`${WEB}/approvals`, { waitUntil: 'load', timeout: 90_000 });
  await page.waitForSelector('text=审批', { timeout: 60_000 }).catch(() => {});
  const pageText = (await page.locator('body').innerText().catch(() => '')).slice(0, 200);
  check('浏览器审批中心页面可达', pageText.includes('审批') || pageText.includes('待办'), pageText.replace(/\n/g, ' | ').slice(0, 120));
  await browser.close();
  browser = null;

  console.log(JSON.stringify({ ok: results.every((r) => r.ok), suite: 'erp-sod', cases: results.length, failed: results.filter((r) => !r.ok).map((r) => r.name) }));
  if (!results.every((r) => r.ok)) throw new Error('verification failed');
} finally {
  if (browser) { try { await browser.close(); } catch { /* ignore */ } }
  killTree(backendPid);
  killTree(frontendPid);
  try { spawnSync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', timeout: 30_000 }); } catch { /* ignore */ }
  try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
}
