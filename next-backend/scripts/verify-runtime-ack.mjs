// B-055：ERP 数据平面运行包投递确认与观测上报闭环验证。
// 覆盖：ERP 从控制面拉取并采用运行包后，POST /api/v1/runtime-bundles/ack
// 上报 tenantId/instanceId/version/checksum/appVersion；控制面 runtime-observation 可见 in_sync。
// 隔离环境：隔离 PG 55432（控制面 lgct_control_plane_test + ERP lgct_b055_erp），不碰生产 5432/8899。
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { mkdirSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool, Client } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const CP_PORT = 4010;
const ERP_PORT = 8810;
const CP_DB = 'lgct_control_plane_test';
const ERP_DB = 'lgct_b055_erp';
const DATA_PLANE_TOKEN = 'b055-data-plane-token-0123456789';
const JWT_SECRET = 'b055-erp-jwt-secret-0123456789abcdef';
const TENANT = 'tenant-b055-one';
const CHECKSUM = 'd'.repeat(64);
const VERSION = 3;

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: Boolean(cond) });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond || !detail ? '' : ` | ${detail}`}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function killTree(pid) {
  if (!pid) return;
  try { spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
}

async function waitPgUp(maxWaitMs = 30_000) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() <= deadline) {
    try {
      const c = new Client({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:55432/postgres' });
      await c.connect();
      await c.query('SELECT 1');
      await c.end();
      return true;
    } catch { await sleep(1000); }
  }
  return false;
}

async function ensurePg() {
  const up = await waitPgUp(2000);
  if (up) return;
  // PG 不在：脚本内自启（pg_ctl 作为 node 子进程，验证结束随进程树清理）
  const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
  const DATA_DIR = 'C:\\Users\\cloud_user\\AppData\\Local\\Temp\\lgct-a014-pg';
  const pidFile = join(DATA_DIR, 'postmaster.pid');
  if (existsSync(pidFile)) rmSync(pidFile, { force: true });
  spawnSync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-o', '-p 55432', '-l', 'C:\\Users\\cloud_user\\AppData\\Local\\Temp\\lgct-pg-55432.log', 'start'], { stdio: 'ignore' });
  if (!await waitPgUp(30_000)) throw new Error('隔离 PostgreSQL 启动失败');
}

async function main() {
  await ensurePg();
  // 1. ERP 隔离库（55432/lgct_b055_erp）+ 迁移
  const adminPool = new Pool({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:55432/postgres' });
  for (let i = 0; i < 60; i++) { try { await adminPool.query('SELECT 1'); break; } catch { await sleep(500); } }
  try { await adminPool.query(`CREATE DATABASE ${ERP_DB}`); } catch (e) { if (!/already exists/.test(String(e.message))) throw e; }
  await adminPool.end();
  const erpEnv = { ...process.env, DATABASE: `postgresql://postgres:postgres@127.0.0.1:55432/${ERP_DB}`, NEXT_TELEMETRY_DISABLED: '1' };
  const mig = spawnSync('node', ['db/migrate.js'], { cwd: 'C:\\LGCT-erp-crm-master\\next-backend', env: erpEnv, stdio: 'ignore', encoding: 'utf8' });
  check('ERP 隔离库迁移完成', mig.status === 0, `exit=${mig.status}`);

  // 2. 控制面库种子：租户 + 已发布运行包（checksum 64 位十六进制）
  const cpPool = new Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55432/${CP_DB}` });
  await cpPool.query(`INSERT INTO industry_tags (tag, description, updated_at) VALUES ('retail', 'B-055', now()) ON CONFLICT DO NOTHING`);
  await cpPool.query(`INSERT INTO tenants (tenant_id, name, industry, status, db_mode, profile, revision, created_at, updated_at)
    VALUES ($1, 'B-055 租户', 'retail', 'active', 'shared_database_tenant_id', '{}', 1, now(), now()) ON CONFLICT (tenant_id) DO NOTHING`, [TENANT]);
  await cpPool.query(`INSERT INTO runtime_releases (release_id, tenant_id, version, status, bundle, checksum, created_at, published_at)
    VALUES ('b055-release', $1, $2, 'published',
      '{"tenant":{"tenant_id":"b055-one","status":"active"},"enabled_modules":["platform"],"frontend_routes":[],"hidden_routes":[],"jobs":[]}'::jsonb,
      $3, now() - interval '1 hour', now() - interval '10 minutes')
    ON CONFLICT (release_id) DO UPDATE SET version = $2, status = 'published', checksum = $3, bundle = EXCLUDED.bundle, published_at = now() - interval '10 minutes'`,
    [TENANT, VERSION, CHECKSUM]);
  await cpPool.end();

  // 3. 启动控制面（:4010）与 ERP 后端（:8810，接口模式指向控制面）
  const cp = spawn('node', ['dist/main.js'], {
    cwd: 'C:\\lgct-control-plane',
    env: { ...process.env, DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:55432/${CP_DB}`, PORT: String(CP_PORT),
      NODE_ENV: 'development', PLATFORM_AUTH_SECRET: 'b055-cp-secret-0123456789abcdef', DATA_PLANE_TOKEN: DATA_PLANE_TOKEN },
    stdio: 'ignore', detached: true,
  });
  const erp = spawn('node', [join('C:\\LGCT-erp-crm-master\\next-backend', '.next', 'standalone', 'server.js')], {
    cwd: 'C:\\LGCT-erp-crm-master\\next-backend',
    env: { ...process.env, PORT: String(ERP_PORT), DATABASE: `postgresql://postgres:postgres@127.0.0.1:55432/${ERP_DB}`,
      JWT_SECRET, AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:8810',
      LGCT_CONTROL_PLANE_URL: `http://127.0.0.1:${CP_PORT}`, DATA_PLANE_TOKEN: DATA_PLANE_TOKEN, ERP_INSTANCE_ID: 'erp-b055-test',
      ERP_APP_VERSION: 'v9.9.9', NEXT_TELEMETRY_DISABLED: '1', HOSTNAME: '127.0.0.1' },
    stdio: ['ignore', fs.openSync(join(process.env.TEMP || 'C:\\Temp', 'b055-erp-verify.log'), 'w'), fs.openSync(join(process.env.TEMP || 'C:\\Temp', 'b055-erp-verify.log'), 'a')],
    detached: true,
  });

  // 4. ERP admin 种子 + 登录 + 触发运行包加载
  const erpPool = new Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55432/${ERP_DB}` });
  const salt = 'salt-b055-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await erpPool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES ('admin_b055','B-055','b055@iso.test','owner',true,'tenant-a-001') ON CONFLICT ("_id") DO NOTHING`);
  await erpPool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES ('pw_b055','admin_b055',$1,$2,'[]'::jsonb) ON CONFLICT ("_id") DO UPDATE SET password = $2, salt = $1`, [salt, hash]);
  await erpPool.end();

  let cpReady = false;
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${CP_PORT}/health/live`); if (r.status < 500) { cpReady = true; break; } } catch { /* ignore */ } await sleep(1000); }
  check('控制面就绪', cpReady);
  let erpReady = false;
  for (let i = 0; i < 90; i++) { try { const r = await fetch(`http://127.0.0.1:${ERP_PORT}/api/sale/list`); if (r.status < 500) { erpReady = true; break; } } catch { /* ignore */ } await sleep(2000); }
  check('ERP 后端就绪', erpReady);

  const login = await fetch(`http://127.0.0.1:${ERP_PORT}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'b055@iso.test', password: 'PassA!2026' }),
  });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0].replace(/^erp_token=/, '');
  check('ERP 登录成功', login.ok && Boolean(cookie), `status=${login.status}`);

  // 触发运行包加载（业务请求走 loadRuntimeBundles）
  const saleList = await fetch(`http://127.0.0.1:${ERP_PORT}/api/sale/list?page=1&items=5`, { headers: { authorization: `Bearer ${cookie}` } });
  check('业务请求触发运行包加载', saleList.status === 200, `status=${saleList.status}`);

  // 5. 控制面回读 ACK（等待异步上报）
  let acked = null;
  for (let i = 0; i < 30; i++) {
    const cpPool2 = new Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55432/${CP_DB}` });
    const rows = await cpPool2.query(`SELECT instance_id, release_version, checksum, app_version FROM runtime_delivery_acks WHERE tenant_id = $1`, [TENANT]);
    await cpPool2.end();
    if (rows.rows.length) { acked = rows.rows[0]; break; }
    await sleep(2000);
  }
  check('控制面收到 ERP 数据平面 ACK（runtime_delivery_acks）', Boolean(acked), JSON.stringify(acked));
  if (acked) {
    check('ACK 携带 instanceId/version/checksum/appVersion', acked.instance_id === 'erp-b055-test' && Number(acked.release_version) === VERSION && acked.checksum === CHECKSUM && acked.app_version === 'v9.9.9', JSON.stringify(acked));
  }

  // 6. runtime-observation：期望与观测一致（in_sync）
  const obs = await fetch(`http://127.0.0.1:${CP_PORT}/api/v1/tenants/${TENANT}/runtime-observation`, {
    headers: { authorization: 'Bearer ' + await platformToken() },
  }).catch(() => null);
  if (obs && obs.ok) {
    const body = await obs.json();
    const inst = (body.observed || []).find((o) => o.instance_id === 'erp-b055-test');
    check('runtime-observation 观测实例 in_sync（与期望一致）', Boolean(inst && inst.in_sync === true), JSON.stringify(body).slice(0, 200));
  } else {
    check('runtime-observation 观测实例 in_sync（与期望一致）', false, '观测接口不可用（权限/服务）');
  }

  killTree(erp.pid);
  killTree(cp.pid);
  console.log(JSON.stringify({ ok: results.every((r) => r.ok), suite: 'erp-runtime-ack', cases: results.length, failed: results.filter((r) => !r.ok).map((r) => r.name) }));
  if (!results.every((r) => r.ok)) process.exit(1);
}

/** 平台管理员 token（runtime-observation 需 release:read）。 */
async function platformToken() {
  const login = await fetch(`http://127.0.0.1:${CP_PORT}/api/v1/platform-auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'b051@lgct.local', password: 'B051AdminPass!2026' }),
  });
  return (await login.json()).accessToken;
}

main().catch((err) => {
  console.error('B-055 验证异常：', err?.stack || err);
  process.exit(1);
});
