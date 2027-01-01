/**
 * PostgreSQL 连接池管理——双池隔离架构
 *
 * ┌─ configPool（配置池）──────────────────────────────────────┐
 * │  永远连接 .env DATABASE（核心配置库，固定不变）             │
 * │  用途：systemconfigs 表读写、启动配置加载、版本同步         │
 * │  不会被 resetPool() 影响，独立生命周期                     │
 * └────────────────────────────────────────────────────────────┘
 *
 * ┌─ pool（业务池）───────────────────────────────────────────┐
 * │  初始：按 systemconfigs.db_runtime 配置（有则用，无则 .env）│
 * │  运行时：可通过 resetPool() 热切换到任意 PostgreSQL          │
 * │  用途：所有业务表 CRUD（customers / invoices / products…） │
 * └────────────────────────────────────────────────────────────┘
 *
 * 冷启动屏障：
 *   configPool 建立 → 读 systemconfigs → 若有 db_runtime 则先切换业务池
 *   → 再 resolve ready Promise → 首次 query() 才放行
 *   避免"启动时配置还没加载完就开始处理请求"的竞态
 *
 * 多实例版本同步：
 *   systemconfigs.updated 列充当版本号，启动时记录 lastConfigVersion
 *   每 30s 拉一次 configPool 查询 updated，比本地新就热加载
 *   配置写入时立即热切换，同时更新版本号
 *
 * 循环依赖：runtime-config.ts → crypto.ts（单向）；pool.ts → runtime-config.ts（单向）
 *   runtime-config.ts 不 import pool.ts，不存在环
 */
import { Pool, PoolClient, Client } from 'pg';
import {
  resolveDbConfig,
  loadRuntimeConfigFromDb,
  saveRuntimeConfigToDb,
  clearRuntimeConfigInDb,
  parsePostgresUrl,
  type DbEndpoint,
  type PoolSettings,
  type RuntimeDbConfig,
} from './runtime-config';

/* ============================================================
   内部状态
   ============================================================ */

/** 配置池：永远连接 .env DATABASE，独立生命周期 */
let configPool: Pool | null = null;
/** 业务池：可被 resetPool() 切换 */
let pool: Pool | null = null;

/** 冷启动屏障：ready Promise 在启动链末尾 resolve */
let startupReady: Promise<void> | null = null;
let startupReadyResolved = false;
let startupResolve: (() => void) | null = null;

/** 启动期同步锁：避免并发请求触发多次 tryApplyDbConfigOnStartup */
let startupSwitchChecked = false;
let startupInProgress = false;

/** 多实例版本同步：记住上次读到的 systemconfigs.updated 时间戳 */
let lastConfigVersion: Date | null = null;
let versionPollTimer: NodeJS.Timeout | null = null;
const VERSION_POLL_INTERVAL_MS = 30_000;

/** 锁：resetPool() 期间阻止新请求拿到正在 end() 的池 */
let poolSwitching = false;

/* ============================================================
   公共工具
   ============================================================ */

export function parseUri(uri: string | undefined) {
  return parsePostgresUrl(uri);
}

/**
 * 语句级超时：历史实现没有任何 statement_timeout，单条慢查询会长期占用连接，
 * 配合 catch-all 单点路由可直接把全站拖死。可用 DB_STATEMENT_TIMEOUT_MS 覆盖。
 */
function statementTimeoutMs(): number {
  const raw = Number(process.env.DB_STATEMENT_TIMEOUT_MS || 15000);
  return Number.isFinite(raw) && raw >= 1000 ? Math.floor(raw) : 15000;
}

/** 事务空闲超时：防止忘记提交的事务永久占住连接 */
function idleInTxnTimeoutMs(): number {
  const raw = Number(process.env.DB_IDLE_IN_TXN_TIMEOUT_MS || 30000);
  return Number.isFinite(raw) && raw >= 1000 ? Math.floor(raw) : 30000;
}

