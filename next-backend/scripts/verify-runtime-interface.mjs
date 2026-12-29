// B-018：tenant-runtime 接口化端到端验证（真实控制平面 + 真实 ERP 后端）
// 覆盖：控制平面 GET /api/v1/runtime-bundles 实时拉取、ETag 304、TTL 节流与刷新、
//       控制平面不可用降级本地缓存、disabled 租户登录与业务 API 拒绝、default 兼容回退。
// 用法（单次命令内跑完）：node scripts/verify-runtime-interface.mjs
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55432;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-cp-iso-data');
const CP_URL = 'postgresql://postgres@127.0.0.1:55432/lgct_control_plane';
const ERP_URL = 'postgresql://postgres@127.0.0.1:55432/lgct_erp_iso';
const CP_DIR = 'C:\\lgct-control-plane';
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const RUNNER = join(BACKEND, 'scripts', '.b018-runner.mjs');
const CP_BASE = 'http://127.0.0.1:4010';
const ERP_BASE = 'http://127.0.0.1:8892';
const JWT_SECRET = 'b018-interface-verify-secret-0123456789abcdef';
const BUNDLE_FILE = join(TMP, 'b018-runtime-bundles.json');
const RT_FILE = pathToFileURL(join(BACKEND, 'src/lib/tenant-runtime.ts')).href;

const results = [];
let cpPid = null;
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
function lastJson(out) {
  return JSON.parse(out.trim().split('\n').pop());
}

