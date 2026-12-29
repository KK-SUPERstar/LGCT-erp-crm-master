// B-021：ERP 前端商品图片上传/预览/缩略图/保存回显浏览器 E2E（契约桩 Mock TOS + 真实后端 + 真实前端）
// 覆盖：格式与 10MB 限制、上传中禁止保存、上传成功保存 image 字段、列表与编辑回显缩略图、
//       上传失败明确错误与回退占位。
// 用法（单次命令内跑完）：node scripts/e2e-product-image.mjs
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55438;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-product-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8895';
const WEB = 'http://127.0.0.1:4022';
const JWT_SECRET = 'b021-product-image-e2e-secret-0123456789';
const CHROME = process.env.CHROME_PATH || String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`;
const MOCK_PORT = 55900;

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

// ---- Mock TOS（契约桩）：PUT 存储、GET 回读；支持 slow/fail 注入与控制端点 ----
function startMockTos() {
  const store = new Map();
  const state = { failPut: false, slowPutMs: 0 };
  mockServer = http.createServer((req, res) => {
    // CORS：组件以 4022 origin 直连 Mock TOS，必须放行跨域 PUT/GET
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,PUT,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/__control' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          const ctrl = JSON.parse(body || '{}');
          if (typeof ctrl.failPut === 'boolean') state.failPut = ctrl.failPut;
          if (Number.isFinite(ctrl.slowPutMs)) state.slowPutMs = ctrl.slowPutMs;
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        } catch { res.writeHead(400); res.end('{}'); }
      });
      return;
    }
    const key = decodeURIComponent(url.pathname.replace(/^\/tos\/?/, ''));
    if (req.method === 'PUT') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        if (state.failPut) { res.writeHead(500); res.end('mock put failure'); return; }
        const buf = Buffer.concat(chunks);
        store.set(key, buf);
        setTimeout(() => { res.writeHead(200); res.end('ok'); }, state.slowPutMs);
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
  // 1. 隔离 PG + 迁移 + 业务账号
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
    ('admin_a','管理员','a@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_a','admin_a',$1,$2,'[]'::jsonb)`, [saltA, hashA]);
  await pool.end();

  // 2. Mock TOS + 后端（:8895）+ 前端（:4022）
  await startMockTos();
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: {
      ...process.env, PORT: '8895', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1',
      AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true',
      CORS_ALLOWED_ORIGINS: `http://127.0.0.1:4022,http://127.0.0.1:${MOCK_PORT}`,
    },
    stdio: 'ignore',
  }).pid;
  let apiReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${API}/api/health`); if (r.status < 500) { apiReady = true; break; } } catch { /* retry */ }
  }
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '4022'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'ignore',
  }).pid;
  let webReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${WEB}/login`); if (r.status < 500) { webReady = true; break; } } catch { /* retry */ }
  }
  check('Mock TOS + 后端 + 前端就绪', apiReady && webReady && mockServer.listening);
  if (!apiReady || !webReady) { killTree(backendPid); killTree(frontendPid); throw new Error('server not ready'); }

  // 3. Playwright E2E（storage/presign 由契约桩接管）
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8895'); } catch { /* ignore */ } });
  // 契约桩：presign 返回指向 Mock TOS 的 URL
  await context.route('**/api/storage/presign**', async (route) => {
    const req = route.request();
    const postBody = req.postDataJSON() || {};
    const key = String(postBody.key || '');
    const method = String(postBody.method || 'GET').toUpperCase();
    const url = method === 'PUT'
      ? `http://127.0.0.1:${MOCK_PORT}/tos/${key}`
      : `http://127.0.0.1:${MOCK_PORT}/tos/${key}?x-tos-process=image%2Fresize%2Cw_256%2Ch_256`;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, result: { url, method, key, variant: postBody.variant || 'original' }, message: '预签名 URL 生成成功' }),
    });
  });
  const page = await context.newPage();
  page.on('request', (r) => { if (r.url().includes('presign')) console.log(`[req] ${r.method()} ${r.url()}`); });
  page.on('console', (m) => { if (m.type() === 'error') console.log(`[console.error] ${m.text().slice(0, 160)}`); });

  // 1x1 PNG（契约桩用）
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const pngPath = join(TMP, 'b021-test.png');
  const bigPath = join(TMP, 'b021-big.png');
  const txtPath = join(TMP, 'b021-test.txt');
  writeFileSync(pngPath, PNG);
  writeFileSync(bigPath, Buffer.alloc(11 * 1024 * 1024, 0));
  writeFileSync(txtPath, 'not an image');

  async function loginViaUi() {
    await page.goto(`${WEB}/login`);
    await page.getByLabel('账号').fill('a@iso.test');
    await page.getByLabel('密码').fill('PassA!2026');
    await page.getByRole('button', { name: '登录' }).click();
    await sleep(6000);
  }
  async function expectUrl(pattern, label, detail = '') {
    try { await page.waitForURL(pattern, { timeout: 20000 }); return true; }
    catch {
      check(label, false, `${detail} url=${page.url()}`);
      return false;
    }
  }

  await loginViaUi();
  check('登录成功进入大盘', await expectUrl('**/', '登录成功进入大盘'));
  await page.goto(`${WEB}/product`);
  await sleep(1500);

  // 上传成功 + 上传中禁止保存（Mock PUT 延迟 2.5s）
  await page.getByRole('button', { name: '新建商品' }).click();
  const createDialog = page.getByRole('dialog').filter({ hasText: '新建商品' });
  await createDialog.getByPlaceholder('商品名称 *').fill('E2E图片商品');
  const fileInput = createDialog.locator('input[type="file"]');
  await fetch(`http://127.0.0.1:${MOCK_PORT}/__control`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ slowPutMs: 2500 }),
  });
  await fileInput.setInputFiles(pngPath);
  await sleep(1200); // 上传中窗口
  console.log('[diag] dialog after upload:', (await createDialog.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(-260));
  const saveBtnDuringUpload = createDialog.getByRole('button', { name: /上传图片中|创建|保存/ });
  const saveDisabledDuringUpload = await saveBtnDuringUpload.isDisabled();
  const saveTextDuringUpload = await saveBtnDuringUpload.innerText().catch(() => '');
  check('上传中禁止保存（按钮禁用且文案为上传图片中）', saveDisabledDuringUpload && /上传图片中/.test(saveTextDuringUpload), `disabled=${saveDisabledDuringUpload} text=${saveTextDuringUpload}`);
  await createDialog.getByRole('button', { name: /^取\s*消$/ }).click();
  await fetch(`http://127.0.0.1:${MOCK_PORT}/__control`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ slowPutMs: 0 }),
  });

  // 重新打开：上传成功 → 保存 → 列表缩略图
  await page.getByRole('button', { name: '新建商品' }).click();
  const dialog2 = page.getByRole('dialog').filter({ hasText: '新建商品' });
  await dialog2.getByPlaceholder('商品名称 *').fill('E2E图片商品');
  await dialog2.locator('input[type="file"]').setInputFiles(pngPath);
  await page.getByText('商品图片上传成功').waitFor({ timeout: 20000 });
  const fieldThumbSrc = await dialog2.locator('img[alt="商品图片"]').first().getAttribute('src').catch(() => '');
  check('上传成功后表单内回显缩略图（Mock TOS 签名 URL）', /127\.0\.0\.1:55900/.test(fieldThumbSrc || ''), String(fieldThumbSrc).slice(0, 80));
  await dialog2.getByRole('button', { name: '创建' }).click();
  await page.waitForURL('**/product', { timeout: 20000 });
  await sleep(1500);
  const listThumbSrc = await page.locator('img[alt="商品图片"]').first().getAttribute('src').catch(() => '');
  check('商品列表回显缩略图', /127\.0\.0\.1:55900/.test(listThumbSrc || ''), String(listThumbSrc).slice(0, 80));

  // API 核对：image 字段落库
  const listResp = await fetch(`${API}/api/product/list`, { headers: { cookie: (await context.cookies()).map((c) => `${c.name}=${c.value}`).join('; ') } });
  const listBody = await listResp.json();
  const created = (listBody.result || []).find((p) => p.name === 'E2E图片商品');
  check('商品 image 字段已保存（product/ 前缀键）', Boolean(created?.image?.startsWith('product/')), JSON.stringify(created?.image));

  // 编辑回显：打开编辑弹窗，字段内缩略图回显
  const editBtn = page.getByRole('button', { name: '编辑' }).first();
  await editBtn.click();
  const editDialog = page.getByRole('dialog').filter({ hasText: '编辑商品' });
  const editThumbSrc = await editDialog.locator('img[alt="商品图片"]').first().getAttribute('src').catch(() => '');
  check('编辑弹窗回显已保存图片缩略图', /127\.0\.0\.1:55900/.test(editThumbSrc || '') && /product\//.test(decodeURIComponent(editThumbSrc || '')), String(editThumbSrc).slice(0, 80));
  await editDialog.getByRole('button', { name: /^取\s*消$/ }).click();

  // 失败路径 1：格式限制
  await page.getByRole('button', { name: '新建商品' }).click();
  const dlg3 = page.getByRole('dialog').filter({ hasText: '新建商品' });
  await dlg3.locator('input[type="file"]').setInputFiles(txtPath);
  await sleep(1200);
  const fmtError = await dlg3.getByText('仅支持 JPG、PNG、WebP、GIF、BMP 格式的商品图片').count();
  check('非图片格式被拒绝并提示', fmtError >= 1);
  await dlg3.getByRole('button', { name: /^取\s*消$/ }).click();

  // 失败路径 2：10MB 限制
  await page.getByRole('button', { name: '新建商品' }).click();
  const dlg4 = page.getByRole('dialog').filter({ hasText: '新建商品' });
  await dlg4.locator('input[type="file"]').setInputFiles(bigPath);
  await sleep(1200);
  const sizeError = await dlg4.getByText('商品图片不能超过 10 MB').count();
  check('超过 10MB 被拒绝并提示', sizeError >= 1);
  await dlg4.getByRole('button', { name: /^取\s*消$/ }).click();

  // 失败路径 3：上传失败明确错误 + 回退占位
  await fetch(`http://127.0.0.1:${MOCK_PORT}/__control`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ failPut: true }),
  });
  await page.getByRole('button', { name: '新建商品' }).click();
  const dlg5 = page.getByRole('dialog').filter({ hasText: '新建商品' });
  await dlg5.locator('input[type="file"]').setInputFiles(pngPath);
  await dlg5.getByText(/图片上传失败|上传失败/).waitFor({ timeout: 20000 });
  const failErr = await dlg5.getByText(/图片上传失败/).count();
  check('上传失败显示明确错误', failErr >= 1);
  // 失败后字段回退占位（无 img，回退为占位图标）
  const failedThumb = await dlg5.locator('img[alt="商品图片"]').count();
  check('上传失败后回退占位（不展示半截图片）', failedThumb === 0);
  await dlg5.getByRole('button', { name: /^取\s*消$/ }).click();

  await browser.close();
  killTree(backendPid);
  killTree(frontendPid);
  if (mockServer) mockServer.close();

  const okAll = results.every((r) => r.ok);
  console.log(JSON.stringify({ ok: okAll, suite: 'erp-product-image-e2e', cases: results.length, failed: results.filter((r) => !r.ok).map((r) => r.name) }));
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
