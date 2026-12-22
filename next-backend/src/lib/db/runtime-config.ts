/**
 * 服务端运行时数据库配置（持久化在 systemconfigs 表中）。
 *
 * 设计要点：
 *   - 启动时连接池尚未建立，必须先从 .env DATABASE 建"初始池"
 *   - 初始池建立后，异步查询 systemconfigs 表：若有保存的 db_runtime 配置，
 *     则 resetPool() 切换过去，实现热加载
 *   - 保存/恢复均走 DB，彻底脱离文件系统（Trae FaaS 平台文件系统不可持久化）
 *   - 密码在 JSONB 中以 AES-256-GCM 密文存储
 *   - 多实例部署时所有实例读同一张 systemconfigs 表，天然一致
 *
 * 循环依赖说明：
 *   runtime-config.ts 只依赖 pg type 与 crypto.ts，不反向依赖 pool.ts。
 *   pool.ts 依赖 runtime-config.ts（resolveDbConfig / loadRuntimeConfigFromDb）。
 *   调用链是单向的：route → pool → runtime-config，不存在环。
 */
import type { Pool } from 'pg';
import { encryptValue, decryptValue } from './crypto';

export interface DbEndpoint {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
}

export interface PoolSettings {
  max: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
}

export interface RuntimeDbConfig {
  endpoint: DbEndpoint;
  pool: PoolSettings;
  updatedAt: string;
}

export interface PublicDbEndpoint extends Omit<DbEndpoint, 'password'> {
  hasPassword: boolean;
}

export interface ResolvedDbConfig {
  source: 'env' | 'fallback';
  config: RuntimeDbConfig;
}

const CONFIG_VERSION = 1;
const SYSTEMCONFIGS_PK = 'system';
const DB_RUNTIME_KEY = 'db_runtime';

export const DEFAULT_POOL: PoolSettings = {
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
};

