// B-059：ERP 采用租户级服务凭证拉取/ACK 运行包——真实控制面 + 真实 ERP 后端跨系统联调。
// 覆盖：按租户令牌映射独立拉取与裁剪、ACK 凭证关联、未配置租户不拉取不 ACK、
//       凭证吊销后该租户拉取失败保持降级可用且不再 ACK、其他租户继续跟随新版本。
// 用法（先构建后端）：node node_modules/next/dist/bin/next build（或 npm run build）
//                     node scripts/e2e-data-plane-tenant-tokens.mjs
// 红线：仅隔离端口（CP PG 55441 / ERP PG 55442 / 控制面 4011 / ERP 后端 8897），绝不触碰 5432/8899。
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const CP_ROOT = 'C:\\lgct-control-plane';
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const TMP = process.env.TEMP || 'C:\\Temp';
const CP_PORT = 4011;
const ERP_PORT = 8897;
const CP_PG = 55441;
const ERP_PG = 55442;
const CP_URL = `postgresql://postgres@127.0.0.1:${CP_PG}/lgct_cp_iso`;
const ERP_URL = `postgresql://postgres@127.0.0.1:${ERP_PG}/lgct_erp_iso`;
const CP_API = `http://127.0.0.1:${CP_PORT}`;
const ERP_API = `http://127.0.0.1:${ERP_PORT}`;
const CP_TOKEN = 'b059-cp-admin-token-0123456789abcdef0123456789abcdef';
const CP_SECRET = 'b059-cp-jwt-secret-0123456789abcdef0123456789abcdef';
const CP_DP_TOKEN = 'b059-cp-global-dp-token-0123456789abcdef0123456789ab';
const ERP_JWT = 'b059-erp-jwt-secret-0123456789abcdef0123456789abcdef';
const CHECKSUM_V1 = 'a'.repeat(64);
const CHECKSUM_V2 = 'b'.repeat(64);
const T_A = 'b059a';
const T_B = 'b059b';
const T_C = 'b059c';
const INSTANCE = 'b059-inst-1';
const BUNDLE_FILE = join(TMP, 'b059-erp-runtime-bundles.json');

