// B-019：/admin 服务端管理（env-only 登录）与 /api/health 收口端到端验证
// 覆盖：env-only 登录成功/错误凭据 403/限流 429、服务端管理令牌不能调用业务 API、
//       业务账号登录与业务 API 正常、/api/health 返回服务与数据库状态且不泄露敏感配置、
//       /admin 页面与根路径入口渲染。
// 用法（单次命令内跑完）：node scripts/verify-admin-health.mjs
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55436;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-admin-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const BASE = 'http://127.0.0.1:8893';
const JWT_SECRET = 'b019-admin-health-verify-secret-0123456789';
const SERVER_ADMIN_USER = 'server-admin';
const SERVER_ADMIN_PASSWORD = 'ServerAdmin!2026';

const results = [];
let erpPid = null;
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
  // 1. 隔离 PG（55436，绝不触碰生产 5432）
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  sync(join(PG_BIN, 'initdb.exe'), ['-D', DATA_DIR, '-U', 'postgres', '-E', 'UTF8'], { cwd: DATA_DIR });
  sync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-l', join(DATA_DIR, 'pg.log'), '-o', `-p ${PG_PORT} -h 127.0.0.1`, '-w', 'start']);
  const adminPool = new Pool({ connectionString: `postgresql://postgres@127.0.0.1:${PG_PORT}/postgres` });
  for (let i = 0; i < 60; i++) { try { await adminPool.query('SELECT 1'); break; } catch { await sleep(500); } }
  await adminPool.query('CREATE DATABASE lgct_erp_iso');
  await adminPool.end();
  check('隔离 PostgreSQL 启动（55436）', true);

  // 2. 迁移 + 业务账号种子
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const pool = new Pool({ connectionString: DB_URL });
  const saltA = 'salt-a-1234';
  const hashA = await bcrypt.hash(saltA + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_a','租户A管理员','a@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_a','admin_a',$1,$2,'[]'::jsonb)`, [saltA, hashA]);
  await pool.end();
  check('迁移与业务账号种子完成', true);

  // 3. 启动 ERP 后端（:8893，注入 env-only 服务端管理凭据）
  const erp = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: {
      ...process.env, PORT: '8893', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1',
      SERVER_ADMIN_USER, SERVER_ADMIN_PASSWORD,
    },
    stdio: 'ignore',
  });
  erpPid = erp.pid;
  let ready = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${BASE}/api/health`); if (r.status < 500) { ready = true; break; } } catch { /* retry */ }
  }
  check('ERP 后端启动（:8893）', ready);
  if (!ready) { killTree(erpPid); throw new Error('backend not ready'); }

  // 4. /api/health：服务与数据库状态，不泄露敏感配置
  const health = await fetch(`${BASE}/api/health`);
  const healthBody = await health.json();
  check('GET /api/health 返回 200 与服务/数据库状态',
    health.status === 200 && healthBody.status === 'ok' && healthBody.db === 'up',
    JSON.stringify(healthBody));
  check('GET /api/health 不泄露敏感配置',
    !/postgres|password|DATABASE|connectionString|jwt/i.test(JSON.stringify(healthBody)),
    JSON.stringify(healthBody));

  // 5. env-only 服务端管理登录
  const envLogin = async (username, password) => {
    const r = await fetch(`${BASE}/api/server-admin/env-login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
  };
  const okEnv = await envLogin(SERVER_ADMIN_USER, SERVER_ADMIN_PASSWORD);
  check('env-only 服务端管理登录成功（200 + token）',
    okEnv.status === 200 && Boolean(okEnv.body?.result?.token), `status=${okEnv.status}`);
  check('登录响应不泄露密码', !/ServerAdmin/i.test(JSON.stringify(okEnv.body)), '');

  const badEnv = await envLogin(SERVER_ADMIN_USER, 'WrongPassword!');
  check('错误凭据登录被拒（403）', badEnv.status === 403, `status=${badEnv.status}`);

  // 业务账号凭据不能用于服务端管理登录（env-only 隔离）
  const bizAsAdmin = await envLogin('a@iso.test', 'PassA!2026');
  check('业务账号无法登录服务端管理（403，env-only 隔离）', bizAsAdmin.status === 403, `status=${bizAsAdmin.status}`);

  // 限流：IP 维度 10 次/15 分钟 → 第 11 次 429（使用不同账号避免账号维度先触发）
  let limited = null;
  for (let i = 0; i < 12; i++) {
    const r = await envLogin(`nobody-${i}`, 'WrongPassword!');
    if (r.status === 429) { limited = r; break; }
  }
  const retryAfter = limited ? limited.headers.get('retry-after') : null;
  check('连续失败触发限流（429 + Retry-After）', limited !== null && Boolean(retryAfter), `retry-after=${retryAfter}`);

  // 6. 越权隔离：服务端管理令牌不能调用业务 API；业务令牌可调用业务 API
  const serverToken = okEnv.body?.result?.token || '';
  const bizApi = await fetch(`${BASE}/api/client/list`, { headers: { authorization: `Bearer ${serverToken}` } });
  check('服务端管理令牌调用业务 API 被拒（401，无业务身份）', bizApi.status === 401, `status=${bizApi.status}`);

  const loginResp = await fetch(`${BASE}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@iso.test', password: 'PassA!2026' }),
  });
  const cookie = loginResp.headers.get('set-cookie') || '';
  const bizToken = cookie.split(';')[0].replace(/^erp_token=/, '');
  const bizList = await fetch(`${BASE}/api/client/list`, { headers: { authorization: `Bearer ${bizToken}` } });
  check('业务账号登录后可调用业务 API（200）', loginResp.status === 200 && bizList.status === 200, `login=${loginResp.status} list=${bizList.status}`);

  // 7. /admin 页面与根路径入口
  const adminPage = await fetch(`${BASE}/admin`);
  const adminHtml = await adminPage.text();
  check('GET /admin 返回管理页（200，含登录表单）', adminPage.status === 200 && /服务端管理|管理员/.test(adminHtml), `len=${adminHtml.length}`);
  const rootPage = await fetch(`${BASE}/`);
  const rootHtml = await rootPage.text();
  check('根路径返回运维入口页（200，入口链接）', rootPage.status === 200 && /后端服务|服务器管理/.test(rootHtml), `len=${rootHtml.length}`);

  killTree(erpPid);
  const okAll = results.every((r) => r.ok);
  console.log(JSON.stringify({ ok: okAll, suite: 'erp-admin-health', cases: results.length, failed: results.filter((r) => !r.ok).map((r) => r.name) }));
  if (!okAll) process.exitCode = 1;
}

main().catch((err) => {
  console.error('验证失败:', err?.message || err);
  process.exitCode = 1;
}).finally(() => {
  killTree(erpPid);
  try { spawnSync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', timeout: 30_000 }); } catch { /* ignore */ }
  try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
});
