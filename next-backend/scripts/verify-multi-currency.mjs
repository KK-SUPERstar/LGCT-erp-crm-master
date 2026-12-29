// B-023：ERP 多币种基础与报表折算验证（隔离 PG 55440 + 后端 :8897 + 前端 :4024）
// 覆盖：settings 币种配置 API 与非法值 400、四张业务单据落库 currency+exchangeRate、
//       财务报表按本位币折算（拒绝跨币种直接相加）、迁移 004 与回滚脚本、前端设置页与单据页币种展示。
// 用法（单次命令内跑完）：node scripts/verify-multi-currency.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const PG_BIN = 'C:\\Users\\cloud_user\\lgct-pg-c\\pg\\bin';
const PG_PORT = 55440;
const TMP = process.env.TEMP || 'C:\\Temp';
const DATA_DIR = join(TMP, 'lgct-multi-currency-iso-data');
const DB_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/lgct_erp_iso`;
const BACKEND = 'C:\\LGCT-erp-crm-master\\next-backend';
const FRONTEND = 'C:\\LGCT-erp-crm-master\\next-frontend';
const API = 'http://127.0.0.1:8897';
const WEB = 'http://127.0.0.1:4024';
const JWT_SECRET = 'b023-multi-currency-secret-0123456789';
const CHROME = process.env.CHROME_PATH || String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`;