function numberIn(value: any, fallback: number, min: number, max: number) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function parsePostgresUrl(url: string | undefined | null): DbEndpoint | null {
  const raw = String(url || '').trim();
  if (!raw.startsWith('postgres://') && !raw.startsWith('postgresql://')) return null;
  try {
    const u = new URL(raw);
    return {
      host: u.hostname || '127.0.0.1',
      port: Number(u.port) || 5432,
      database: (u.pathname || '/idurar_erp').replace(/^\//, '') || 'idurar_erp',
      user: decodeURIComponent(u.username || 'postgres'),
      password: decodeURIComponent(u.password || ''),
      ssl: /[?&]sslmode=(require|prefer|verify-ca|verify-full)/i.test(raw),
    };
  } catch {
    return null;
  }
}

export function envDbEndpoint(): DbEndpoint | null {
  return parsePostgresUrl(process.env.DATABASE);
}

function fallbackEndpoint(): DbEndpoint {
  return {
    host: '127.0.0.1',
    port: 5432,
    database: 'idurar_erp',
    user: 'postgres',
    password: process.env.PGPASSWORD || '',
    ssl: false,
  };
}

function normalizeEndpoint(input: Partial<DbEndpoint>, base: DbEndpoint): DbEndpoint {
  const host = String(input.host ?? base.host).trim();
  const database = String(input.database ?? base.database).trim();
  const user = String(input.user ?? base.user).trim();
  const password = input.password ? String(input.password) : base.password;
  return {
    host: host || base.host,
    port: numberIn(input.port ?? base.port, 5432, 1, 65535),
    database: database || base.database,
    user: user || base.user,
    password,
    ssl: input.ssl === undefined ? base.ssl : input.ssl === true,
  };
}

function normalizePool(input: Partial<PoolSettings>, base: PoolSettings): PoolSettings {
  return {
    max: numberIn(input.max, base.max, 1, 50),
    idleTimeoutMillis: numberIn(input.idleTimeoutMillis, base.idleTimeoutMillis, 1000, 600000),
    connectionTimeoutMillis: numberIn(
      input.connectionTimeoutMillis,
      base.connectionTimeoutMillis,
      1000,
      60000
    ),
  };
}

/**
 * 同步解析初始连接参数——启动时没有连接池，只能从环境变量拿到初始连接信息。
 * 连接池建好后应调用 pool.ts 的 resetPool() 切换到 systemconfigs 里持久化的配置。
 */
export function resolveDbConfig(): ResolvedDbConfig {
  const env = envDbEndpoint();
  if (env) {
    return { source: 'env', config: { endpoint: env, pool: DEFAULT_POOL, updatedAt: '' } };
  }
  return {
    source: 'fallback',
    config: { endpoint: fallbackEndpoint(), pool: DEFAULT_POOL, updatedAt: '' },
  };
}

/**
 * 异步：从已建立的连接池查询 systemconfigs 表中的 db_runtime 配置。
 * 表不存在 / 没有数据 / 查询异常 都返回 null（让调用方知道"没有保存的配置"）。
 */
export async function loadRuntimeConfigFromDb(pool: Pool): Promise<RuntimeDbConfig | null> {
  try {
    const res = await pool.query(
      `SELECT value FROM "systemconfigs" WHERE "_id" = $1 LIMIT 1`,
      [SYSTEMCONFIGS_PK]
    );
    const row = res.rows[0];
    if (!row || !row.value) return null;
    const payload = (row.value as any)[DB_RUNTIME_KEY];
    if (!payload || !payload.endpoint) return null;

    const ep = payload.endpoint;
    // 兼容旧格式：密码可能是明文或已加密
    let password = String(ep.password || '');
    try {
      const dec = decryptValue(password);
      if (dec && dec !== password) password = dec;
    } catch {
      /* 不是密文，当作用明文 */
    }
    return {
      endpoint: {
        host: String(ep.host || ''),
        port: numberIn(ep.port, 5432, 1, 65535),
        database: String(ep.database || ''),
        user: String(ep.user || ''),
        password,
        ssl: ep.ssl === true,
      },
      pool: normalizePool(payload.pool || {}, DEFAULT_POOL),
      updatedAt: String(payload.updatedAt || ''),
    };
  } catch (err: any) {
    // systemconfigs 表不存在（尚未建表）时静默返回 null，
    // 不要在启动链上炸掉——此时连接池本身就是按 .env 建的，能正常工作
    if (/relation.*does not exist/i.test(err?.message || '')) return null;
    console.warn('[systemconfigs] 读取失败，回退到 .env：', err?.message);
    return null;
  }
}

/**
 * 将运行时配置写入 systemconfigs 表。
 * 密码走 AES-256-GCM 加密，存储在 JSONB.value.db_runtime.endpoint.password。
 * upsert 保证单行。
 */
export async function saveRuntimeConfigToDb(pool: Pool, config: RuntimeDbConfig): Promise<void> {
  const encrypted = encryptValue(config.endpoint.password);
  const payload: any = {};
  payload[DB_RUNTIME_KEY] = {
    version: CONFIG_VERSION,
    endpoint: { ...config.endpoint, password: encrypted },
    pool: config.pool,
    updatedAt: config.updatedAt,
  };
  await pool.query(
    `INSERT INTO "systemconfigs" ("_id", "value", "updated")
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT ("_id") DO UPDATE
     SET "value" = jsonb_set(COALESCE("systemconfigs"."value", '{}'::jsonb), $3, $2::jsonb -> $4, true),
         "updated" = NOW()`,
    [SYSTEMCONFIGS_PK, payload, `{${DB_RUNTIME_KEY}}`, DB_RUNTIME_KEY]
  );
}

/** 删除 systemconfigs 中的 db_runtime 键（恢复 .env） */
export async function clearRuntimeConfigInDb(pool: Pool): Promise<void> {
  await pool.query(
    `UPDATE "systemconfigs"
     SET "value" = COALESCE("value", '{}'::jsonb) - $1,
         "updated" = NOW()
     WHERE "_id" = $1`,
    [SYSTEMCONFIGS_PK]
  );
}

/** 构造保存入参——空密码沿用当前生效密码 */
export function buildConfigForSave(input: any, current: RuntimeDbConfig): RuntimeDbConfig {
  // 常见误填：把完整连接串粘进"密码"字段。若不拦截，
  // 该值会被当作密码写入并通过热切换生效，导致全站认证失败
  const rawPassword = input?.password ? String(input.password).trim() : '';
  if (/^postgres(ql)?:\/\//i.test(rawPassword)) {
    throw Object.assign(
      new Error('“密码”不能填写连接串，请只填写数据库密码'),
      { status: 400 }
    );
  }
  const endpoint = normalizeEndpoint(
    {
      host: input?.host,
      port: input?.port,
      database: input?.database,
      user: input?.user,
      password: input?.password,
      ssl: input?.ssl,
    },
    current.endpoint
  );
  if (!endpoint.host || !endpoint.database || !endpoint.user) {
    throw Object.assign(new Error('主机、数据库名和用户名不能为空'), { status: 400 });
  }
  return {
    endpoint,
    pool: normalizePool(input?.pool || {}, current.pool),
    updatedAt: new Date().toISOString(),
  };
}

export function publicEndpoint(ep: DbEndpoint): PublicDbEndpoint {
  return {
    host: ep.host,
    port: ep.port,
    database: ep.database,
    user: ep.user,
    ssl: ep.ssl,
    hasPassword: Boolean(ep.password),
  };
}

export interface ConfigView {
  source: 'env' | 'fallback';
  active: PublicDbEndpoint;
  pool: PoolSettings;
  updatedAt: string | null;
  env: PublicDbEndpoint | null;
}

/** 纯同步视图：展示当前生效的初始配置（.env）和是否有 DB 覆盖。
 *  注意：此函数不触发 DB 查询——DB 覆盖状态需调用方从 pool 查询后自己填。 */
export function configView(): ConfigView {
  const env = envDbEndpoint();
  const fallback = fallbackEndpoint();
  return {
    source: env ? 'env' : 'fallback',
    active: publicEndpoint(env || fallback),
    pool: DEFAULT_POOL,
    updatedAt: null,
    env: env ? publicEndpoint(env) : null,
  };
}

/** server-admin 路由层便捷别名 */
export const saveRuntimeConfig = saveRuntimeConfigToDb;
export const clearRuntimeConfig = clearRuntimeConfigInDb;