const results = [];
let cpPid = null;
let erpPid = null;
const pgStarted = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: Boolean(cond) });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond || !detail ? '' : ` | ${detail}`}`);
}
function killTree(pid) {
  if (!pid) return;
  try { spawnSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore' }); } catch { /* ignore */ }
}
async function cleanupPorts() {
  for (const port of [CP_PORT, ERP_PORT, CP_PG, ERP_PG]) {
    try {
      const out = spawnSync('netstat.exe', ['-ano', '-p', 'tcp'], { encoding: 'utf8' }).stdout || '';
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
async function startIsoPg(port, dataDir, dbName) {
  rmSync(dataDir, { recursive: true, force: true });
  mkdirSync(dataDir, { recursive: true });
  spawnSync(join(PG_BIN, 'initdb.exe'), ['-D', dataDir, '-U', 'postgres', '-E', 'UTF8'], { cwd: dataDir, stdio: 'ignore' });
  spawnSync(join(PG_BIN, 'pg_ctl.exe'), ['-D', dataDir, '-l', join(dataDir, 'pg.log'), '-o', `-p ${port} -h 127.0.0.1`, '-w', 'start'], { stdio: 'ignore' });
  pgStarted.push({ port, dataDir });
  const admin = new Pool({ connectionString: `postgresql://postgres@127.0.0.1:${port}/postgres` });
  for (let i = 0; i < 60; i++) { try { await admin.query('SELECT 1'); break; } catch { await sleep(500); } }
  await admin.query(`CREATE DATABASE ${dbName}`);
  admin.end();
}
async function stopIsoPgs() {
  for (const { port, dataDir } of pgStarted) {
    spawnSync(join(PG_BIN, 'pg_ctl.exe'), ['-D', dataDir, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' });
    rmSync(dataDir, { recursive: true, force: true });
    console.log(`[cleanup] 停止隔离 PG ${port} 并清理临时目录`);
  }
  pgStarted.length = 0;
}
async function waitReady(url, tries = 90) {
  for (let i = 0; i < tries; i++) {
    await sleep(1000);
    try { const r = await fetch(url); if (r.status < 500) return true; } catch { /* retry */ }
  }
  return false;
}

function tenantBundle(tenantId, modules) {
  return {
    tenant: { tenant_id: tenantId, status: 'active' },
    enabled_modules: modules,
    hidden_routes: [],
    frontend_routes: [],
    jobs: [],
  };
}

async function main() {
  await cleanupPorts();
  // 1. 控制面隔离 PG + 迁移 + 种子（三租户发布，第三租户不配给 ERP）
  await startIsoPg(CP_PG, join(TMP, 'b059-cp-pg-data'), 'lgct_cp_iso');
  spawnSync('node', ['-r', 'ts-node/register', 'src/database/migrate.ts'], {
    cwd: CP_ROOT, env: { ...process.env, DATABASE_URL: CP_URL, MIGRATIONS_DIR: join(CP_ROOT, 'migrations') }, stdio: 'ignore',
  });
  const cpDb = new Pool({ connectionString: CP_URL });
  await cpDb.query(`INSERT INTO industry_tags(tag, description) VALUES ('b059', 'test') ON CONFLICT DO NOTHING`);
  for (const [id, modules] of [
    [T_A, ['finance', 'inventory', 'master_data', 'platform', 'sales', 'procurement']],
    [T_B, ['finance', 'master_data', 'platform', 'sales']],
    [T_C, ['platform']],
  ]) {
    await cpDb.query(`INSERT INTO tenants(tenant_id, name, industry, status, db_mode) VALUES ($1,$2,'b059','active','shared_database_tenant_id')`, [id, id]);
    await cpDb.query(`INSERT INTO runtime_releases(release_id, tenant_id, version, status, bundle, checksum, published_at)
      VALUES ($1,$2,1,'published',$3::jsonb,$4,now())`, [`${id}-rel-1`, id, JSON.stringify(tenantBundle(id, modules)), CHECKSUM_V1]);
  }
  // 2. 控制面服务启动（真实 HTTP，:4011）
  cpPid = spawn('node', ['-r', 'ts-node/register', 'src/main.ts'], {
    cwd: CP_ROOT,
    env: {
      ...process.env, PORT: String(CP_PORT), NODE_ENV: 'test', DATABASE_URL: CP_URL,
      ADMIN_API_TOKEN: CP_TOKEN, PLATFORM_AUTH_SECRET: CP_SECRET, DATA_PLANE_TOKEN: CP_DP_TOKEN,
      CONTROL_WORKER_ENABLED: 'false', ERP_BASE_URL: '', ERP_CONTROL_PLANE_TOKEN: '',
      MIGRATIONS_DIR: join(CP_ROOT, 'migrations'),
    },
    stdio: 'ignore',
  }).pid;
  if (!await waitReady(`${CP_API}/health/ready`)) throw new Error('control plane not ready');

  // 3. 通过控制面真实 API 签发租户级服务凭证（A/A-023 契约）
  const issue = async (name, tenantId) => {
    const r = await fetch(`${CP_API}/api/v1/platform-service-credentials`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-token': CP_TOKEN },
      body: JSON.stringify({ name, scopes: ['release:read'], tenantId }),
    });
    const body = await r.json();
    if (r.status !== 201) throw new Error(`签发 ${name} 失败 HTTP ${r.status}: ${JSON.stringify(body).slice(0, 200)}`);
    return body;
  };
  const credA = await issue('b059-erp-a', T_A);
  const credB = await issue('b059-erp-b', T_B);
  check('控制面真实签发两个租户级服务凭证', credA.token?.startsWith('lgcts_') && credB.token?.startsWith('lgcts_') && credA.tenantId === T_A && credB.tenantId === T_B);

  // 4. ERP 隔离 PG + 迁移 + 双租户账号
  await startIsoPg(ERP_PG, join(TMP, 'b059-erp-pg-data'), 'lgct_erp_iso');
  spawnSync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: ERP_URL }, stdio: 'ignore' });
  const erpDb = new Pool({ connectionString: ERP_URL });
  const salt = 'salt-b059-1234';
  const hash = await bcrypt.hash(salt + 'PassB059!', 10);
  await erpDb.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_a','A 管理员','a-b059@iso.test','owner',true,'${T_A}'),
    ('admin_b','B 管理员','b-b059@iso.test','owner',true,'${T_B}')`);
  await erpDb.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_a','admin_a',$1,$2,'[]'::jsonb), ('pw_b','admin_b',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await erpDb.end();

  // 5. ERP 后端启动：租户级令牌映射 + 快 TTL（吊销测试用）
  const tokensJson = JSON.stringify({ [T_A]: credA.token, [T_B]: credB.token });
  erpPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: {
      ...process.env, PORT: String(ERP_PORT), DATABASE: ERP_URL, JWT_SECRET: ERP_JWT,
      NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true',
      LGCT_CONTROL_PLANE_URL: CP_API, LGCT_DATA_PLANE_TOKENS: tokensJson,
      LGCT_RUNTIME_TTL_MS: '2000', ERP_INSTANCE_ID: INSTANCE, LGCT_RUNTIME_BUNDLE_FILE: BUNDLE_FILE,
      SERVER_ADMIN_USER: 'server-admin', SERVER_ADMIN_PASSWORD: 'ServerAdmin!2026',
    },
    stdio: 'ignore',
  }).pid;
  if (!await waitReady(`${ERP_API}/api/health`)) throw new Error('ERP backend not ready');

  // 6. 双租户登录触发按租户拉取 + ACK
  const login = async (email, password) => {
    const r = await fetch(`${ERP_API}/api/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    return { status: r.status, token: (r.headers.get('set-cookie') || '').split(';')[0].replace(/^erp_token=/, ''), body: await r.json() };
  };
  const a = await login('a-b059@iso.test', 'PassB059!');
  const b = await login('b-b059@iso.test', 'PassB059!');
  check('双租户登录成功', a.status === 200 && b.status === 200 && a.token && b.token);
  const modsA = a.body?.result?.tenantRuntime?.enabledModules;
  const modsB = b.body?.result?.tenantRuntime?.enabledModules;
  check('租户 A 运行包裁剪生效（含 procurement）', Array.isArray(modsA) && modsA.includes('procurement'), JSON.stringify(modsA));
  check('租户 B 运行包裁剪生效（不含 procurement）', Array.isArray(modsB) && !modsB.includes('procurement'), JSON.stringify(modsB));

  // 等待异步 ACK 落库
  const obsOf = async (tenantId) => {
    const r = await fetch(`${CP_API}/api/v1/tenants/${tenantId}/runtime-observation`, { headers: { 'x-admin-token': CP_TOKEN } });
    return (await r.json());
  };
  let obsA = null;
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    obsA = await obsOf(T_A);
    if (obsA.observed?.length) break;
  }
  const obsB = await obsOf(T_B);
  const obsC = await obsOf(T_C);
  check('控制面观测到租户 A 的 ACK 且关联其凭证', obsA.observed?.length === 1 && obsA.observed[0].service_credential_id === credA.id
    && obsA.observed[0].instance_id === INSTANCE && obsA.observed[0].in_sync === true, JSON.stringify(obsA.observed));
  check('控制面观测到租户 B 的 ACK 且关联其凭证', obsB.observed?.length === 1 && obsB.observed[0].service_credential_id === credB.id && obsB.observed[0].in_sync === true, JSON.stringify(obsB.observed));
  check('未配置租户 C 不产生任何拉取/ACK', (obsC.observed?.length || 0) === 0, JSON.stringify(obsC));

  // 7. ERP 本地合并缓存只含已配置租户（fail-closed 隔离）
  const merged = JSON.parse(readFileSync(BUNDLE_FILE, 'utf8'));
  const mergedKeys = Object.keys(merged.bundles || {}).sort();
  check('ERP 本地文档只含已配置租户的 bundle', JSON.stringify(mergedKeys) === JSON.stringify([T_A, T_B].sort()), JSON.stringify(mergedKeys));

  // 8. 吊销租户 B 凭证（真实双人审批 + Step-up 门禁路径）
  // 控制面无预置管理员：用 bootstrap 令牌创建 super_admin 用户后走真实登录
  const mk = async (email) => {
    const r = await fetch(`${CP_API}/api/v1/platform-users`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-token': CP_TOKEN },
      body: JSON.stringify({ email, password: 'B059CpAdmin!2026', displayName: 'ops', roles: ['super_admin'] }),
    });
    return r.status;
  };
  await mk('b059-cp-admin@example.invalid');
  await mk('b059-cp-reviewer@example.invalid');
  const adminJwt = (await (await fetch(`${CP_API}/api/v1/platform-auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'b059-cp-admin@example.invalid', password: 'B059CpAdmin!2026' }),
  })).json()).accessToken;
  const revJwt = (await (await fetch(`${CP_API}/api/v1/platform-auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'b059-cp-reviewer@example.invalid', password: 'B059CpAdmin!2026' }),
  })).json()).accessToken;
  const binding = { action: 'service-credential.revoke', resourceId: credB.id };
  const challenge = await (await fetch(`${CP_API}/api/v1/auth/step-up`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${adminJwt}` },
    body: JSON.stringify(binding),
  })).json();
  const approval = await (await fetch(`${CP_API}/api/v1/high-risk-approvals`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${adminJwt}` },
    body: JSON.stringify({ ...binding, resourceType: 'platform_service_credential', payload: { reason: 'B-059 吊销验证' } }),
  })).json();
  const approve = await fetch(`${CP_API}/api/v1/high-risk-approvals/${approval.approval_id}/approve`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${revJwt}` },
  });
  check('双人审批批准租户 B 凭证吊销', approve.status === 201, `status=${approve.status}`);
  const revoke = await fetch(`${CP_API}/api/v1/high-risk-actions/service-credentials/${credB.id}/revoke`, {
    method: 'POST', headers: {
      'content-type': 'application/json', authorization: `Bearer ${adminJwt}`,
      'x-step-up-token': challenge.token, 'x-dual-approval-id': approval.approval_id,
    },
  });
  check('租户 B 凭证已吊销（gated 路径）', revoke.status === 200, `status=${revoke.status}`);

  // 9. 版本推进 + TTL 过期后重拉：A 跟随 v2 并 ACK；B 拉取失败保持降级且不再 ACK
  await cpDb.query(`UPDATE runtime_releases SET version=2, checksum=$2 WHERE tenant_id=$1 AND version=1`, [T_A, CHECKSUM_V2]);
  const bAcksBefore = (await obsOf(T_B)).observed.length;
  await sleep(2600); // 越过 LGCT_RUNTIME_TTL_MS=2000
  const a2 = await login('a-b059@iso.test', 'PassB059!');
  const b2 = await login('b-b059@iso.test', 'PassB059!');
  check('吊销后双租户登录仍可用（B 保持降级可用）', a2.status === 200 && b2.status === 200);
  let obsA2 = null;
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    obsA2 = await obsOf(T_A);
    if (obsA2.observed?.[0]?.version === 2) break;
  }
  check('租户 A 在凭证未动情况下跟随 v2 并 ACK（in_sync）', obsA2?.observed?.[0]?.version === 2 && obsA2?.observed?.[0]?.in_sync === true, JSON.stringify(obsA2));
  await sleep(2500);
  const obsB2 = await obsOf(T_B);
  check('吊销后租户 B 不再产生新 ACK（观测行数不变）', obsB2.observed.length === bAcksBefore, `before=${bAcksBefore} after=${obsB2.observed.length}`);
  // B-061（L4）：显式断言 B 降级后其上次有效运行包内容仍保留在本地文档
  const mergedAfter = JSON.parse(readFileSync(BUNDLE_FILE, 'utf8'));
  check('吊销后租户 B 降级内容仍在（上次有效运行包保留）', mergedAfter.bundles?.[T_B]?.enabled_modules?.includes('finance') === true, JSON.stringify(Object.keys(mergedAfter.bundles || {})));

  // 10. 汇总
  const passed = results.filter((r) => r.ok).length;
  console.log(`B-059 data-plane tenant tokens pass=${passed} fail=${results.length - passed} skip=0`);
  if (passed !== results.length) process.exitCode = 1;
}

main()
  .catch((error) => { console.error('FAIL', error?.message || error); process.exitCode = 1; })
  .finally(async () => {
    killTree(erpPid);
    killTree(cpPid);
    await stopIsoPgs();
    await sleep(800);
  });
