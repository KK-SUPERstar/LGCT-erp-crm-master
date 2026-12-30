// B-058：客户信用占用口径统一与逾期应收敞口投影验证。
// 覆盖：信用已用口径统一（排除 cancelled/draft）、credit-exposure 只读投影
// （usedAmount/outstanding/账龄分桶 current/30/60/90+/逾期金额/逾期单数）、单客户过滤。
// 隔离环境：隔离 PG 55432（lgct_b058_erp），不碰生产 5432/8899。
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool, Client } from 'pg';

const ERP_PORT = 8812;
const ERP_DB = 'lgct_b058_erp';
const JWT_SECRET = 'b058-erp-jwt-secret-0123456789abcdef';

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
  if (await waitPgUp(2000)) return;
  const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
  const DATA_DIR = 'C:\\Users\\cloud_user\\AppData\\Local\\Temp\\lgct-a014-pg';
  if (existsSync(join(DATA_DIR, 'postmaster.pid'))) rmSync(join(DATA_DIR, 'postmaster.pid'), { force: true });
  spawnSync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-o', '-p 55432', '-l', 'C:\\Users\\cloud_user\\AppData\\Local\\Temp\\lgct-pg-55432.log', 'start'], { stdio: 'ignore' });
  if (!await waitPgUp(30_000)) throw new Error('隔离 PostgreSQL 启动失败');
}

