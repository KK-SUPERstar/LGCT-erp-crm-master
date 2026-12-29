// B-017：ERP 多租户隔离端到端验证（隔离 PG + 真实迁移 + 真实 HTTP + PG 双重核对）
// 覆盖：002/003 迁移与 REQUIRED_MIGRATIONS 自检；跨租户读写隔离；伪造 x-tenant-id 无效（JWT tid 优先）。
// 用法（必须在单次命令内跑完，工具调用间进程会被回收）：
//   node scripts/verify-tenant-isolation.mjs
// 环境要求：Node 22+、便携 PostgreSQL（initdb/pg_ctl）、bcryptjs/pg（next-backend/node_modules）。
import { spawnSync, spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync, rmSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PROGRESS = process.env.B017_PROGRESS || 'C:\\Users\\cloud_user\\AppData\\Local\\Temp\\b017-progress.log';
function progress(msg) {
  try { appendFileSync(PROGRESS, `[${new Date().toISOString()}] ${msg}\n`); } catch { /* ignore */ }
  console.log(`[progress] ${msg}`);
}

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55435;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-erp-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const BASE = 'http://127.0.0.1:8891';
const JWT_SECRET = 'b017-isolation-verify-secret-0123456789abcdef';

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: Boolean(cond) });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond || !detail ? '' : ` | ${detail}`}`);
}
function sync(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { stdio: 'ignore', ...opts });
}

async function pgReady() {
  const pool = new Pool({ connectionString: `postgresql://postgres@127.0.0.1:${PG_PORT}/postgres` });
  for (let i = 0; i < 60; i++) {
    try { await pool.query('SELECT 1'); return pool; } catch { await sleep(500); }
  }
  throw new Error('PG 未就绪');
}