const results = [];
let backendPid = null;
let frontendPid = null;
let browser = null;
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
  for (const port of [PG_PORT, 8897, 4024]) {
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  await cleanupPorts();

  // 1. 隔离 PG + 迁移 000-004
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
  const applied = (await pool.query(`SELECT "version" FROM "schema_migrations" ORDER BY "version"`)).rows.map((r) => r.version);
  check('迁移 000-004 全部应用（含 004_multi_currency）', applied.includes('004_multi_currency'), `versions=${applied}`);
  const colCheck = await pool.query(`SELECT table_name FROM information_schema.columns
    WHERE column_name IN ('currency','exchangeRate')
      AND table_name IN ('sales','purchases','payments','paymentouts')`);
  const curTables = new Set(colCheck.rows.map((r) => r.table_name));
  check('四张单据表含 currency + exchangeRate 列', curTables.size === 4, `tables=${[...curTables]}`);
  const salt = 'salt-mc-1234';
  const hash = await bcrypt.hash(salt + 'PassA!2026', 10);
  await pool.query(`INSERT INTO "admins" ("_id","name","email","role","enabled","tenant_id") VALUES
    ('admin_mc','多币种管理员','a@iso.test','owner',true,'tenant-a-001')`);
  await pool.query(`INSERT INTO "adminpasswords" ("_id","user","salt","password","loggedSessions") VALUES
    ('pw_mc','admin_mc',$1,$2,'[]'::jsonb)`, [salt, hash]);
  // settings 全局配置表（无 tenant_id）：币种设置种子（settingValue 为 JSONB，须存 JSON 字符串）
  await pool.query(`INSERT INTO "settings" ("_id","settingKey","settingValue","settingCategory") VALUES
    ('set_currency','default_currency','"CNY"','general'),
    ('set_rates','exchange_rates','{"USD": 7.1}','general')`);
  await pool.query(`INSERT INTO "paymentmodes" ("_id","name","tenant_id","removed") VALUES
    ('507f1f77bcf86cd799439011','现金','tenant-a-001',false)`);
  await pool.end();

  // 2. 启动后端（:8897）与前端（:4024，next start 使用最新构建产物）
  backendPid = spawn('node', ['server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: '8897', DATABASE: DB_URL, JWT_SECRET, NEXT_TELEMETRY_DISABLED: '1', AUTH_COOKIE_SAMESITE: 'none', AUTH_COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4024' },
    stdio: 'ignore',
  }).pid;
  let apiReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${API}/api/health`); if (r.status < 500) { apiReady = true; break; } } catch { /* retry */ }
  }
  frontendPid = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '4024'], {
    cwd: FRONTEND,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'ignore',
  }).pid;
  let webReady = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    try { const r = await fetch(`${WEB}/login`); if (r.status < 500) { webReady = true; break; } } catch { /* retry */ }
  }
  check('隔离环境就绪（PG 55440 + 后端 :8897 + 前端 :4024）', apiReady && webReady);
  if (!apiReady || !webReady) { killTree(backendPid); killTree(frontendPid); throw new Error('server not ready'); }

  // 3. 登录与基础数据
  const login = await fetch(`${API}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@iso.test', password: 'PassA!2026' }),
  });
  const loginBody = await login.json();
  const token = (login.headers.get('set-cookie') || '').split(';')[0].replace(/^erp_token=/, '');
  check('登录成功', login.status === 200 && Boolean(token));
  const H = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  const api = async (path, opts = {}) => {
    const r = await fetch(`${API}/api/${path}`, { ...opts, headers: { ...H, ...(opts.headers || {}) } });
    let body = null;
    try { body = await r.json(); } catch { /* ignore */ }
    return { status: r.status, body };
  };

  // 4. settings 币种配置 API：读写 + 非法值 400
  const baseCur = await api('setting/readBySettingKey/default_currency');
  check('settings 读取 default_currency=CNY', baseCur.status === 200 && baseCur.body?.result?.settingValue === 'CNY', JSON.stringify(baseCur.body));
  const ratesCur = await api('setting/readBySettingKey/exchange_rates');
  check('settings 读取 exchange_rates={"USD":7.1}', ratesCur.status === 200 && ratesCur.body?.result?.settingValue?.USD === 7.1, JSON.stringify(ratesCur.body));
  const bad1 = await api('setting/updateBySettingKey/default_currency', { method: 'PATCH', body: JSON.stringify({ settingValue: 'CN' }) });
  check('非法 default_currency（2 位）返回 400', bad1.status === 400, `status=${bad1.status}`);
  const bad2 = await api('setting/updateBySettingKey/exchange_rates', { method: 'PATCH', body: JSON.stringify({ settingValue: 'oops' }) });
  check('非法 exchange_rates（非 JSON）返回 400', bad2.status === 400, `status=${bad2.status}`);
  const bad3 = await api('setting/updateBySettingKey/exchange_rates', { method: 'PATCH', body: JSON.stringify({ settingValue: '{"USD": 0}' }) });
  check('非法 exchange_rates（汇率非正）返回 400', bad3.status === 400, `status=${bad3.status}`);
  const bad4 = await api('setting/updateBySettingKey/exchange_rates', { method: 'PATCH', body: JSON.stringify({ settingValue: '{"US": 7.1}' }) });
  check('非法 exchange_rates（币种代码非 3 位）返回 400', bad4.status === 400, `status=${bad4.status}`);
  const bad5 = await api('setting/updateManySetting', { method: 'PATCH', body: JSON.stringify({ settings: [{ settingKey: 'exchange_rates', settingValue: 'not-json' }] }) });
  check('updateManySetting 非法 exchange_rates 返回 400（前端保存通道）', bad5.status === 400, `status=${bad5.status}`);
  const good = await api('setting/updateBySettingKey/exchange_rates', { method: 'PATCH', body: JSON.stringify({ settingValue: '{"USD": 7.2, "EUR": 7.8}' }) });
  check('合法 exchange_rates 更新成功', good.status === 200 && good.body?.result?.settingValue?.USD === 7.2, JSON.stringify(good.body));
  // 恢复 USD=7.1 供后续折算断言
  await api('setting/updateBySettingKey/exchange_rates', { method: 'PATCH', body: JSON.stringify({ settingValue: '{"USD": 7.1}' }) });

  // 5. 基础数据（客户/商品/供应商）
  const client = await api('client/create', { method: 'POST', body: JSON.stringify({ name: '折算客户' }) });
  const product = await api('product/create', { method: 'POST', body: JSON.stringify({ name: '折算商品', barcode: 'MC-001', costPrice: 60, unitPrice: 100, stock: 100 }) });
  const stockIn = await api('inventory/create', { method: 'POST', body: JSON.stringify({ product: product.body.result._id, type: 'in', quantity: 100, unitCost: 60 }) });
  check('库存入库 100（inventory/create）', stockIn.status === 200, JSON.stringify(stockIn.body?.message || ''));
  const supplier = await api('supplier/create', { method: 'POST', body: JSON.stringify({ name: '折算供应商' }) });
  check('基础数据就绪（客户/商品/供应商）', client.status === 200 && product.status === 200 && supplier.status === 200);

  // 6. 四张单据落库 currency + exchangeRate（USD 单，汇率 7.1）
  const p = new Pool({ connectionString: DB_URL });
  const sale = await api('sale/create', { method: 'POST', body: JSON.stringify({ client: client.body.result._id, items: [{ product: product.body.result._id, quantity: 2, price: 100, costPrice: 60 }], currency: 'USD', autoReceivableConfirm: true }) });
  check('销售单 USD 创建成功', sale.status === 200 && Boolean(sale.body?.result?._id), JSON.stringify(sale.body?.message || ''));
  const saleRow = await p.query(`SELECT "currency","exchangeRate" FROM "sales" WHERE "_id" = $1`, [sale.body.result._id]);
  check('销售单落库 currency=USD exchangeRate=7.1', saleRow.rows[0]?.currency === 'USD' && Number(saleRow.rows[0]?.exchangeRate) === 7.1, JSON.stringify(saleRow.rows[0]));

  const payment = await api('payment/create', { method: 'POST', body: JSON.stringify({ sale: sale.body.result._id, amount: 100, currency: 'USD', paymentMode: '507f1f77bcf86cd799439011' }) });
  check('收款单 USD 创建成功', payment.status === 200, JSON.stringify(payment.body?.message || ''));
  const payRow = await p.query(`SELECT "currency","exchangeRate" FROM "payments" WHERE "_id" = $1`, [payment.body.result._id]);
  check('收款单落库 currency=USD exchangeRate=7.1', payRow.rows[0]?.currency === 'USD' && Number(payRow.rows[0]?.exchangeRate) === 7.1, JSON.stringify(payRow.rows[0]));

  const pout = await api('paymentout/create', { method: 'POST', body: JSON.stringify({ supplier: supplier.body.result._id, amount: 50, currency: 'USD', method: '银行转账', payToName: '折算供应商' }) });
  check('付款单 USD 创建成功', pout.status === 200, JSON.stringify(pout.body?.message || ''));
  const poutRow = await p.query(`SELECT "currency","exchangeRate" FROM "paymentouts" WHERE "_id" = $1`, [pout.body.result._id]);
  check('付款单落库 currency=USD exchangeRate=7.1', poutRow.rows[0]?.currency === 'USD' && Number(poutRow.rows[0]?.exchangeRate) === 7.1, JSON.stringify(poutRow.rows[0]));

  const purchase = await api('purchase/create', { method: 'POST', body: JSON.stringify({ supplier: supplier.body.result._id, items: [{ product: product.body.result._id, quantity: 1, costPrice: 10 }], currency: 'USD' }) });
  check('采购单 USD 创建成功', purchase.status === 200, JSON.stringify(purchase.body?.message || ''));
  const purRow = await p.query(`SELECT "currency","exchangeRate" FROM "purchases" WHERE "_id" = $1`, [purchase.body.result._id]);
  check('采购单落库 currency=USD exchangeRate=7.1', purRow.rows[0]?.currency === 'USD' && Number(purRow.rows[0]?.exchangeRate) === 7.1, JSON.stringify(purRow.rows[0]));

  // 7. 财务报表按本位币折算（USD 销售 200 → 本位币 1420；CNY 销售 100 直接计入；跨币种不直接相加 300）
  const cnySale = await api('sale/create', { method: 'POST', body: JSON.stringify({ client: client.body.result._id, items: [{ product: product.body.result._id, quantity: 1, price: 100, costPrice: 60 }], autoReceivableConfirm: true }) });
  check('本位币（CNY）销售单创建成功', cnySale.status === 200, JSON.stringify(cnySale.body?.message || ''));
  const fin = await api('finance/analytics');
  const finData = fin.body?.result;
  const salesRevenue = Number(finData?.profit?.salesRevenue);
  check('报表币种口径下发（base=CNY，含 USD）', finData?.currency?.base === 'CNY' && Array.isArray(finData?.currency?.present) && finData.currency.present.includes('USD'), JSON.stringify(finData?.currency));
  check('报表按本位币折算：销售收入 = 200*7.1 + 100 = 1520（非直接相加 300）', Math.abs(salesRevenue - 1520) < 0.01, `salesRevenue=${salesRevenue}`);
  check('报表发票收入折算口径存在', typeof finData?.profit?.invoiceRevenue === 'number', `invoiceRevenue=${finData?.profit?.invoiceRevenue}`);

  // 8. 列表回显币种字段
  const saleList = await api('sale/list?page=1&items=10');
  const usdSaleRow = (saleList.body?.result || []).find((s) => s._id === sale.body.result._id);
  check('销售列表回显 currency/exchangeRate', usdSaleRow?.currency === 'USD' && Number(usdSaleRow?.exchangeRate) === 7.1, JSON.stringify({ currency: usdSaleRow?.currency, exchangeRate: usdSaleRow?.exchangeRate }));

  // 9. 回滚脚本：004 列移除 → 迁移重放恢复
  const beforeRollback = await p.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE column_name='currency' AND table_name IN ('sales','purchases','payments','paymentouts')`);
  sync('node', ['scripts/rollback-004-multi-currency.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const afterRollback = await p.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE column_name='currency' AND table_name IN ('sales','purchases','payments','paymentouts')`);
  check('回滚脚本移除 currency/exchangeRate 列', afterRollback.rows[0].n === 0 && beforeRollback.rows[0].n === 4, `before=${beforeRollback.rows[0].n} after=${afterRollback.rows[0].n}`);
  const recAfter = await p.query(`SELECT COUNT(*)::int AS n FROM "schema_migrations" WHERE "version" = '004_multi_currency'`);
  check('回滚脚本移除 004 迁移记录', recAfter.rows[0].n === 0);
  sync('node', ['db/migrate.js'], { cwd: BACKEND, env: { ...process.env, DATABASE: DB_URL } });
  const restored = await p.query(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE column_name IN ('currency','exchangeRate') AND table_name IN ('sales','purchases','payments','paymentouts')`);
  check('迁移重放恢复 004 列（8 列）', restored.rows[0].n === 8, `n=${restored.rows[0].n}`);
  await p.end();

  // 10. 浏览器：前端设置页多币种页签 + 采购建单页币种选择
  const { chromium } = await import('file:///C:/lgct-admin-console/node_modules/playwright-core/index.mjs');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => { try { window.localStorage.setItem('server_url', 'http://127.0.0.1:8897'); } catch { /* ignore */ } });
  const page = await context.newPage();
  await page.goto(`${WEB}/login`);
  await page.getByLabel('账号').fill('a@iso.test');
  await page.getByLabel('密码').fill('PassA!2026');
  await page.getByRole('button', { name: '登录' }).click();
  try { await page.waitForURL('**/', { timeout: 20000 }); } catch { /* ignore */ }
  check('浏览器登录成功', page.url().endsWith('/'), page.url());
  await page.goto(`${WEB}/settings`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(1500);
  console.log('[diag] settings url:', page.url(), '| tabs:', await page.getByRole('tab').count());
  const currencyTab = page.getByRole('tab', { name: '多币种' });
  check('设置页含「多币种」页签', (await currencyTab.count()) > 0);
  await currencyTab.click();
  await sleep(800);
  const baseSelect = page.locator('select').first();
  const baseVal = await baseSelect.inputValue().catch(() => '');
  check('设置页本位币下拉存在（默认 CNY）', (await baseSelect.count()) > 0 && baseVal === 'CNY', `value=${baseVal}`);
  const ratesBox = page.getByPlaceholder('{"USD": 7.1, "HKD": 0.91}');
  const ratesVal = await ratesBox.inputValue().catch(() => '');
  check('设置页汇率表输入框回显种子汇率', (await ratesBox.count()) > 0 && ratesVal.includes('USD'), `value=${ratesVal}`);

  await page.goto(`${WEB}/purchase/create`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(1500);
  const currencyCard = page.locator('section', { has: page.locator('h2:text-is("币种")') }).first();
  const cardText = await currencyCard.innerText().catch(() => '');
  check('采购建单页币种卡片含折算提示（本位币）', cardText.includes('本位币'), cardText.slice(0, 80));
  await currencyCard.locator('[role="combobox"]').first().click();
  await sleep(600);
  const usdOption = await page.getByRole('option', { name: 'USD' }).count();
  check('采购建单页币种选择展开含 USD 选项', usdOption > 0, `options=${usdOption}`);

  await browser.close();

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, suite: 'erp-multi-currency', cases: results.length, failed: failed.map((f) => f.name) }, null, 2));
  if (failed.length) process.exitCode = 1;
}

main()
  .catch((err) => { console.error('验证失败:', err && err.message ? err.message : err); process.exitCode = 1; })
  .finally(() => {
    if (browser) { try { browser.close().catch(() => {}); } catch { /* ignore */ } }
    killTree(backendPid);
    killTree(frontendPid);
    try { spawnSync(join(PG_BIN, 'pg_ctl.exe'), ['-D', DATA_DIR, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', timeout: 30_000 }); } catch { /* ignore */ }
    try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
  });
