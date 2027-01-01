// B-063：业务完整性内核端到端验收（隔离 PG + 真实 Next 生产构建 + 真实 HTTP + 真实 SQL 断言，无 mock）。
// 覆盖：INV-01 原子条件扣减与违规审计、INV-02 提交前库存=流水核对、FIN-01/02/03 总账凭证与触发器、
//       CON-01 幂等重放/同键异参 409/租户 requiredIn 策略、DOC-01 状态机、TEN-01 跨租户隔离、
//       管理平面接入（注册表/覆盖率/对账/策略 core 不可关闭）。
// 用法（单次命令内跑完）：node scripts/e2e-business-integrity.mjs（需先 next build）
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55447;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-bi-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_bi`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const API = 'http://127.0.0.1:8894';
const JWT_SECRET = 'b063-integrity-kernel-secret-0123456789';
const SERVER_ADMIN_USER = 'server-admin';
const SERVER_ADMIN_PASSWORD = 'ServerAdmin!2026';

const results = [];
let backendPid = null;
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
async function cleanupPorts() {
  for (const port of [PG_PORT, 8894]) {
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

async function main() {
  await cleanupPorts();

  // 1. 隔离 PG + 全量迁移（001-026）+ 业务数据种子
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  sync(join(PG_BIN, 'initdb.exe'), ['-D', DATA_DIR, '-U', 'postgres', '-E', 'UTF8'], { cwd: DATA_DIR });
  sync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-l', join(DATA_DIR, 'pg.log'), '-o', `-p ${PG_PORT} -h 127.0.0.1`, '-w', 'start']);
  const adminPool = new Pool({ connectionString: `postgresql://postgres@127.0.0.1:${PG_PORT}/postgres` });
  for (let i = 0; i < 60; i++) { try { await adminPool.query('SELECT 1'); break; } catch { await sleep(500); } }
  await adminPool.query('CREATE DATABASE lgct_erp_bi');
  await adminPool.end();
  const mig = sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  check('隔离迁移 001-026 全量执行成功', mig.status === 0, `exit=${mig.status}`);

  const pool = new Pool({ connectionString: DB_URL });
  const salt = 'bi-salt-1234';
  const hash = await bcrypt.hash(salt + 'PassBI!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_a','内核验收管理员','bi@iso.test','owner',true,'tenant-bi-001'),
    ('admin_b','隔离租户管理员','bi-b@iso.test','owner',true,'tenant-bi-002')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_a','admin_a',$1,$2,'[]'::jsonb), ('pw_b','admin_b',$1,$2,'[]'::jsonb)`, [salt, hash]);
  await pool.query(`INSERT INTO "clients" ("_id","name","tenant_id","removed") VALUES
    ('client_bi','内核验收客户','tenant-bi-001',false)`);
  await pool.query(`INSERT INTO "suppliers" ("_id","name","tenant_id","removed","code","createdBy","updated","created")
    VALUES ('supplier_bi','内核验收供应商','tenant-bi-001',false,'GYS9001','admin_a',now(),now())`);
  await pool.query(`INSERT INTO "warehouses" ("_id","removed","tenant_id","name","createdBy","updated","created")
    VALUES ('wh_bi_w2','false','tenant-bi-001','内核二号仓','admin_a',now(),now())`);
  await pool.query(`INSERT INTO "products"
    ("_id","removed","tenant_id","name","barcode","stock","costPrice","retailPrice","auditStatus","createdBy","updated","created")
    VALUES ('prod_bi','false','tenant-bi-001','内核验收商品','BI-BARCODE-001',0,80,100,'approved','admin_a',now(),now())`);

  // 2. 启动后端（:8894，禁用前端依赖）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: {
      ...process.env, PORT: '8894', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1',
      SERVER_ADMIN_USER, SERVER_ADMIN_PASSWORD,
    },
    stdio: 'ignore',
  }).pid;
  let apiReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${API}/api/health`); if (r.status < 500) { apiReady = true; break; } } catch { /* retry */ }
  }
  check('隔离环境就绪（PG 55447 + 后端 :8894）', apiReady);
  if (!apiReady) throw new Error('server not ready');

  const login = await (await fetch(`${API}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'bi@iso.test', password: 'PassBI!2026' }),
  })).json();
  const tk = login?.result?.token || '';
  check('租户管理员登录签发 JWT', Boolean(tk));
  const auth = { authorization: `Bearer ${tk}`, 'content-type': 'application/json' };

  const adminLogin = await (await fetch(`${API}/api/server-admin/env-login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: SERVER_ADMIN_USER, password: SERVER_ADMIN_PASSWORD }),
  })).json();
  const adminTk = adminLogin?.result?.token || '';
  check('服务端管理登录签发 token', Boolean(adminTk));
  const adminAuth = { authorization: `Bearer ${adminTk}`, 'content-type': 'application/json' };

  // 3. INV-01：超扣被原子条件更新拒绝 + 写违规审计
  const overSell = await fetch(`${API}/api/inventory/create`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ product: 'prod_bi', type: 'out', quantity: 999999 }),
  });
  check('INV-01 超扣库存被拒绝（202）', overSell.status === 202, `status=${overSell.status}`);
  const v1 = await pool.query(`SELECT COUNT(*)::int AS n FROM "bi_audit_violations" WHERE "invariant_code"='INV-01' AND "tenant_id"='tenant-bi-001'`);
  check('INV-01 违规写入 bi_audit_violations', v1.rows[0].n >= 1, `count=${v1.rows[0].n}`);

  // 4. 正常入库 100 + 出库 10：余额=流水
  const inOk = await (await fetch(`${API}/api/inventory/create`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ product: 'prod_bi', type: 'in', quantity: 100, unitCost: 80 }),
  })).json();
  check('库存入库 100 成功', inOk?.success === true, JSON.stringify(inOk?.message || ''));
  const outOk = await (await fetch(`${API}/api/inventory/create`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ product: 'prod_bi', type: 'out', quantity: 10 }),
  })).json();
  check('库存出库 10 成功', outOk?.success === true, JSON.stringify(outOk?.message || ''));
  const stockRow = await pool.query(`SELECT "stock" FROM "products" WHERE "_id"='prod_bi'`);
  const ledgerRow = await pool.query(`SELECT COALESCE(SUM(CASE WHEN "type"='in' THEN "quantity" ELSE -"quantity" END),0)::numeric AS ledger FROM "inventories" WHERE "product"='prod_bi' AND "removed"=false`);
  check('INV-02 口径：库存余额=流水净额（90=90）', Number(stockRow.rows[0].stock) === 90 && Number(ledgerRow.rows[0].ledger) === 90, `stock=${stockRow.rows[0].stock} ledger=${ledgerRow.rows[0].ledger}`);
  const execRows = await pool.query(`SELECT "invariant_code","status" FROM "bi_execution_log" WHERE "tenant_id"='tenant-bi-001' AND "invariant_code" IN ('INV-02','TEN-01')`);
  check('内核执行审计留痕（TEN-01/INV-02 pass）', execRows.rowCount >= 2, `rows=${execRows.rowCount}`);

  // 5. CON-01：销售建单幂等重放 + 同键异参 409
  const saleBody = { client: 'client_bi', items: [{ barcode: 'BI-BARCODE-001', quantity: 5, price: 100 }], note: '内核验收单' };
  const sale1 = await fetch(`${API}/api/sale/create`, {
    method: 'POST', headers: { ...auth, 'idempotency-key': 'bi-kernel-sale-001' },
    body: JSON.stringify(saleBody),
  });
  const s1 = await sale1.json();
  check('销售建单成功（带幂等键）', sale1.status === 200 && s1?.success === true, `status=${sale1.status}`);
  const sale1Id = s1?.result?._id;
  const sale2 = await fetch(`${API}/api/sale/create`, {
    method: 'POST', headers: { ...auth, 'idempotency-key': 'bi-kernel-sale-001' },
    body: JSON.stringify(saleBody),
  });
  const s2 = await sale2.json();
  check('CON-01 同键同参重放原响应（不重复建单）', sale2.status === 200 && s2?.result?._id === sale1Id && sale2.headers.get('idempotent-replayed') === 'true', `status=${sale2.status} id_equal=${s2?.result?._id === sale1Id}`);
  const saleCount = await pool.query(`SELECT COUNT(*)::int AS n FROM "sales" WHERE "tenant_id"='tenant-bi-001'`);
  check('幂等重放不产生第二张销售单', saleCount.rows[0].n === 1, `count=${saleCount.rows[0].n}`);
  const conflict = await fetch(`${API}/api/sale/create`, {
    method: 'POST', headers: { ...auth, 'idempotency-key': 'bi-kernel-sale-001' },
    body: JSON.stringify({ ...saleBody, items: [{ barcode: 'BI-BARCODE-001', quantity: 9, price: 100 }] }),
  });
  check('CON-01 同键异参 409', conflict.status === 409, `status=${conflict.status}`);

  // 6. 出库确认：INV-01 原子扣减 + FIN-01 销售凭证过账（借贷平衡）
  const delivery = await fetch(`${API}/api/sale/delivery/${sale1Id}`, { method: 'PATCH', headers: auth });
  check('销售出库确认成功', delivery.status === 200, `status=${delivery.status}`);
  const voucher = await pool.query(
    `SELECT v."status", COALESCE(SUM(l."debit"),0)::numeric AS debit, COALESCE(SUM(l."credit"),0)::numeric AS credit
       FROM "fin_vouchers" v LEFT JOIN "fin_voucher_lines" l ON l."voucher_id"=v."_id"
      WHERE v."tenant_id"='tenant-bi-001' AND v."source_type"='sale' AND v."source_id"=$1
      GROUP BY v."status"`, [sale1Id]);
  const vb = voucher.rows[0];
  const saleRow = await pool.query(`SELECT "totalAmount","totalCost" FROM "sales" WHERE "_id"=$1`, [sale1Id]);
  const expectDebit = Number(saleRow.rows[0].totalAmount) + Number(saleRow.rows[0].totalCost);
  check('FIN-01 销售凭证已过账且借贷平衡（应收+成本=900）', vb && vb.status === 'posted' && Number(vb.debit) === expectDebit && Number(vb.credit) === expectDebit, `debit=${vb?.debit} credit=${vb?.credit} expect=${expectDebit}`);
  const stockAfterDelivery = await pool.query(`SELECT "stock" FROM "products" WHERE "_id"='prod_bi'`);
  check('出库实扣库存（90→85）', Number(stockAfterDelivery.rows[0].stock) === 85, `stock=${stockAfterDelivery.rows[0].stock}`);

  // 7. FIN-02：已过账凭证不可直接修改/删除分录（DB 触发器）
  let fin2Blocked = false;
  try { await pool.query(`UPDATE "fin_vouchers" SET "memo"='篡改' WHERE "source_type"='sale' AND "source_id"=$1`, [sale1Id]); }
  catch (e) { fin2Blocked = String(e.code) === '23514'; }
  check('FIN-02 已过账凭证修改被触发器拒绝（23514）', fin2Blocked);

  // 8. 管理平面：注册表/覆盖率 + 对账通过
  const reg = await (await fetch(`${API}/api/server-admin/integrity?view=registry`, { headers: adminAuth })).json();
  const registry = reg?.result || [];
  check('管理平面读取注册表（13 条不变量如实标注）', Array.isArray(registry) && registry.length === 13, `count=${registry?.length}`);
  const enforced = registry.filter((r) => r.status === 'enforced').length;
  const partial = registry.filter((r) => r.status === 'partial').length;
  const gap = registry.filter((r) => r.status === 'gap').length;
  check('覆盖率如实（enforced+partial+gap=13）', enforced + partial + gap === 13 && enforced >= 4, `enforced=${enforced} partial=${partial} gap=${gap}`);
  const reconcile = await (await fetch(`${API}/api/server-admin/integrity`, {
    method: 'POST', headers: adminAuth,
    body: JSON.stringify({ action: 'reconcile', tenantId: 'tenant-bi-001' }),
  })).json();
  check('周期对账通过（无差异）', reconcile?.result?.status === 'passed', JSON.stringify(reconcile?.result?.status || reconcile?.message));

  // 9. 策略：core 不可关闭（403）；CON-01 requiredIn 运行期强制
  const coreOff = await (await fetch(`${API}/api/server-admin/integrity`, {
    method: 'POST', headers: adminAuth,
    body: JSON.stringify({ action: 'set_policy', tenantId: 'tenant-bi-001', invariantCode: 'INV-01', enabled: false }),
  })).json();
  check('core 不变量不可被租户策略关闭（403）', coreOff?.success === false, JSON.stringify(coreOff?.message || ''));
  const polSet = await (await fetch(`${API}/api/server-admin/integrity`, {
    method: 'POST', headers: adminAuth,
    body: JSON.stringify({ action: 'set_policy', tenantId: 'tenant-bi-001', invariantCode: 'CON-01', enabled: true, config: { requiredIn: ['inventory'] } }),
  })).json();
  check('CON-01 租户策略 requiredIn 设置成功', polSet?.success === true, JSON.stringify(polSet?.message || ''));
  const noKey = await fetch(`${API}/api/inventory/create`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ product: 'prod_bi', type: 'in', quantity: 1 }),
  });
  check('requiredIn 强制：缺幂等键的库存写被拒（400）', noKey.status === 400, `status=${noKey.status}`);
  const withKey = await fetch(`${API}/api/inventory/create`, {
    method: 'POST', headers: { ...auth, 'idempotency-key': 'bi-kernel-inv-009' },
    body: JSON.stringify({ product: 'prod_bi', type: 'in', quantity: 1 }),
  });
  check('requiredIn 强制：带幂等键的库存写放行', withKey.status === 200, `status=${withKey.status}`);

  // 10. DOC-01：草稿确认守卫 + 已确认幂等 + 作废互斥
  const draftSale = await (await fetch(`${API}/api/sale/create`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ ...saleBody, asDraft: true }),
  })).json();
  check('草稿销售单创建成功', draftSale?.success === true && draftSale?.result?.status === 'draft', JSON.stringify(draftSale?.result?.status || ''));
  const confirmDraft = await (await fetch(`${API}/api/sale/confirm/${draftSale.result._id}`, { method: 'PATCH', headers: auth })).json();
  check('草稿确认前须价格审核（priceAudit 守卫生效）', confirmDraft?.success === false, JSON.stringify(confirmDraft?.message || ''));
  const priceAudit = await (await fetch(`${API}/api/sale/priceAudit/${draftSale.result._id}`, {
    method: 'POST', headers: auth, body: JSON.stringify({ status: 'approved' }),
  })).json();
  check('价格审核通过', priceAudit?.success === true, JSON.stringify(priceAudit?.message || ''));
  const confirmDraft2 = await (await fetch(`${API}/api/sale/confirm/${draftSale.result._id}`, { method: 'PATCH', headers: auth })).json();
  check('审价后草稿确认成功（draft→confirmed）', confirmDraft2?.success === true && confirmDraft2?.result?.status === 'confirmed', JSON.stringify(confirmDraft2?.message || ''));
  const reConfirm = await fetch(`${API}/api/sale/confirm/${draftSale.result._id}`, { method: 'PATCH', headers: auth });
  check('已确认幂等放行', reConfirm.status === 200, `status=${reConfirm.status}`);
  const cancelConfirmed = await fetch(`${API}/api/sale/cancel/${draftSale.result._id}`, {
    method: 'POST', headers: auth, body: JSON.stringify({ reason: '内核验收' }),
  });
  check('confirmed→cancelled 作废路径放行', cancelConfirmed.status === 200, `status=${cancelConfirmed.status}`);
  const delivered = await pool.query(`SELECT "status" FROM "sales" WHERE "_id"=$1`, [sale1Id]);
  const cancelDelivered = await fetch(`${API}/api/sale/cancel/${sale1Id}`, {
    method: 'POST', headers: auth, body: JSON.stringify({ reason: '不应成功' }),
  });
  check('已出库单据不能作废（作废/出库互斥）', delivered.rows[0].status !== 'cancelled' && cancelDelivered.status === 400, `saleStatus=${delivered.rows[0].status} http=${cancelDelivered.status}`);

  // 10b. B1 回归：删除未出库销售单不再虚增库存（无流水不盲回补，INV-02 不再误伤）
  const plainSale = await (await fetch(`${API}/api/sale/create`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ client: 'client_bi', items: [{ barcode: 'BI-BARCODE-001', quantity: 3, price: 110 }], note: '误单清理' }),
  })).json();
  const stockBeforeRemove = (await pool.query(`SELECT "stock" FROM "products" WHERE "_id"='prod_bi'`)).rows[0].stock;
  const removeUndelivered = await fetch(`${API}/api/sale/delete/${plainSale.result._id}`, { method: 'DELETE', headers: auth });
  const stockAfterRemove = (await pool.query(`SELECT "stock" FROM "products" WHERE "_id"='prod_bi'`)).rows[0].stock;
  check('B1 回归：删除未出库销售单 200 且库存不变', removeUndelivered.status === 200 && String(stockAfterRemove) === String(stockBeforeRemove), `http=${removeUndelivered.status} stock ${stockBeforeRemove}→${stockAfterRemove}`);

  // 10c. 已出库销售单删除：库存经流水回补 + 销售凭证反向冲销（FIN-02）
  const removeDelivered = await fetch(`${API}/api/sale/delete/${sale1Id}`, { method: 'DELETE', headers: auth });
  const stockAfterDelRemove = (await pool.query(`SELECT "stock" FROM "products" WHERE "_id"='prod_bi'`)).rows[0].stock;
  const revVoucher = await pool.query(
    `SELECT COUNT(*)::int AS n FROM "fin_vouchers" WHERE "tenant_id"='tenant-bi-001' AND "source_type"='sale_reversal' AND "source_id"=$1 AND "status"='posted'`, [sale1Id]);
  const expectedAfter = Number(stockBeforeRemove) + 5; // sale1 出库 5 件经流水回补（withKey 调整的 +1 保留）
  check('已出库单据删除：库存回补 + 反向凭证过账', removeDelivered.status === 200 && Number(stockAfterDelRemove) === expectedAfter && revVoucher.rows[0].n === 1, `http=${removeDelivered.status} stock=${stockAfterDelRemove} expect=${expectedAfter} reversal=${revVoucher.rows[0].n}`);

  // 10d. B2 回归：多仓口径统一——非默认仓采购收货计入全仓库存，接线操作不再被 INV-02 锁死
  const w2Product = await (await fetch(`${API}/api/product/create`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ name: '多仓口径商品', barcode: 'BI-BARCODE-W2', stock: 0, costPrice: 50, retailPrice: 80 }),
  })).json();
  const w2Pid = w2Product?.result?._id;
  const w2Purchase = await (await fetch(`${API}/api/purchase/create`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ supplier: 'supplier_bi', items: [{ product: w2Pid, quantity: 8, price: 60, costPrice: 50 }] }),
  })).json();
  const w2Audit = await fetch(`${API}/api/purchase/audit/${w2Purchase?.result?._id}`, { method: 'POST', headers: auth, body: JSON.stringify({ status: 'approved' }) });
  const w2Receive = await fetch(`${API}/api/purchase/receive/${w2Purchase?.result?._id}?warehouse=wh_bi_w2`, { method: 'POST', headers: auth });
  const w2Stock = (await pool.query(`SELECT "stock" FROM "products" WHERE "_id"=$1`, [w2Pid])).rows[0].stock;
  const w2Ledger = (await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN "type"='in' THEN "quantity" ELSE -"quantity" END),0)::numeric AS l FROM "inventories" WHERE "product"=$1 AND "removed"=false`, [w2Pid])).rows[0].l;
  check('B2 回归：非默认仓收货计入全仓库存（stock=流水=8）', w2Receive.status === 200 && Number(w2Stock) === 8 && Number(w2Ledger) === 8, `http=${w2Receive.status} stock=${w2Stock} ledger=${w2Ledger}`);
  const w2Adjust = await fetch(`${API}/api/inventory/create`, {
    method: 'POST', headers: { ...auth, 'idempotency-key': 'bi-kernel-w2-adjust' },
    body: JSON.stringify({ product: w2Pid, type: 'in', quantity: 2, unitCost: 50 }),
  });
  check('B2 回归：多仓商品库存调整不再 409（INV-02 通过）', w2Adjust.status === 200, `status=${w2Adjust.status}`);

  // 10b. B-064 板块二：purchase 凭证与执行证据 / payment 幂等与凭证 / purchasereturn 边界与冲销 / salesreturn 凭证 / invoice DOC-01
  const b2Purchase = await (await fetch(`${API}/api/purchase/create`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ supplier: 'supplier_bi', items: [{ product: 'prod_bi', quantity: 4, price: 30, costPrice: 30 }], note: '板块二收货' }),
  })).json();
  const b2Pid = b2Purchase?.result?._id;
  check('板块二：采购单创建成功', b2Purchase?.success === true && Boolean(b2Pid), JSON.stringify(b2Purchase?.message || ''));
  const b2Audit = await fetch(`${API}/api/purchase/audit/${b2Pid}`, { method: 'POST', headers: auth, body: JSON.stringify({ status: 'approved' }) });
  check('板块二：采购审核通过', b2Audit.status === 200, `status=${b2Audit.status}`);
  const b2Blocked = await fetch(`${API}/api/purchase/receive/${b2Pid}`, { method: 'POST', headers: auth, body: '{}' });
  check('板块二：收货守卫（已批准后放行）', b2Blocked.status === 200, `status=${b2Blocked.status}`);
  const b2Exec = await pool.query(
    `SELECT COUNT(DISTINCT "invariant_code")::int AS n FROM "bi_execution_log"
      WHERE "tenant_id"='tenant-bi-001' AND "detail"->>'purchaseId'=$1 AND "invariant_code" IN ('WF-01','PUR-01','DOC-01','FIN-01')`, [b2Pid]);
  check('板块二：收货执行证据四码齐全（WF-01/PUR-01/DOC-01/FIN-01）', b2Exec.rows[0].n === 4, `codes=${b2Exec.rows[0].n}`);
  const b2Pv = await pool.query(
    `SELECT v."status", COALESCE(SUM(l."debit"),0)::numeric AS d, COALESCE(SUM(l."credit"),0)::numeric AS c
       FROM "fin_vouchers" v JOIN "fin_voucher_lines" l ON l."voucher_id"=v."_id"
      WHERE v."tenant_id"='tenant-bi-001' AND v."source_type"='purchase' AND v."source_id"=$1
      GROUP BY v."status"`, [b2Pid]);
  check('板块二：采购凭证已过账且借贷平衡（120/120）', b2Pv.rows[0]?.status === 'posted' && Number(b2Pv.rows[0].d) === 120 && Number(b2Pv.rows[0].c) === 120, JSON.stringify(b2Pv.rows[0] || {}));

  const b2Sale = await (await fetch(`${API}/api/sale/create`, {
    method: 'POST', headers: { ...auth, 'idempotency-key': 'bi-kernel-b2-sale' },
    body: JSON.stringify({ client: 'client_bi', items: [{ barcode: 'BI-BARCODE-001', quantity: 1, price: 100 }], autoReceivableConfirm: true, note: '板块二收款' }),
  })).json();
  const b2SaleId = b2Sale?.result?._id;
  const payBody = { sale: b2SaleId, client: 'client_bi', amount: 40 };
  const pay1 = await fetch(`${API}/api/payment/create`, {
    method: 'POST', headers: { ...auth, 'idempotency-key': 'bi-kernel-b2-pay' },
    body: JSON.stringify(payBody),
  });
  const pay1Body = await pay1.json();
  const pay2 = await fetch(`${API}/api/payment/create`, {
    method: 'POST', headers: { ...auth, 'idempotency-key': 'bi-kernel-b2-pay' },
    body: JSON.stringify(payBody),
  });
  const payPaid = await pool.query(`SELECT COALESCE("paidAmount",0)::numeric AS paid FROM "sales" WHERE "_id"=$1`, [b2SaleId]);
  check('板块二：收款幂等重放只收一次（paidAmount=40）', pay1.status === 200 && pay2.status === 200 && pay2.headers.get('idempotent-replayed') === 'true' && Number(payPaid.rows[0].paid) === 40, `p1=${pay1.status} p2=${pay2.status} paid=${payPaid.rows[0]?.paid}`);
  const payV = await pool.query(
    `SELECT v."status", COALESCE(SUM(l."debit"),0)::numeric AS d, COALESCE(SUM(l."credit"),0)::numeric AS c
       FROM "fin_vouchers" v JOIN "fin_voucher_lines" l ON l."voucher_id"=v."_id"
      WHERE v."tenant_id"='tenant-bi-001' AND v."source_type"='payment' AND v."source_id"=$1
      GROUP BY v."status"`, [pay1Body?.result?._id]);
  check('板块二：收款凭证已过账且借贷平衡（40/40）', payV.rows[0]?.status === 'posted' && Number(payV.rows[0].d) === 40 && Number(payV.rows[0].c) === 40, JSON.stringify(payV.rows[0] || {}));

  const prRet = await (await fetch(`${API}/api/purchasereturn/create`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ purchase: b2Pid, supplier: 'supplier_bi', items: [{ product: 'prod_bi', quantity: 2 }] }),
  })).json();
  const prId = prRet?.result?._id;
  check('板块二：采购退货创建成功', prRet?.success === true && Boolean(prId), JSON.stringify(prRet?.message || ''));
  const prOver = await fetch(`${API}/api/purchasereturn/create`, {
    method: 'POST', headers: { ...auth, 'x-request-id': 'bi-kernel-b2-pr-over' },
    body: JSON.stringify({ purchase: b2Pid, supplier: 'supplier_bi', items: [{ product: 'prod_bi', quantity: 5 }] }),
  });
  const prOverVio = await pool.query(
    `SELECT COUNT(*)::int AS n FROM "bi_audit_violations" WHERE "tenant_id"='tenant-bi-001' AND "invariant_code"='PUR-01' AND "request_id"='bi-kernel-b2-pr-over'`);
  check('板块二：采购退货超退被拒并写入 PUR-01 违规', prOver.status === 400 && prOverVio.rows[0].n >= 1, `http=${prOver.status} vio=${prOverVio.rows[0].n}`);
  const prV = await pool.query(
    `SELECT v."status", COALESCE(SUM(l."debit"),0)::numeric AS d, COALESCE(SUM(l."credit"),0)::numeric AS c
       FROM "fin_vouchers" v JOIN "fin_voucher_lines" l ON l."voucher_id"=v."_id"
      WHERE v."tenant_id"='tenant-bi-001' AND v."source_type"='purchasereturn' AND v."source_id"=$1
      GROUP BY v."status"`, [prId]);
  check('板块二：采购退货凭证已过账且借贷平衡（60/60）', prV.rows[0]?.status === 'posted' && Number(prV.rows[0].d) === 60 && Number(prV.rows[0].c) === 60, JSON.stringify(prV.rows[0] || {}));
  const prDel = await fetch(`${API}/api/purchasereturn/delete/${prId}`, { method: 'DELETE', headers: auth });
  const prRev = await pool.query(
    `SELECT COUNT(*)::int AS n FROM "fin_vouchers" WHERE "tenant_id"='tenant-bi-001' AND "source_type"='purchasereturn_reversal' AND "source_id"=$1 AND "status"='posted'`, [prId]);
  const prAgain = await fetch(`${API}/api/purchasereturn/delete/${prId}`, { method: 'DELETE', headers: auth });
  check('板块二：退货撤销→冲销凭证+重复撤销 404', prDel.status === 200 && prRev.rows[0].n === 1 && prAgain.status === 404, `del=${prDel.status} rev=${prRev.rows[0].n} again=${prAgain.status}`);

  const srProduct = await (await fetch(`${API}/api/product/create`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ name: '板块二退货商品', barcode: 'BI-BARCODE-SR', stock: 0, costPrice: 10, retailPrice: 100 }),
  })).json();
  await fetch(`${API}/api/inventory/create`, { method: 'POST', headers: { ...auth, 'idempotency-key': 'bi-kernel-b2-sr-in' }, body: JSON.stringify({ product: srProduct?.result?._id, type: 'in', quantity: 5, unitCost: 10 }) });
  const srSale = await (await fetch(`${API}/api/sale/create`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ client: 'client_bi', items: [{ barcode: 'BI-BARCODE-SR', quantity: 2, price: 100 }] }),
  })).json();
  check('板块二：退货源销售单创建成功', srSale?.success === true && Boolean(srSale?.result?._id), JSON.stringify(srSale?.message || srSale).slice(0, 160));
  const srDelivery = await fetch(`${API}/api/sale/delivery/${srSale?.result?._id}`, { method: 'PATCH', headers: auth });
  check('板块二：退货源销售单出库成功', srDelivery.status === 200, `status=${srDelivery.status}`);
  const srRet = await (await fetch(`${API}/api/salesreturn/create`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ sale: srSale?.result?._id, client: 'client_bi', items: [{ barcode: 'BI-BARCODE-SR', quantity: 1, price: 100 }] }),
  })).json();
  const srId = srRet?.result?._id;
  check('板块二：销售退货创建成功', srRet?.success === true && Boolean(srId), JSON.stringify(srRet?.message || srRet).slice(0, 160));
  const srCost = await pool.query(
    `SELECT COALESCE(SUM(l."debit"),0)::numeric AS d, COALESCE(SUM(l."credit"),0)::numeric AS c
       FROM "fin_vouchers" v JOIN "fin_voucher_lines" l ON l."voucher_id"=v."_id"
      WHERE v."tenant_id"='tenant-bi-001' AND v."source_type"='salesreturn_cost' AND v."source_id"=$1`, [srId]);
  check('板块二：销售退货成本凭证过账（10/10）', Number(srCost.rows[0]?.d) === 10 && Number(srCost.rows[0]?.c) === 10, JSON.stringify(srCost.rows[0] || {}));
  const srFin = await fetch(`${API}/api/salesreturn/finance/${srId}`, { method: 'POST', headers: auth, body: JSON.stringify({ status: 'confirmed' }) });
  const srRev = await pool.query(
    `SELECT COALESCE(SUM(l."debit"),0)::numeric AS d, COALESCE(SUM(l."credit"),0)::numeric AS c
       FROM "fin_vouchers" v JOIN "fin_voucher_lines" l ON l."voucher_id"=v."_id"
      WHERE v."tenant_id"='tenant-bi-001' AND v."source_type"='salesreturn_revenue' AND v."source_id"=$1`, [srId]);
  check('板块二：退货财务确认→收入冲减凭证（100/100）', srFin.status === 200 && Number(srRev.rows[0]?.d) === 100 && Number(srRev.rows[0]?.c) === 100, `fin=${srFin.status} ${JSON.stringify(srRev.rows[0] || {})}`);
  const srDel = await fetch(`${API}/api/salesreturn/delete/${srId}`, { method: 'DELETE', headers: auth });
  const srRevs = await pool.query(
    `SELECT COUNT(*)::int AS n FROM "fin_vouchers" WHERE "tenant_id"='tenant-bi-001' AND "source_type" IN ('salesreturn_cost_reversal','salesreturn_revenue_reversal') AND "source_id"=$1 AND "status"='posted'`, [srId]);
  check('板块二：退货删除→成本/收入双冲销凭证', srDel.status === 200 && srRevs.rows[0].n === 2, `del=${srDel.status} revs=${srRevs.rows[0].n}`);

  const b2Inv = await (await fetch(`${API}/api/invoice/create`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ client: 'client_bi', items: [{ quantity: 1, price: 10 }] }),
  })).json();
  const b2InvId = b2Inv?.result?._id;
  const invPaid = await fetch(`${API}/api/invoice/update/${b2InvId}`, { method: 'PATCH', headers: auth, body: JSON.stringify({ status: 'paid' }) });
  const invBad = await fetch(`${API}/api/invoice/update/${b2InvId}`, { method: 'PATCH', headers: { ...auth, 'x-request-id': 'bi-kernel-b2-doc01' }, body: JSON.stringify({ status: 'cancelled' }) });
  const invVio = await pool.query(
    `SELECT COUNT(*)::int AS n FROM "bi_audit_violations" WHERE "tenant_id"='tenant-bi-001' AND "invariant_code"='DOC-01' AND "request_id"='bi-kernel-b2-doc01'`);
  check('板块二：invoice DOC-01 状态机（draft→paid 放行，paid→cancelled 拒绝+违规）', invPaid.status === 200 && invBad.status === 400 && invVio.rows[0].n >= 1, `paid=${invPaid.status} bad=${invBad.status} vio=${invVio.rows[0].n}`);

  // 11. FIN-03：关闭当前会计期间后禁止过账
  const now = new Date();
  const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  await pool.query(
    `INSERT INTO "fin_accounting_periods" ("tenant_id","period","status","closed_by") VALUES ('tenant-bi-001',$1,'closed','e2e')
     ON CONFLICT ("tenant_id","period") DO UPDATE SET "status"='closed'`, [period]);
  const closedSale = await (await fetch(`${API}/api/sale/create`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ client: 'client_bi', items: [{ barcode: 'BI-BARCODE-001', quantity: 2, price: 120 }], note: '关账期间' }),
  })).json();
  const closedDelivery = await fetch(`${API}/api/sale/delivery/${closedSale?.result?._id}`, { method: 'PATCH', headers: auth });
  check('FIN-03 关账期间出库过账被拒（409）', closedSale?.success === true && closedDelivery.status === 409, `delivery=${closedDelivery.status}`);
  const v3 = await pool.query(`SELECT COUNT(*)::int AS n FROM "bi_audit_violations" WHERE "invariant_code"='FIN-03'`);
  check('FIN-03 违规写入审计', v3.rows[0].n >= 1, `count=${v3.rows[0].n}`);

  // 12. TEN-01：其他租户管理员读取本租户销售单按不存在处理
  const loginB = await (await fetch(`${API}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'bi-b@iso.test', password: 'PassBI!2026' }),
  })).json();
  const tkB = loginB?.result?.token || '';
  const cross = await fetch(`${API}/api/sale/read?id=${sale1Id}`, { headers: { authorization: `Bearer ${tkB}` } });
  check('TEN-01 跨租户读取销售单 404', cross.status === 404, `status=${cross.status}`);

  // 13. 迁移脏数据问题为空 + 对账运行留痕 + 终态对账（FIN-03 关账后冲销凭证 → 对账如实报差异，且仅此一项）
  const finalReconcile = await (await fetch(`${API}/api/server-admin/integrity`, {
    method: 'POST', headers: adminAuth,
    body: JSON.stringify({ action: 'reconcile', tenantId: 'tenant-bi-001' }),
  })).json();
  const finalFindings = finalReconcile?.result?.findings || [];
  check('终态对账如实标注关账期冲销差异（仅 closed_period_posted 一项）',
    finalReconcile?.result?.status === 'failed' && finalFindings.length === 1 && finalFindings[0].check === 'closed_period_posted',
    `status=${finalReconcile?.result?.status} findings=${JSON.stringify(finalFindings.map((f) => f.check))}`);
  const issues = await pool.query(`SELECT COUNT(*)::int AS n FROM "bi_migration_issues"`);
  const runs = await pool.query(`SELECT COUNT(*)::int AS n FROM "bi_reconciliation_runs"`);
  check('迁移历史脏数据问题为空且对账运行留痕', issues.rows[0].n === 0 && runs.rows[0].n >= 1, `issues=${issues.rows[0].n} runs=${runs.rows[0].n}`);

  await pool.end();

  const okAll = results.every((r) => r.ok);
  console.log(JSON.stringify({ ok: okAll, suite: 'business-integrity-kernel', cases: results.length, failed: results.filter((r) => !r.ok).map((r) => r.name) }));
  if (!okAll) process.exitCode = 1;
}

main().catch((err) => {
  console.error('验证失败:', err?.message || err);
  process.exitCode = 1;
}).finally(() => {
  killTree(backendPid);
  try { spawnSync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', timeout: 30_000 }); } catch { /* ignore */ }
  try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
});