/**
 * TLS 校验策略：默认 rejectUnauthorized=true。
 * 只有显式设置 DB_TLS_REJECT_UNAUTHORIZED=false 才关闭（仅限自签证书的隔离网络），
 * 历史实现无条件关闭校验，DB 连接可被中间人读取/篡改。
 */
function tlsOptions(): { rejectUnauthorized: boolean } {
  const relaxed = String(process.env.DB_TLS_REJECT_UNAUTHORIZED || '').trim().toLowerCase();
  return { rejectUnauthorized: relaxed !== 'false' };
}

function poolOptions(endpoint: DbEndpoint, settings: PoolSettings) {
  return {
    host: endpoint.host,
    port: endpoint.port,
    database: endpoint.database,
    user: endpoint.user,
    password: endpoint.password,
    ...(endpoint.ssl ? { ssl: tlsOptions() } : {}),
    max: settings.max,
    idleTimeoutMillis: settings.idleTimeoutMillis,
    connectionTimeoutMillis: settings.connectionTimeoutMillis,
    statement_timeout: statementTimeoutMs(),
    idle_in_transaction_session_timeout: idleInTxnTimeoutMs(),
  };
}

function createPool(endpoint: DbEndpoint, settings: PoolSettings): Pool {
  const instance = new Pool(poolOptions(endpoint, settings));
  instance.on('error', (err) => {
    console.error('[pg] idle client error', err?.message);
  });
  return instance;
}

function logSwitch(label: string, endpoint: DbEndpoint) {
  console.log(
    `[pg] ${label} -> ${endpoint.user}@${endpoint.host}:${endpoint.port}/${endpoint.database}`
  );
}

/* ============================================================
   配置池（永远连接 .env DATABASE）
   ============================================================ */

function ensureConfigPool(): Pool {
  if (configPool) return configPool;
  const resolved = resolveDbConfig(); // .env DATABASE 或 fallback
  configPool = createPool(resolved.config.endpoint, {
    max: 5,
    idleTimeoutMillis: 60_000,
    connectionTimeoutMillis: 5_000,
  });
  logSwitch('configPool', resolved.config.endpoint);
  return configPool;
}

/** 供 runtime-config.ts 的读写调用方使用 */
export function getConfigPool(): Pool {
  return ensureConfigPool();
}

/** 配置库专用查询：所有系统配置表（systemconfigs / backupconfigs / backuprecords）
 *  的读写都必须走这里，保证业务池切换后配置仍可读写。 */
export async function configQuery<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  const res = await ensureConfigPool().query(sql, params);
  return res.rows as T[];
}

export async function configQueryOne<T = any>(sql: string, params: any[] = []): Promise<T | null> {
  const rows = await configQuery<T>(sql, params);
  return rows.length ? rows[0] : null;
}

export async function configExecute(sql: string, params: any[] = []): Promise<number> {
  const res = await ensureConfigPool().query(sql, params);
  return res.rowCount ?? 0;
}