async function main() {
  // 1. 隔离 PG（55435，绝不触碰生产 5432/8899）
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  sync(join(PG_BIN, 'initdb.exe'), ['-D', DATA_DIR, '-U', 'postgres', '-E', 'UTF8'], { cwd: DATA_DIR });
  sync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-l', join(DATA_DIR, 'pg.log'), '-o', `-p ${PG_PORT} -h 127.0.0.1`, '-w', 'start']);
  const adminPool = await pgReady();
  await adminPool.query(`CREATE DATABASE lgct_erp_iso`);
  await adminPool.end();
  progress('PG ready + database created');

  // 2. 迁移 000-003
  const env = { ...process.env, DATABASE: DB_URL };
  progress('running migrations 000-003');
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env });
  progress('migrations done');
  const migPool = new Pool({ connectionString: DB_URL });
  const applied = (await migPool.query(`SELECT version FROM schema_migrations ORDER BY version`)).rows.map((r) => r.version);
  const REQUIRED = ['000_baseline', '001_order_number_unique', '002_tenant_isolation', '003_receivablesettlements_tenant'];
  check('REQUIRED_MIGRATIONS 自检：四个必需版本全部应用', REQUIRED.every((v) => applied.includes(v)), `applied=${applied.join(',')}`);
  const tenantCols = await migPool.query(
    `SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_schema='public' AND column_name='tenant_id'
        AND table_name IN ('clients','suppliers','products','inventories','sales','purchases','invoices','payments','paymentouts','receivablesettlements','quotes','opportunities')`
  );
  check('002/003 租户列落地：12 张核心表含 tenant_id', tenantCols.rows[0].n === 12, `n=${tenantCols.rows[0].n}`);

  // 3. 种子：双租户管理员 + 数据
  const saltA = 'salt-a-1234', saltB = 'salt-b-5678';
  const hashA = await bcrypt.hash(saltA + 'PassA!2026', 10);
  const hashB = await bcrypt.hash(saltB + 'PassB!2026', 10);
  await migPool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_a','租户A管理员','a@iso.test','owner',true,'tenant-a-001'),
    ('admin_b','租户B管理员','b@iso.test','owner',true,'tenant-b-001')`);
  await migPool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_a','admin_a',$1,$2,'[]'::jsonb), ('pw_b','admin_b',$3,$4,'[]'::jsonb)`, [saltA, hashA, saltB, hashB]);
  await migPool.query(`INSERT INTO "clients" ("_id","name","tenant_id","removed") VALUES
    ('client_a','A-only客户','tenant-a-001',false), ('client_b','B-only客户','tenant-b-001',false)`);
  await migPool.query(`INSERT INTO "products" ("_id","name","barcode","stock","tenant_id","removed") VALUES
    ('product_a','A-only商品','BC-A',10,'tenant-a-001',false), ('product_b','B-only商品','BC-B',20,'tenant-b-001',false)`);
  await migPool.end();
  progress('seed done');

  // 4. 启动 ERP 后端（隔离端口 8891；stdio inherit 避免管道缓冲阻塞）
  const server = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...env, PORT: '8891', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'inherit',
  });
  let backendReady = false;
  for (let i = 0; i < 120; i++) {
    if (i % 10 === 0) progress(`waiting backend ready (${i}s)`);
    await sleep(1000);
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.status < 500) { backendReady = true; break; }
    } catch { /* retry */ }
  }
  check('ERP 后端在隔离库启动（:8891）', backendReady);
  if (!backendReady) { server.kill(); throw new Error('backend not ready'); }

  // 5. HTTP 隔离验证（token 走 HttpOnly Cookie：erp_token）
  async function loginAs(email, password) {
    const r = await fetch(`${BASE}/api/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const setCookie = r.headers.get('set-cookie') || '';
    return { status: r.status, token: setCookie.split(';')[0].replace(/^erp_token=/, '') };
  }
  async function apiGet(token, pathname, headers = {}) {
    const r = await fetch(`${BASE}${pathname}`, { headers: { authorization: `Bearer ${token}`, ...headers } });
    return { status: r.status, body: await r.json().catch(() => null) };
  }
  async function apiPost(token, pathname, payload, headers = {}) {
    const r = await fetch(`${BASE}${pathname}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(payload),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  }
  const namesOf = (body) => (Array.isArray(body?.result) ? body.result : Array.isArray(body?.data) ? body.data : []).map((c) => c.name);

  const a = await loginAs('a@iso.test', 'PassA!2026');
  const b = await loginAs('b@iso.test', 'PassB!2026');
  check('租户A/B 登录签发 JWT（HttpOnly Cookie）', a.status === 200 && b.status === 200 && a.token && b.token, `a=${a.status} b=${b.status}`);

  const aClients = await apiGet(a.token, '/api/client/list');
  const bClients = await apiGet(b.token, '/api/client/list');
  const aClientNames = namesOf(aClients.body);
  const bClientNames = namesOf(bClients.body);
  check('租户A 客户列表仅见本租户数据', aClients.status === 200 && aClientNames.includes('A-only客户') && !aClientNames.includes('B-only客户'), `names=${aClientNames}`);
  check('租户B 客户列表仅见本租户数据', bClients.status === 200 && bClientNames.includes('B-only客户') && !bClientNames.includes('A-only客户'), `names=${bClientNames}`);

  const aProducts = await apiGet(a.token, '/api/product/list');
  const bProducts = await apiGet(b.token, '/api/product/list');
  const aProductNames = namesOf(aProducts.body);
  const bProductNames = namesOf(bProducts.body);
  check('租户A 商品列表仅见本租户数据', aProducts.status === 200 && aProductNames.includes('A-only商品') && !aProductNames.includes('B-only商品'), `names=${aProductNames}`);
  check('租户B 商品列表仅见本租户数据', bProducts.status === 200 && bProductNames.includes('B-only商品') && !bProductNames.includes('A-only商品'), `names=${bProductNames}`);

  const crossRead = await apiGet(a.token, '/api/client/read?id=client_b', { 'x-tenant-id': 'tenant-b-001' });
  check('伪造 x-tenant-id 无效：JWT tid 优先，跨租户读取被拒（404）', crossRead.status === 404, `status=${crossRead.status}`);

  const created = await apiPost(a.token, '/api/client/create', { name: 'A新建客户', phone: '100' });
  check('租户A 创建客户成功（服务端写入 JWT 租户）', created.status === 200 || created.status === 201, `status=${created.status}`);

  const aListAgain = await apiGet(a.token, '/api/client/list');
  const namesAfter = namesOf(aListAgain.body);
  check('租户A 列表含新建数据且不含租户B 数据', namesAfter.includes('A新建客户') && !namesAfter.includes('B-only客户'), `names=${namesAfter}`);

  // 6. PG 双重核对
  const verifyPool = new Pool({ connectionString: DB_URL });
  const rows = await verifyPool.query(`SELECT name, tenant_id FROM "clients" WHERE "removed" = false ORDER BY name`);
  const byName = Object.fromEntries(rows.rows.map((r) => [r.name, r.tenant_id]));
  check('PG 核对：A新建客户归属 tenant-a-001', byName['A新建客户'] === 'tenant-a-001', JSON.stringify(byName));
  check('PG 核对：B-only客户归属 tenant-b-001', byName['B-only客户'] === 'tenant-b-001');
  const leak = await verifyPool.query(
    `SELECT (SELECT count(*) FROM "clients" WHERE tenant_id='tenant-a-001' AND name='B-only客户')::int AS a_sees_b,
            (SELECT count(*) FROM "clients" WHERE tenant_id='tenant-b-001' AND name='A-only客户')::int AS b_sees_a`
  );
  check('PG 核对：无跨租户数据泄漏', leak.rows[0].a_sees_b === 0 && leak.rows[0].b_sees_a === 0, JSON.stringify(leak.rows[0]));
  await verifyPool.end();

  server.kill();
  const okAll = results.every((r) => r.ok);
  console.log(JSON.stringify({ ok: okAll, suite: 'erp-tenant-isolation', cases: results.length, failed: results.filter((r) => !r.ok).map((r) => r.name) }));
  if (!okAll) process.exitCode = 1;
}

main().catch(async (err) => {
  progress(`FAILED: ${err?.message || err}`);
  console.error('验证失败:', err?.message || err);
  process.exitCode = 1;
}).finally(() => {
  progress('cleanup: stop PG + remove data dir');
  try { spawnSync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', timeout: 30_000 }); } catch { /* ignore */ }
  try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
  progress('cleanup done');
});
