// B-020：ERP 前端租户运行时接入浏览器 E2E（真实后端 + 真实前端 + 真实 bundle）
// 覆盖：登录返回 tenantRuntime 驱动侧边栏剪枝（零售隐藏 opportunities、服务业隐藏 pos）、
//       隐藏路由直接访问跳 /forbidden、账号权限 ∩ 租户模块（owner 不能访问未开通模块）、
//       disabled 租户登录被拒、default 存量租户兼容。
// 用法（单次命令内跑完）：node scripts/e2e-tenant-runtime.mjs
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55437;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-frontend-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8894';
const WEB = 'http://127.0.0.1:4021';
const JWT_SECRET = 'b020-frontend-e2e-secret-0123456789';
const BUNDLE_FILE = join(TMP, 'b020-runtime-bundles.json');
const CHROME = process.env.CHROME_PATH || String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`;

const results = [];
let backendPid = null;
let frontendPid = null;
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

async function main() {
  // 1. 隔离 PG（55437）+ 迁移 + 种子（四类租户账号）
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
  const tenants = [
    ['admin_a', 'a@iso.test', 'tenant-a-001'],
    ['admin_b', 'b@iso.test', 'tenant-b-001'],
    ['admin_disabled', 'disabled@iso.test', 'tenant-disabled-001'],
    ['admin_legacy', 'legacy@iso.test', 'legacy-default'],
  ];
  for (const [id, email, tenant] of tenants) {
    await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES ($1,$2,$3,'owner',true,$4)
      ON CONFLICT ("_id") DO NOTHING`, [id, `管理员-${tenant}`, email, tenant]);
  }
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_a','admin_a',$1,$2,'[]'::jsonb), ('pw_b','admin_b',$1,$2,'[]'::jsonb),
    ('pw_d','admin_disabled',$1,$2,'[]'::jsonb), ('pw_l','admin_legacy',$1,$2,'[]'::jsonb)
    ON CONFLICT ("_id") DO NOTHING`, [saltA, hashA]);
  await pool.end();

  // 2. bundle 文件（驱动前端菜单/路由门禁）
  const bundle = {
    schema: 'lgct.runtime-bundles/v1',
    bundles: {
      'tenant-a-001': {
        tenant: { tenant_id: 'tenant-a-001', status: 'active' },
        enabled_modules: ['finance', 'inventory', 'master_data', 'platform', 'sales'],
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
      'tenant-disabled-001': {
        tenant: { tenant_id: 'tenant-disabled-001', status: 'disabled' },
        enabled_modules: ['finance', 'master_data', 'platform', 'sales'],
        hidden_routes: [],
        frontend_routes: ['sale'],
        jobs: ['backup.scheduler'],
      },
    },
  };
  writeFileSync(BUNDLE_FILE, JSON.stringify(bundle, null, 2), 'utf8');
  check('隔离 PG + 迁移 + 四类租户账号 + bundle 就绪', true);

  // 3. 启动后端（:8894，跨域 Cookie none+secure）与前端（:4021）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: {
      ...process.env, PORT: '8894', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1',
      LGCT_RUNTIME_BUNDLE_FILE: BUNDLE_FILE, AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true',
      CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4021',
    },
    stdio: 'ignore',
  }).pid;
  let apiReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${API}/api/health`); if (r.status < 500) { apiReady = true; break; } } catch { /* retry */ }
  }
  check('ERP 后端启动（:8894）', apiReady);

  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '4021'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'ignore',
  }).pid;
  let webReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${WEB}/login`); if (r.status < 500) { webReady = true; break; } } catch { /* retry */ }
  }
  check('前端启动（:4021）', webReady);
  if (!apiReady || !webReady) { killTree(backendPid); killTree(frontendPid); throw new Error('server not ready'); }

  // 4. Playwright 浏览器 E2E（每租户独立上下文，避免跨租户状态残留）
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  // 登录页的服务器地址：指向隔离后端
  const initServerUrl = () => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8894'); } catch { /* ignore */ } };

  async function newContext() {
    const ctx = await browser.newContext();
    await ctx.addInitScript(initServerUrl);
    return { ctx, page: await ctx.newPage() };
  }
  async function loginViaUi(page, email, password) {
    await page.goto(`${WEB}/login`);
    await page.getByLabel('账号').fill(email);
    await page.getByLabel('密码').fill(password);
    await page.getByRole('button', { name: '登录' }).click();
    await sleep(6000);
  }
  async function expectUrl(page, pattern, label, detail = '') {
    try {
      await page.waitForURL(pattern, { timeout: 20000 });
      return true;
    } catch {
      const url = page.url();
      const body = await page.locator('body').innerText().catch(() => '');
      check(label, false, `${detail} url=${url} body=${body.replace(/\s+/g, ' ').slice(0, 200)}`);
      return false;
    }
  }
  /** 侧边栏链接计数：URL 驱动激活模块面板（/sale → 销售面板，/supplier → 采购面板） */
  async function sidebarLinkCount(page, href) {
    return page.locator(`a[href="${href}"]`).count();
  }

  // 租户A（零售）：隐藏 opportunities；purchase 未开通 → owner 也不能访问
  {
    const { ctx, page } = await newContext();
    await loginViaUi(page, 'a@iso.test', 'PassA!2026');
    check('租户A 登录成功进入大盘', await expectUrl(page, '**/', '租户A 登录成功进入大盘'));
    await page.goto(`${WEB}/sale`);
    await sleep(1500);
    const aOppLinks = await sidebarLinkCount(page, '/opportunities');
    const aPosLinks = await sidebarLinkCount(page, '/pos');
    check('租户A 侧边栏隐藏 opportunities（零售）、保留 pos', aOppLinks === 0 && aPosLinks >= 1, `opp=${aOppLinks} pos=${aPosLinks}`);
    await page.goto(`${WEB}/opportunities`);
    check('租户A 直接访问 /opportunities 跳 /forbidden', await expectUrl(page, '**/forbidden', '租户A 直接访问 /opportunities 跳 /forbidden'));
    await page.goto(`${WEB}/supplier`);
    check('租户A owner 访问未开通模块 /supplier 跳 /forbidden（权限 ∩ 租户模块）', await expectUrl(page, '**/forbidden', '租户A owner 访问未开通模块 /supplier 跳 /forbidden（权限 ∩ 租户模块）'));
    const aSaleOk = await page.goto(`${WEB}/sale`).then(() => page.locator('body').innerText()).then((t) => /销售/.test(t));
    check('租户A 已开通模块 /sale 正常访问', aSaleOk);
    await ctx.close();
  }

  // 租户B（服务业）：隐藏 pos；opportunities 保留
  {
    const { ctx, page } = await newContext();
    await loginViaUi(page, 'b@iso.test', 'PassA!2026');
    check('租户B 登录成功进入大盘', await expectUrl(page, '**/', '租户B 登录成功进入大盘'));
    await page.goto(`${WEB}/opportunities`);
    await sleep(1500);
    const bPosLinks = await sidebarLinkCount(page, '/pos');
    const bOppLinks = await sidebarLinkCount(page, '/opportunities');
    check('租户B 侧边栏隐藏 pos（服务业）、保留 opportunities', bPosLinks === 0 && bOppLinks >= 1, `pos=${bPosLinks} opp=${bOppLinks}`);
    await page.goto(`${WEB}/pos`);
    check('租户B 直接访问 /pos 跳 /forbidden', await expectUrl(page, '**/forbidden', '租户B 直接访问 /pos 跳 /forbidden'));
    await ctx.close();
  }

  // disabled 租户：登录被拒（API 403 由 B-018 覆盖；前端停留在登录页）
  {
    const { ctx, page } = await newContext();
    await loginViaUi(page, 'disabled@iso.test', 'PassA!2026');
    await sleep(1500);
    const disabledUrl = page.url();
    const disabledBody = await page.locator('body').innerText();
    check('disabled 租户登录被拒（停留在登录页）', disabledUrl.endsWith('/login') && /登录/.test(disabledBody), `url=${disabledUrl}`);
    await ctx.close();
  }

  // default 存量租户（未命中 bundle）：菜单不裁剪、pos 与采购子菜单可见
  {
    const { ctx, page } = await newContext();
    await loginViaUi(page, 'legacy@iso.test', 'PassA!2026');
    check('default 存量租户登录成功进入大盘', await expectUrl(page, '**/', 'default 存量租户登录成功进入大盘'));
    await page.goto(`${WEB}/pos`);
    await sleep(1500);
    const legacyPosLinks = await sidebarLinkCount(page, '/pos');
    await page.goto(`${WEB}/supplier`);
    await sleep(1500);
    const legacySupplierLinks = await sidebarLinkCount(page, '/supplier');
    check('default 存量租户兼容：菜单不裁剪（pos 与采购子菜单可见）', legacyPosLinks >= 1 && legacySupplierLinks >= 1, `pos=${legacyPosLinks} supplier=${legacySupplierLinks}`);
    await ctx.close();
  }

  await browser.close();
  killTree(backendPid);
  killTree(frontendPid);

  const okAll = results.every((r) => r.ok);
  console.log(JSON.stringify({ ok: okAll, suite: 'erp-frontend-tenant-runtime-e2e', cases: results.length, failed: results.filter((r) => !r.ok).map((r) => r.name) }));
  if (!okAll) process.exitCode = 1;
}

main().catch((err) => {
  console.error('验证失败:', err?.message || err);
  process.exitCode = 1;
}).finally(() => {
  killTree(backendPid);
  killTree(frontendPid);
  try { spawnSync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', timeout: 30_000 }); } catch { /* ignore */ }
  try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
  try { rmSync(BUNDLE_FILE, { force: true }); } catch { /* ignore */ }
});