async function main() {
  // 1. 隔离 PG（55432；ERP 库与 B-017 的 55435 分开，绝不触碰生产 5432）
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  sync(join(PG_BIN, 'initdb.exe'), ['-D', DATA_DIR, '-U', 'postgres', '-E', 'UTF8'], { cwd: DATA_DIR });
  sync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-l', join(DATA_DIR, 'pg.log'), '-o', `-p ${PG_PORT} -h 127.0.0.1`, '-w', 'start']);
  const adminPool = new Pool({ connectionString: `postgresql://postgres@127.0.0.1:${PG_PORT}/postgres` });
  for (let i = 0; i < 60; i++) { try { await adminPool.query('SELECT 1'); break; } catch { await sleep(500); } }
  await adminPool.query('CREATE DATABASE lgct_control_plane');
  await adminPool.query('CREATE DATABASE lgct_erp_iso');
  await adminPool.end();
  check('隔离 PostgreSQL 启动（55432，双库：控制平面 + ERP）', true);

  // 2. 控制平面：迁移 + 种子 + 发布一条零售租户 runtime release（直接 SQL 播种，绕过审批流）
  const cpEnv = { ...process.env, DATABASE_URL: CP_URL };
  sync('node', ['dist/database/migrate.js'], { cwd: CP_DIR, env: cpEnv });
  sync('node', ['dist/ops/seed-lab.js'], { cwd: CP_DIR, env: cpEnv });
  sync('node', ['dist/ops/seed-platform-admin.js'], {
    cwd: CP_DIR,
    env: { ...cpEnv, PLATFORM_ADMIN_EMAIL: 'admin@lgct.local', PLATFORM_ADMIN_PASSWORD: 'LabAdmin!2026', PLATFORM_ADMIN_NAME: '平台管理员' },
  });
  const cpPool = new Pool({ connectionString: CP_URL });
  const retailBundle = {
    tenant: { tenant_id: 'tenant-retail-001', name: '零售租户', industry: 'retail', status: 'active' },
    enabled_modules: ['finance', 'inventory', 'master_data', 'platform', 'sales'],
    module_versions: {},
    capabilities: [],
    process_versions: {},
    strategy_versions: {},
    frontend_routes: ['finance', 'inventory', 'product', 'customer', 'sale', 'pos'],
    hidden_routes: ['opportunities'],
    jobs: ['backup.scheduler'],
    source_files: [],
  };
  await cpPool.query(
    `INSERT INTO runtime_releases (release_id, tenant_id, version, status, bundle, checksum, created_at, published_at)
     VALUES ('rel-retail-1', 'tenant-retail-001', 1, 'published', $1::jsonb, 'b018-test-checksum', now(), now())
     ON CONFLICT (release_id) DO UPDATE SET status='published', published_at=now()`,
    [JSON.stringify(retailBundle)],
  );
  // seed-lab 创建的租户为 draft；发布快照只含 active 租户，这里置为 active
  await cpPool.query(`UPDATE tenants SET status = 'active' WHERE tenant_id = 'tenant-retail-001'`);
  await cpPool.end();
  check('控制平面就绪：已发布零售租户 runtime release', true);

  // 3. 启动控制平面（:4010）
  const cp = spawn('node', ['dist/main.js'], {
    cwd: CP_DIR,
    env: { ...cpEnv, PORT: '4010', NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'ignore',
  });
  cpPid = cp.pid;
  let cpReady = false;
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    try { const r = await fetch(`${CP_BASE}/api/v1/tenants`); if (r.status < 500) { cpReady = true; break; } } catch { /* retry */ }
  }
  check('控制平面启动（:4010）', cpReady);
  if (!cpReady) { cp.kill(); throw new Error('control plane not ready'); }

  // 4. tenant-runtime 接口模式（runner 放在 next-backend/scripts 下，裸导入可解析依赖）
  const runRuntime = (script) => {
    writeFileSync(RUNNER,
      `process.env.LGCT_CONTROL_PLANE_URL = ${JSON.stringify(CP_BASE)};\n` +
      `process.env.LGCT_RUNTIME_TTL_MS = '1000';\n` +
      `process.env.LGCT_RUNTIME_BUNDLE_FILE = ${JSON.stringify(BUNDLE_FILE)};\n` +
      `const rt = await import(${JSON.stringify(RT_FILE)});\n` +
      `const out = await (${script});\nconsole.log(JSON.stringify(out));\n`);
    const r = spawnSync('node', [RUNNER], { cwd: BACKEND, stdio: 'pipe', encoding: 'utf8' });
    return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
  };

  let step = runRuntime(`(async () => {
    const doc = await rt.loadRuntimeBundles();
    return {
      source: rt.getRuntimeSource(),
      retail: Boolean(doc?.bundles?.['tenant-retail-001']),
      modules: doc?.bundles?.['tenant-retail-001']?.enabled_modules,
      jobs: doc?.bundles?.['tenant-retail-001']?.jobs,
      hidden: doc?.bundles?.['tenant-retail-001']?.hidden_routes,
    };
  })()`);
  const first = lastJson(step.out);
  check('接口模式：实时拉取控制平面快照（source=control-plane）', step.code === 0 && first.source === 'control-plane', step.err.slice(0, 200));
  check('接口模式：零售租户模块/任务/隐藏路由生效',
    Array.isArray(first.modules) && first.modules.includes('sales') && first.jobs.includes('backup.scheduler') && first.hidden.includes('opportunities'),
    JSON.stringify(first));

  step = runRuntime(`(async () => {
    const a = await rt.loadRuntimeBundles();
    const b = await rt.loadRuntimeBundles();
    return { throttled: JSON.stringify(a) === JSON.stringify(b), source: rt.getRuntimeSource() };
  })()`);
  const ttl = lastJson(step.out);
  check('接口模式：TTL 内重复调用返回同一文档（节流）', ttl.throttled === true && ttl.source === 'control-plane', JSON.stringify(ttl));

  // ETag：控制平面 If-None-Match → 304（直接 HTTP 核对）
  const direct1 = await fetch(`${CP_BASE}/api/v1/runtime-bundles`);
  const etagResp = await fetch(`${CP_BASE}/api/v1/runtime-bundles`, { headers: { 'if-none-match': direct1.headers.get('etag') } });
  check('控制平面 ETag 语义：If-None-Match 命中返回 304', direct1.status === 200 && etagResp.status === 304, `first=${direct1.status} again=${etagResp.status}`);

  // TTL 到期 + 控制平面数据变化 → 重新拉取可见新数据
  const bumpPool = new Pool({ connectionString: CP_URL });
  await bumpPool.query("UPDATE runtime_releases SET version = 2 WHERE release_id = 'rel-retail-1'");
  await bumpPool.end();
  await sleep(1200);
  step = runRuntime(`(async () => {
    const doc = await rt.loadRuntimeBundles();
    return { version: doc?.release_versions?.['tenant-retail-001'], source: rt.getRuntimeSource() };
  })()`);
  const refreshed = lastJson(step.out);
  check('接口模式：TTL 到期后重新拉取可见控制平面新数据（version=2）', refreshed.version === 2 && refreshed.source === 'control-plane', JSON.stringify(refreshed));

  // 5. 控制平面不可用 → 降级本地缓存文件
  cp.kill();
  await sleep(1500);
  step = runRuntime(`(async () => {
    const doc = await rt.loadRuntimeBundles();
    return { source: rt.getRuntimeSource(), retail: Boolean(doc?.bundles?.['tenant-retail-001']) };
  })()`);
  const fallback = lastJson(step.out);
  check('接口模式：控制平面不可用降级本地缓存（source=file，文档仍有效）', fallback.source === 'file' && fallback.retail === true, JSON.stringify(fallback));
  check('接口模式：降级时写盘缓存文件存在', existsSync(BUNDLE_FILE));

  // 6. disabled 租户门禁（文件模式含 disabled 租户）+ 真实 HTTP 登录/业务 API 拒绝
  const fileBundle = {
    schema: 'lgct.runtime-bundles/v1',
    bundles: {
      'tenant-retail-001': retailBundle,
      'tenant-disabled-001': {
        tenant: { tenant_id: 'tenant-disabled-001', status: 'disabled' },
        enabled_modules: ['finance', 'master_data', 'platform', 'sales'],
        hidden_routes: [],
        frontend_routes: ['sale'],
        jobs: ['backup.scheduler'],
      },
    },
  };
  writeFileSync(BUNDLE_FILE, JSON.stringify(fileBundle, null, 2), 'utf8');

  // ERP 库：迁移 000-003 + 双租户管理员
  const env = { ...process.env, DATABASE: ERP_URL, DATABASE_URL: ERP_URL };
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env });
  const erpPool = new Pool({ connectionString: ERP_URL });
  const saltA = 'salt-a-1234';
  const hashA = await bcrypt.hash(saltA + 'PassA!2026', 10);
  await erpPool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_retail','零售管理员','retail@iso.test','owner',true,'tenant-retail-001'),
    ('admin_disabled','停用租户管理员','disabled@iso.test','owner',true,'tenant-disabled-001')
    ON CONFLICT ("_id") DO NOTHING`);
  await erpPool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_retail','admin_retail',$1,$2,'[]'::jsonb), ('pw_disabled','admin_disabled',$3,$4,'[]'::jsonb)
    ON CONFLICT ("_id") DO NOTHING`, [saltA, hashA, saltA, hashA]);
  await erpPool.end();

  const erp = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...env, PORT: '8892', DATABASE: ERP_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', LGCT_RUNTIME_BUNDLE_FILE: BUNDLE_FILE },
    stdio: 'inherit',
  });
  erpPid = erp.pid;
  let erpReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${ERP_BASE}/api/health`); if (r.status < 500) { erpReady = true; break; } } catch { /* retry */ }
  }
  check('ERP 后端启动（文件模式 bundle，:8892）', erpReady);
  if (erpReady) {
    const login = async (email, password) => {
      const r = await fetch(`${ERP_BASE}/api/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      return { status: r.status, body: await r.json().catch(() => null), cookie: r.headers.get('set-cookie') || '' };
    };
    const disabledLogin = await login('disabled@iso.test', 'PassA!2026');
    check('disabled 租户登录被拒（403 租户已停用）', disabledLogin.status === 403 && /停用/.test(disabledLogin.body?.message || ''), `status=${disabledLogin.status}`);
    const okLogin = await login('retail@iso.test', 'PassA!2026');
    check('启用租户登录成功', okLogin.status === 200, `status=${okLogin.status}`);
    const bearer = okLogin.cookie.split(';')[0].replace(/^erp_token=/, '');
    const list = await fetch(`${ERP_BASE}/api/client/list`, { headers: { authorization: `Bearer ${bearer}` } });
    check('启用租户业务 API 可用（client/list 200）', list.status === 200, `status=${list.status}`);

    // 伪造 disabled 租户 JWT（旧令牌/令牌窃取场景）：注入 loggedSessions 绕过会话校验，
    // 验证租户可用性门禁仍以 403 拒绝
    const jwtMod = await import('jsonwebtoken').catch(() => null);
    if (jwtMod) {
      const forgedToken = jwtMod.default.sign({ id: 'admin_disabled', tid: 'tenant-disabled-001' }, JWT_SECRET, { expiresIn: '1h' });
      const sessionPool = new Pool({ connectionString: ERP_URL });
      await sessionPool.query(
        `UPDATE "adminpasswords" SET "loggedSessions" = COALESCE("loggedSessions", '[]'::jsonb) || to_jsonb($1::text) WHERE "user" = 'admin_disabled'`,
        [forgedToken],
      );
      await sessionPool.end();
      const r = await fetch(`${ERP_BASE}/api/client/list`, { headers: { authorization: `Bearer ${forgedToken}` } });
      check('disabled 租户伪造 JWT（有效会话）访问业务 API 仍被拒（403）', r.status === 403, `status=${r.status}`);
    } else {
      check('disabled 租户伪造 JWT（有效会话）访问业务 API 仍被拒（403）', false, 'jsonwebtoken 不可用');
    }
  }
  erp.kill();

  // 7. default 兼容回退（模块级）
  step = runRuntime(`(async () => {
    process.env.LGCT_CONTROL_PLANE_URL = '';
    const doc = await rt.loadRuntimeBundles();
    return {
      defaultUsable: rt.isTenantUsable('default'),
      defaultModules: rt.effectiveModulesForTenant('default', ['sale', 'purchase', 'staff']),
      legacySummary: rt.getTenantRuntimeSummary('default'),
    };
  })()`);
  const def = lastJson(step.out);
  check('default 存量租户兼容回退（不裁剪、可用）',
    def.defaultUsable === true && JSON.stringify(def.defaultModules) === '["sale","purchase","staff"]' && def.legacySummary.enforced === false,
    JSON.stringify(def));

  const okAll = results.every((r) => r.ok);
  console.log(JSON.stringify({ ok: okAll, suite: 'erp-runtime-interface', cases: results.length, failed: results.filter((r) => !r.ok).map((r) => r.name) }));
  if (!okAll) process.exitCode = 1;
}

main().catch((err) => {
  console.error('验证失败:', err?.message || err);
  process.exitCode = 1;
}).finally(() => {
  killTree(cpPid);
  killTree(erpPid);
  try { rmSync(RUNNER, { force: true }); } catch { /* ignore */ }
  try { spawnSync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', timeout: 30_000 }); } catch { /* ignore */ }
  try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
  try { rmSync(BUNDLE_FILE, { force: true }); } catch { /* ignore */ }
});