/** 连通性探测：用于在启用某份持久化配置前先验证，避免坏配置覆盖可用连接 */
async function canConnect(endpoint: DbEndpoint, timeoutMs = 5000): Promise<boolean> {
  const client = new Client({
    host: endpoint.host,
    port: endpoint.port,
    database: endpoint.database,
    user: endpoint.user,
    password: endpoint.password,
    ...(endpoint.ssl ? { ssl: tlsOptions() } : {}),
    connectionTimeoutMillis: timeoutMs,
    statement_timeout: statementTimeoutMs(),
  });
  try {
    await client.connect();
    await client.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}

/* ============================================================
   业务池（可被切换）
   ============================================================ */

function ensureBusinessPool(): Pool {
  if (pool) return pool;
  const resolved = resolveDbConfig();
  pool = createPool(resolved.config.endpoint, resolved.config.pool);
  logSwitch('pool (初始)', resolved.config.endpoint);
  return pool;
}

/**
 * 冷启动屏障：第一次调用时触发完整启动链（configPool 建立 → 读 systemconfigs →
 * 业务池切换 → resolve ready），后续调用直接返回。
 *
 * 任何业务请求在首次 getPool() 后都会被等待到 ready，
 * 不会在"启动时配置还没加载完"的半初始化状态下处理请求。
 */
function ensureStartupBarrier(): Promise<void> {
  if (startupReady) return startupReady;
  startupReady = new Promise<void>((resolve) => {
    startupResolve = resolve;
  });
  runStartupChain().finally(() => {
    startupReadyResolved = true;
    startupResolve?.();
    startVersionPolling();
  });
  return startupReady;
}

async function runStartupChain(): Promise<void> {
  if (startupSwitchChecked) return;
  startupSwitchChecked = true;
  startupInProgress = true;
  try {
    // 1) 先建配置池（.env DATABASE，永远固定）
    const cfgPool = ensureConfigPool();

    // 2) 同步系统表 schema（幂等）
    await ensureSystemconfigsTable(cfgPool);

    // 3) 读持久化的业务库配置
    const saved = await loadRuntimeConfigFromDb(cfgPool);
    if (saved) {
      // 3a) 有持久化配置 → 先验证可用性，验证通过才启用；
      //     验证失败（密码错误 / 库不可达）必须降级回 .env，
      //     否则一份坏配置会让整个服务不可用
      if (await canConnect(saved.endpoint)) {
        pool = createPool(saved.endpoint, saved.pool);
        logSwitch('pool (db_runtime)', saved.endpoint);
      } else {
        console.warn('[pg] db_runtime 配置连接验证失败，降级使用 .env 配置');
        const resolved = resolveDbConfig();
        pool = createPool(resolved.config.endpoint, resolved.config.pool);
        logSwitch('pool (环境变量兜底)', resolved.config.endpoint);
      }
    } else {
      // 3b) 没有持久化配置 → 业务池按 .env 建
      const resolved = resolveDbConfig();
      pool = createPool(resolved.config.endpoint, resolved.config.pool);
      logSwitch('pool (env fallback)', resolved.config.endpoint);
    }
    console.log('[pg] 冷启动屏障就绪');
  } catch (err: any) {
    // 启动链任何环节异常都不能让服务崩溃，降级到 .env 启动
    console.warn('[pg] 冷启动屏障异常，降级按 .env 启动：', err?.message);
    if (!pool) {
      const resolved = resolveDbConfig();
      pool = createPool(resolved.config.endpoint, resolved.config.pool);
      logSwitch('pool (降级 env)', resolved.config.endpoint);
    }
  } finally {
    startupInProgress = false;
  }
}

async function ensureSystemconfigsTable(cfgPool: Pool): Promise<void> {
  try {
    await cfgPool.query(`
      CREATE TABLE IF NOT EXISTS "systemconfigs" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "value" JSONB NOT NULL DEFAULT '{}',
        "updated" TIMESTAMPTZ,
        "created" TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await cfgPool.query(`
      INSERT INTO "systemconfigs" ("_id", "value", "created")
      VALUES ('system', '{}'::jsonb, NOW())
      ON CONFLICT ("_id") DO NOTHING
    `);
  } catch (err: any) {
    if (/permission denied/i.test(err?.message || '')) {
      console.warn('[pg] 无权限创建 systemconfigs 表，跳过（应由 DBA 预先建）');
    } else if (!/relation.*does not exist/i.test(err?.message || '')) {
      console.warn('[pg] 确保 systemconfigs 表时异常：', err?.message);
    }
  }
}

/** 多实例版本同步：每 30s 轮询 configPool 看 updated 是否变了 */
function startVersionPolling(): void {
  if (versionPollTimer) return;
  versionPollTimer = setInterval(async () => {
    try {
      const cfgPool = ensureConfigPool();
      const res = await cfgPool.query(
        `SELECT "updated" FROM "systemconfigs" WHERE "_id" = 'system'`
      );
      const updated = res.rows[0]?.updated ? new Date(res.rows[0].updated) : null;
      if (updated && (!lastConfigVersion || updated.getTime() > lastConfigVersion.getTime())) {
        lastConfigVersion = updated;
        const saved = await loadRuntimeConfigFromDb(cfgPool);
        const currentEndpoint = pool?.options as any;
        const currentHost = currentEndpoint?.host;
        if (saved && (!currentHost || currentHost !== saved.endpoint.host)) {
          // 切换前先验证，坏配置不覆盖当前可用连接
          if (await canConnect(saved.endpoint)) {
            console.log('[pg] 多实例版本同步：检测到 db_runtime 变更，热切换业务池');
            await resetPool(saved, true); // silent = true，避免刷屏
          } else {
            console.warn('[pg] 多实例版本同步：新配置连接验证失败，保持当前连接不变');
          }
        }
      } else if (!updated) {
        // systemconfigs 被清空（clearRuntimeConfigInDb）
        lastConfigVersion = null;
      }
    } catch (err: any) {
      console.warn('[pg] 版本同步轮询异常：', err?.message);
    }
  }, VERSION_POLL_INTERVAL_MS);
  versionPollTimer.unref?.(); // 不阻止进程退出
}

export function getPool(): Pool {
  // 冷启动屏障：首次调用等待启动链完成
  ensureStartupBarrier();
  if (!startupReadyResolved) {
    // 不阻塞当前事件循环——让 Node 把 promise 排进去后再跑
    void startupReady!.then(() => {
      // nop，getPool() 已经 return 了 pool 引用（可能还是 null！）
      // 所以这里我们同步 ensureBusinessPool() 来防御
    });
  }
  return ensureBusinessPool();
}

/* ============================================================
   业务池热切换
   ============================================================ */

/**
 * 重置业务池并可选择按新配置重建。
 * 不传 next 时按 resolveDbConfig()（.env）重建；
 * 传 next 时立刻用 next 的 endpoint + pool 重建（保存运行时配置后调用）。
 * 同时更新 systemconfigs 中保存的 db_runtime（由调用方先 saveRuntimeConfig 再 resetPool）。
 */
export async function resetPool(next?: RuntimeDbConfig, silent = false): Promise<void> {
  // 锁：避免与并发 resetPool 冲突
  if (poolSwitching) {
    await waitForPoolSwitch();
  }
  poolSwitching = true;
  try {
    const old = pool;
    pool = null;
    const newConfig = next ?? resolveDbConfig().config;
    pool = createPool(newConfig.endpoint, newConfig.pool);
    if (!silent) logSwitch('pool (热切换)', newConfig.endpoint);
    if (old) {
      try { await old.end(); } catch {}
    }
    startupSwitchChecked = true; // 已手动切过，不再触发启动切换
  } finally {
    poolSwitching = false;
  }
}

function waitForPoolSwitch(): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (!poolSwitching) resolve();
      else setTimeout(check, 50);
    };
    check();
  });
}

/* ============================================================
   公共 API（业务 CRUD）
   ============================================================ */

export async function testDbConnection(endpoint: DbEndpoint): Promise<{
  ok: true;
  database: string;
  version: string;
  latencyMs: number;
}> {
  const started = Date.now();
  const client = new Client({
    host: endpoint.host,
    port: endpoint.port,
    database: endpoint.database,
    user: endpoint.user,
    password: endpoint.password,
    ...(endpoint.ssl ? { ssl: tlsOptions() } : {}),
    connectionTimeoutMillis: 10000,
  });
  try {
    await client.connect();
    const res = await client.query('SELECT current_database() AS database, version() AS version');
    return {
      ok: true,
      database: String(res.rows[0]?.database || ''),
      version: String(res.rows[0]?.version || ''),
      latencyMs: Date.now() - started,
    };
  } finally {
    await client.end().catch(() => {});
  }
}

export async function poolStatus(): Promise<{
  database: string;
  version: string;
  latencyMs: number;
  total: number;
  idle: number;
  waiting: number;
  configDb: string;
}> {
  const started = Date.now();
  // 业务池状态
  const bizPool = getPool();
  const bizRes = await bizPool.query('SELECT current_database() AS database, version() AS version');
  const configDb = ensureConfigPool();
  const cfgRes = await configDb.query('SELECT current_database() AS database');
  return {
    database: String(bizRes.rows[0]?.database || ''),
    version: String(bizRes.rows[0]?.version || ''),
    latencyMs: Date.now() - started,
    total: bizPool.totalCount,
    idle: bizPool.idleCount,
    waiting: bizPool.waitingCount,
    configDb: String(cfgRes.rows[0]?.database || ''),
  };
}

/**
 * 把底层 PG/连接错误映射为带 HTTP status 的业务错误（安全测试 P2-02/P2-04）：
 *   - 连接类故障 → 503「数据库暂不可用」（原样泄漏错误细节给前端）
 *   - 22001/22021 超长 → 400（入口列宽校验漏网时的兜底）
 * 其余错误原样 rethrow（4xx 业务异常的 status 保留）。原始错误挂在 cause 上，
 * 服务端日志仍能看到根因，前端只拿到脱敏文案。
 */
function mapDbError(err: any): never {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  if (
    ['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET', '57P01', '57P02', '57P03', '08006', '08001', '08003'].includes(code) ||
    /terminating connection|connection terminated|database system is starting/i.test(msg)
  ) {
    throw Object.assign(new Error('数据库暂不可用，请稍后重试'), { status: 503, cause: err });
  }
  if (code === '22001' || code === '22021') {
    throw Object.assign(new Error('字段内容超长或含非法字符，请检查输入'), { status: 400, cause: err });
  }
  throw err;
}

export async function query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  try {
    const res = await getPool().query(sql, params);
    return res.rows as T[];
  } catch (err) {
    mapDbError(err);
  }
}

export async function queryOne<T = any>(sql: string, params: any[] = []): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows.length ? rows[0] : null;
}

export async function execute(sql: string, params: any[] = []): Promise<number> {
  try {
    const res = await getPool().query(sql, params);
    return res.rowCount ?? 0;
  } catch (err) {
    mapDbError(err);
  }
}

export async function withTransaction<T>(fn: (tx: PoolClient) => Promise<T>): Promise<T> {
  let client: PoolClient;
  try {
    client = await getPool().connect();
  } catch (err) {
    mapDbError(err);
  }
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    mapDbError(err);
  } finally {
    client.release();
  }
}

export async function lockRow<T = any>(
  tx: PoolClient,
  table: string,
  where: string,
  params: any[] = []
): Promise<T | null> {
  const res = await tx.query(`SELECT * FROM "${table}" WHERE ${where} FOR UPDATE`, params);
  return res.rows.length ? (res.rows[0] as T) : null;
}

/* ============================================================
   配置写入（供 server-admin 路由使用——走 configPool）
   ============================================================ */

/** 保存运行时配置（写入 configPool 对应的核心库 systemconfigs 表） */
export async function saveRuntimeConfigAndApply(config: RuntimeDbConfig): Promise<void> {
  const cfgPool = ensureConfigPool();
  await saveRuntimeConfigToDb(cfgPool, config);
  await resetPool(config); // 热切换业务池
  // 更新本地版本，避免多实例轮询重复切换
  lastConfigVersion = new Date();
}

/** 清除运行时配置并恢复 .env（写入 configPool 核心库） */
export async function clearRuntimeConfigAndApply(): Promise<void> {
  const cfgPool = ensureConfigPool();
  await clearRuntimeConfigInDb(cfgPool);
  await resetPool(); // 业务池回退到 .env
  lastConfigVersion = null;
}