async function main() {
  await ensurePg();
  // 1. ERP 隔离库 + 迁移
  const adminPool = new Pool({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:55432/postgres' });
  try { await adminPool.query(`CREATE DATABASE ${ERP_DB}`); } catch (e) { if (!/already exists/.test(String(e.message))) throw e; }
  await adminPool.end();
  const erpEnv = { ...process.env, DATABASE: `postgresql://postgres:postgres@127.0.0.1:55432/${ERP_DB}`, NEXT_TELEMETRY_DISABLED: '1' };
  const mig = spawnSync('node', ['db/migrate.js'], { cwd: 'C:\\LGCT-erp-crm-master\\next-backend', env: erpEnv, stdio: 'ignore', encoding: 'utf8' });
  check('ERP 隔离库迁移完成', mig.status === 0, `exit=${mig.status}`);

  // 2. 种子：客户（额度 1000、账期 30 天）+ 销售（未收余额按账龄分桶）+ draft/cancelled
  const db = new Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55432/${ERP_DB}` });
  await db.query(`DELETE FROM "sales" WHERE "client" = 'c_b058'`);
  await db.query(`DELETE FROM "clients" WHERE "_id" = 'c_b058'`);
  await db.query(`INSERT INTO "clients" ("_id","tenant_id","name","creditLimit","creditDays") VALUES ('c_b058','tenant-a-001','敞口客户',1000,30)`);
  const saleRow = (number, totalAmount, paidAmount, dueOffsetDays, status) => db.query(
    `INSERT INTO "sales" ("_id","removed","tenant_id","number","client","date","dueDate","items","totalAmount","paidAmount","returnDeducted","status","deliveryStatus","priceAuditStatus","updated","created")
     VALUES ('s_${number}',false,'tenant-a-001',$1,'c_b058',now(),now() + interval '${dueOffsetDays} day','[]'::jsonb,$2,$3,0,$4,'pending','pending',now(),now())`,
    [number, totalAmount, paidAmount, status]
  );
  await saleRow(1, 600, 0, 10, 'confirmed');    // current（未到期）
  await saleRow(2, 500, 0, -10, 'confirmed');   // overdue 0-30
  await saleRow(3, 400, 0, -45, 'confirmed');   // overdue 31-60
  await saleRow(4, 300, 0, -100, 'confirmed');  // overdue 90+
  await saleRow(5, 9999, 0, -5, 'draft');       // draft（不计入）
  await saleRow(6, 7777, 0, -5, 'cancelled');   // cancelled（不计入）
  await db.end();

  // 3. 启动 ERP + 登录
  const erp = spawn('node', [join('C:\\LGCT-erp-crm-master\\next-backend', '.next', 'standalone', 'server.js')], {
    cwd: 'C:\\LGCT-erp-crm-master\\next-backend',
    env: { ...process.env, PORT: String(ERP_PORT), DATABASE: `postgresql://postgres:postgres@127.0.0.1:55432/${ERP_DB}`,
      JWT_SECRET, AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:8812',
      NEXT_TELEMETRY_DISABLED: '1', HOSTNAME: '127.0.0.1' },
    stdio: 'ignore', detached: true,
  });
  const erpPool = new Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55432/${ERP_DB}` });
  const salt = 'salt-b058-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await erpPool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES ('admin_b058','B-058','b058@iso.test','owner',true,'tenant-a-001') ON CONFLICT ("_id") DO NOTHING`);
  await erpPool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES ('pw_b058','admin_b058',$1,$2,'[]'::jsonb) ON CONFLICT ("_id") DO UPDATE SET password = $2, salt = $1`, [salt, hash]);
  await erpPool.end();

  let erpReady = false;
  for (let i = 0; i < 90; i++) { try { const r = await fetch(`http://127.0.0.1:${ERP_PORT}/api/sale/list?page=1&items=1`); if (r.status < 500) { erpReady = true; break; } } catch { /* ignore */ } await sleep(2000); }
  check('ERP 后端就绪', erpReady);

  const login = await fetch(`http://127.0.0.1:${ERP_PORT}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'b058@iso.test', password: 'PassA!2026' }),
  });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0].replace(/^erp_token=/, '');
  check('ERP 登录成功', login.ok && Boolean(cookie), `status=${login.status}`);

  // 4. 信用敞口投影
  const exp = await fetch(`http://127.0.0.1:${ERP_PORT}/api/client/credit-exposure`, {
    headers: { authorization: `Bearer ${cookie}` },
  });
  const expBody = await exp.json();
  check('敞口投影返回 200', exp.status === 200, `status=${exp.status} ${JSON.stringify(expBody).slice(0, 120)}`);
  const row = (expBody.result || []).find((r) => r.clientId === 'c_b058');
  check('已用口径统一 usedAmount=1800（排除 draft 9999/cancelled 7777）', row && Number(row.usedAmount) === 1800, `used=${row?.usedAmount}`);
  check('可用余额 available=0（1800 > 1000 钳制）', row && Number(row.available) === 0, `available=${row?.available}`);
  check('未收余额 outstanding=1800', row && Number(row.outstanding) === 1800, `outstanding=${row?.outstanding}`);
  check('账龄 current=600（未到期）', row?.aging?.current === 600, JSON.stringify(row?.aging));
  check('账龄 overdue30=500', row?.aging?.overdue30 === 500, JSON.stringify(row?.aging));
  check('账龄 overdue60=400', row?.aging?.overdue60 === 400, JSON.stringify(row?.aging));
  check('账龄 overdue90=0、overdue120=300（90+ 桶）', row?.aging?.overdue90 === 0 && row?.aging?.overdue120 === 300, JSON.stringify(row?.aging));
  check('逾期金额 overdueAmount=1200（500+400+300）', row && Number(row.overdueAmount) === 1200, `overdue=${row?.overdueAmount}`);
  check('逾期单数 overdueCount=3', row && Number(row.overdueCount) === 3, `count=${row?.overdueCount}`);
  check('逾期占比 overdueRatio≈0.667', row && Math.abs(Number(row.overdueRatio) - 1200 / 1800) < 0.0001, `ratio=${row?.overdueRatio}`);

  // 5. 单客户过滤
  const one = await fetch(`http://127.0.0.1:${ERP_PORT}/api/client/credit-exposure?client=c_b058`, {
    headers: { authorization: `Bearer ${cookie}` },
  });
  const oneBody = await one.json();
  check('单客户过滤返回 1 行', one.status === 200 && (oneBody.result || []).length === 1 && oneBody.result[0].clientId === 'c_b058', `count=${(oneBody.result || []).length}`);

  // 6. credit GET 口径统一（排除 draft）
  const credit = await fetch(`http://127.0.0.1:${ERP_PORT}/api/client/credit/c_b058`, {
    headers: { authorization: `Bearer ${cookie}` },
  });
  const creditBody = await credit.json();
  check('credit GET 已用口径统一（usedAmount=1800）', credit.status === 200 && Number(creditBody.result?.usedAmount) === 1800, `used=${creditBody.result?.usedAmount}`);

  killTree(erp.pid);
  console.log(JSON.stringify({ ok: results.every((r) => r.ok), suite: 'erp-credit-exposure', cases: results.length, failed: results.filter((r) => !r.ok).map((r) => r.name) }));
  if (!results.every((r) => r.ok)) process.exit(1);
}

main().catch((err) => {
  console.error('B-058 验证异常：', err?.stack || err);
  process.exit(1);
});
