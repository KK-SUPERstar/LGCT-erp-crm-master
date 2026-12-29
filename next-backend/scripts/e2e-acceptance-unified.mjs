// B-022：ERP 多租户接入统一端到端验收（隔离 PG + ERP 后端 + ERP 前端 + 契约桩 Mock TOS）
// 覆盖：两个租户登录、菜单显示与隐藏、直接 URL 被拒、跨租户数据隔离、
//       商品图片上传保存、/admin 与业务隔离。
// 用法（单次命令内跑完）：node scripts/e2e-acceptance-unified.mjs
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55439;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-acceptance-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8896';
const WEB = 'http://127.0.0.1:4023';
const ADMIN = 'http://127.0.0.1:8896/admin';
const JWT_SECRET = 'b022-unified-acceptance-secret-0123456789';
const SERVER_ADMIN_USER = 'server-admin';
const SERVER_ADMIN_PASSWORD = 'ServerAdmin!2026';
const CHROME = process.env.CHROME_PATH || String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`;
const MOCK_PORT = 55901;

const results = [];
let backendPid = null;
let frontendPid = null;
let mockServer = null;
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
/** 清理先前失败运行遗留的孤儿进程（按端口定位） */
async function cleanupPorts() {
  for (const port of [PG_PORT, MOCK_PORT, 8896, 4023]) {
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

function startMockTos() {
  const store = new Map();
  const state = { failPut: false };
  mockServer = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,PUT,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/__control' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const ctrl = JSON.parse(body || '{}');
        if (typeof ctrl.failPut === 'boolean') state.failPut = ctrl.failPut;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
      return;
    }
    const key = decodeURIComponent(url.pathname.replace(/^\/tos\/?/, ''));
    if (req.method === 'PUT') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        if (state.failPut) { res.writeHead(500); res.end('mock put failure'); return; }
        store.set(key, Buffer.concat(chunks));
        res.writeHead(200); res.end('ok');
      });
      return;
    }
    if (req.method === 'GET') {
      const buf = store.get(key);
      if (!buf) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(buf);
      return;
    }
    res.writeHead(405); res.end('{}');
  });
  return new Promise((resolve) => mockServer.listen(MOCK_PORT, '127.0.0.1', () => resolve()));
}

async function main() {
  // 0. 清理先前失败运行遗留的孤儿进程
  await cleanupPorts();

  // 1. 隔离 PG + 迁移 + 双租户账号（零售 tenant-a-001 / 服务业 tenant-b-001）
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
  const saltA = 'salt-a-1234';
  const hashA = await bcrypt.hash(saltA + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_a','零售管理员','a@iso.test','owner',true,'tenant-a-001'),
    ('admin_b','服务业管理员','b@iso.test','owner',true,'tenant-b-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_a','admin_a',$1,$2,'[]'::jsonb), ('pw_b','admin_b',$1,$2,'[]'::jsonb)`, [saltA, hashA]);
  await pool.query(`INSERT INTO "clients" ("_id","name","tenant_id","removed") VALUES
    ('client_a','A-only客户','tenant-a-001',false), ('client_b','B-only客户','tenant-b-001',false)`);
  await pool.end();

  // 2. runtime bundle 文件（驱动前端菜单/路由门禁）
  const bundle = {
    schema: 'lgct.runtime-bundles/v1',
    bundles: {
      'tenant-a-001': {
        tenant: { tenant_id: 'tenant-a-001', status: 'active' },
        // 注：实验室模块 ID 为 procurement（前端映射 procurement→purchase），验收环境为租户 A 增加该模块以便验证商品图片链路
        enabled_modules: ['finance', 'inventory', 'master_data', 'platform', 'sales', 'procurement'],
        hidden_routes: ['opportunities'],
        frontend_routes: ['finance', 'inventory', 'product', 'customer', 'sale', 'pos'],
        jobs: ['backup.scheduler'],
      },
      'tenant-b-001': {
        tenant: { tenant_id: 'tenant-b-001', status: 'active' },
        enabled_modules: ['finance', 'master_data', 'platform', 'sales'],
        hidden_routes: ['pos'],
        frontend_routes: ['finance', 'customer', 'sale', 'opportunities'],
        jobs: [],
      },
    },
  };
  const BUNDLE_FILE = join(TMP, 'b022-runtime-bundles.json');
  writeFileSync(BUNDLE_FILE, JSON.stringify(bundle, null, 2), 'utf8');

  // 3. 启动后端（:8896）与前端（:4023）
  await startMockTos();
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: {
      ...process.env, PORT: '8896', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1',
      LGCT_RUNTIME_BUNDLE_FILE: BUNDLE_FILE, AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true',
      CORS_ALLOWED_ORIGINS: `http://127.0.0.1:4023,http://127.0.0.1:${MOCK_PORT}`,
      SERVER_ADMIN_USER, SERVER_ADMIN_PASSWORD,
    },
    stdio: 'ignore',
  }).pid;
  let apiReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${API}/api/health`); if (r.status < 500) { apiReady = true; break; } } catch { /* retry */ }
  }
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '4023'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'ignore',
  }).pid;
  let webReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${WEB}/login`); if (r.status < 500) { webReady = true; break; } } catch { /* retry */ }
  }
  check('隔离环境就绪（PG 55439 + 后端 :8896 + 前端 :4023 + Mock TOS）', apiReady && webReady && mockServer.listening);
  if (!apiReady || !webReady) { killTree(backendPid); killTree(frontendPid); throw new Error('server not ready'); }

  // 4. HTTP 层：跨租户数据隔离 + /admin 与业务隔离
  async function loginToken(email, password) {
    const r = await fetch(`${API}/api/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const body = await r.json();
    return { status: r.status, token: (r.headers.get('set-cookie') || '').split(';')[0].replace(/^erp_token=/, ''), body };
  }
  const a = await loginToken('a@iso.test', 'PassA!2026');
  console.log('[diag] tenantA tenantRuntime:', JSON.stringify(a.body?.result?.tenantRuntime?.enabledModules));
  const b = await loginToken('b@iso.test', 'PassA!2026');
  check('双租户登录签发 JWT', a.status === 200 && b.status === 200 && a.token && b.token);
  const aClients = await fetch(`${API}/api/client/list`, { headers: { authorization: `Bearer ${a.token}` } });
  const aClientBody = await aClients.json();
  const aNames = (aClientBody.result || []).map((c) => c.name);
  check('跨租户数据隔离：租户A 客户列表仅见本租户数据', aNames.includes('A-only客户') && !aNames.includes('B-only客户'), `names=${aNames}`);
  const crossRead = await fetch(`${API}/api/client/read?id=client_b`, { headers: { authorization: `Bearer ${a.token}`, 'x-tenant-id': 'tenant-b-001' } });
  check('伪造 x-tenant-id 跨租户读取被拒（404）', crossRead.status === 404, `status=${crossRead.status}`);

  // /admin 与业务隔离
  const envLoginUrl = `${API}/api/server-admin/env-login`;
  const adminLogin = await fetch(envLoginUrl, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: SERVER_ADMIN_USER, password: SERVER_ADMIN_PASSWORD }),
  });
  const adminBody = await adminLogin.json();
  check('/admin env-only 登录成功', adminLogin.status === 200 && Boolean(adminBody.result?.token));
  const bizWithAdminToken = await fetch(`${API}/api/client/list`, { headers: { authorization: `Bearer ${adminBody.result?.token}` } });
  check('/admin 服务端管理令牌调用业务 API 被拒（401 越权隔离）', bizWithAdminToken.status === 401, `status=${bizWithAdminToken.status}`);
  const bizAsAdmin = await fetch(envLoginUrl, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'a@iso.test', password: 'PassA!2026' }),
  });
  check('业务账号无法登录 /admin（403 env-only 隔离）', bizAsAdmin.status === 403, `status=${bizAsAdmin.status}`);

  // 5. 浏览器 E2E：登录、菜单显示与隐藏、直接 URL 被拒、商品图片上传保存
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8896'); } catch { /* ignore */ } });
  await context.route('**/api/storage/presign**', async (route) => {
    const postBody = route.request().postDataJSON() || {};
    const key = String(postBody.key || '');
    const method = String(postBody.method || 'GET').toUpperCase();
    const url = `http://127.0.0.1:${MOCK_PORT}/tos/${key}`;
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ success: true, result: { url, method, key, variant: postBody.variant || 'original' }, message: '预签名 URL 生成成功' }),
    });
  });
  const page = await context.newPage();

  async function loginViaUi(email) {
    await page.goto(`${WEB}/login`);
    await page.getByLabel('账号').fill(email);
    await page.getByLabel('密码').fill('PassA!2026');
    await page.getByRole('button', { name: '登录' }).click();
    await sleep(6000);
  }
  async function expectUrl(pattern, label) {
    try { await page.waitForURL(pattern, { timeout: 20000 }); return true; }
    catch { check(label, false, `url=${page.url()}`); return false; }
  }

  // 租户A（零售）：隐藏 opportunities
  await loginViaUi('a@iso.test');
  check('租户A 登录成功', await expectUrl('**/', '租户A 登录成功'));
  await page.goto(`${WEB}/sale`);
  await sleep(1500);
  const aOppLinks = await page.locator('a[href="/opportunities"]').count();
  const aPosLinks = await page.locator('a[href="/pos"]').count();
  check('租户A 菜单隐藏 opportunities、显示 pos', aOppLinks === 0 && aPosLinks >= 1, `opp=${aOppLinks} pos=${aPosLinks}`);
  await page.goto(`${WEB}/opportunities`);
  check('租户A 直接访问 /opportunities 被拒（跳 /forbidden）', await expectUrl('**/forbidden', '租户A 直接访问 /opportunities 被拒'));

  // 租户B（服务业）：隐藏 pos
  await context.close();
  const ctx2 = await browser.newContext();
  await ctx2.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8896'); } catch { /* ignore */ } });
  await ctx2.route('**/api/storage/presign**', async (route) => {
    const postBody = route.request().postDataJSON() || {};
    const key = String(postBody.key || '');
    const url = `http://127.0.0.1:${MOCK_PORT}/tos/${key}`;
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ success: true, result: { url, method: postBody.method, key }, message: 'ok' }),
    });
  });
  const page2 = await ctx2.newPage();
  await page2.goto(`${WEB}/login`);
  await page2.getByLabel('账号').fill('b@iso.test');
  await page2.getByLabel('密码').fill('PassA!2026');
  await page2.getByRole('button', { name: '登录' }).click();
  await sleep(6000);
  try { await page2.waitForURL('**/', { timeout: 20000 }); } catch { /* 记录在下方 */ }
  check('租户B 登录成功', page2.url().endsWith('/'), page2.url());
  await page2.goto(`${WEB}/opportunities`);
  await sleep(1500);
  const bPosLinks = await page2.locator('a[href="/pos"]').count();
  const bOppLinks = await page2.locator('a[href="/opportunities"]').count();
  check('租户B 菜单隐藏 pos、显示 opportunities', bPosLinks === 0 && bOppLinks >= 1, `pos=${bPosLinks} opp=${bOppLinks}`);
  await page2.goto(`${WEB}/pos`);
  check('租户B 直接访问 /pos 被拒（跳 /forbidden）', await page2.waitForURL('**/forbidden', { timeout: 20000 }).then(() => true).catch(() => false));

  // 商品图片上传保存（租户B 服务业含 product 模块？bundle 无 inventory → product 不可用；改用租户A）
  await ctx2.close();
  const ctx3 = await browser.newContext();
  await ctx3.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8896'); } catch { /* ignore */ } });
  await ctx3.route('**/api/storage/presign**', async (route) => {
    const postBody = route.request().postDataJSON() || {};
    const key = String(postBody.key || '');
    const url = `http://127.0.0.1:${MOCK_PORT}/tos/${key}`;
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ success: true, result: { url, method: postBody.method, key }, message: 'ok' }),
    });
  });
  const page3 = await ctx3.newPage();
  await page3.goto(`${WEB}/login`);
  await page3.getByLabel('账号').fill('a@iso.test');
  await page3.getByLabel('密码').fill('PassA!2026');
  await page3.getByRole('button', { name: '登录' }).click();
  try { await page3.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('租户A（第三上下文）登录成功', page3.url().endsWith('/'), page3.url());
  await page3.goto(`${WEB}/product`);
  await page3.waitForLoadState('networkidle').catch(() => {});
  await sleep(2000);
  console.log('[diag] product page buttons:', await page3.locator('button').count(), 'url:', page3.url());
  console.log('[diag] body head:', (await page3.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200));
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const pngPath = join(TMP, 'b022-test.png');
  writeFileSync(pngPath, PNG);
  await page3.getByRole('button', { name: '新建商品' }).click();
  const dlg = page3.getByRole('dialog').filter({ hasText: '新建商品' });
  await dlg.getByPlaceholder('商品名称 *').fill('验收商品');
  await dlg.locator('input[type="file"]').setInputFiles(pngPath);
  await page3.getByText('商品图片上传成功').waitFor({ timeout: 20000 });
  await dlg.getByRole('button', { name: '创建' }).click();
  await sleep(2500);
  const listResp = await fetch(`${API}/api/product/list`, { headers: { cookie: (await ctx3.cookies()).map((c) => `${c.name}=${c.value}`).join('; ') } });
  const listBody = await listResp.json();
  const created = (listBody.result || []).find((p) => p.name === '验收商品');
  check('商品图片上传保存（image 字段落库）', Boolean(created?.image?.startsWith('product/')), JSON.stringify(created?.image));

  await browser.close();
  killTree(backendPid);
  killTree(frontendPid);
  if (mockServer) mockServer.close();

  const okAll = results.every((r) => r.ok);
  console.log(JSON.stringify({ ok: okAll, suite: 'erp-unified-acceptance', cases: results.length, failed: results.filter((r) => !r.ok).map((r) => r.name) }));
  if (!okAll) process.exitCode = 1;
}

main().catch((err) => {
  console.error('验证失败:', err?.message || err);
  process.exitCode = 1;
}).finally(() => {
  killTree(backendPid);
  killTree(frontendPid);
  try { if (mockServer) mockServer.close(); } catch { /* ignore */ }
  try { spawnSync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', timeout: 30_000 }); } catch { /* ignore */ }
  try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
});
