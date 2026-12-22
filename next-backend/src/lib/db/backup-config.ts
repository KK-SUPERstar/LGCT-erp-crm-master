/**
 * 数据库备份配置与执行记录的读写。
 *
 * 配置为单行记录（_id = 'backup-config'），对外只返回密码是否存在，
 * 明文密码仅在本进程内用于建立连接。
 */
// 备份配置与备份记录都存在配置库（.env DATABASE）中，
// 必须走独立的配置连接池，避免业务池切换后无法读写配置
import {
  configExecute as execute,
  configQuery as query,
  configQueryOne as queryOne,
} from '@/lib/db/pool';
import { encryptValue, decryptValue } from './crypto';
import { genId } from './num';

export const CONFIG_ID = 'backup-config';

export type ScheduleMode = 'hourly' | 'daily' | 'weekly';

export interface BackupEndpoint {
  engine: string;
  host: string;
  port: number;
  database: string;
  user: string;
  /** 明文密码，仅存在于内存 */
  password: string;
  ssl: boolean;
}

export interface BackupConfig {
  enabled: boolean;
  source: BackupEndpoint;
  target: BackupEndpoint;
  scheduleMode: ScheduleMode;
  intervalHours: number;
  weekday: number;
  hour: number;
  minute: number;
  lastRunAt: string | null;
  lastStatus: string | null;
  updatedAt: string | null;
}

export interface EndpointInput {
  engine?: string;
  host?: string;
  port?: number | string;
  database?: string;
  user?: string;
  password?: string;
  ssl?: boolean;
}

const str = (v: any) => String(v ?? '').trim();
const num = (v: any, fallback: number, min: number, max: number) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

function rowToEndpoint(row: any, prefix: 'source' | 'target'): BackupEndpoint {
  const cap = prefix === 'source' ? 'source' : 'target';
  const endpoint: BackupEndpoint = {
    engine: str(row[`${cap}Engine`]) || 'selfhost',
    host: str(row[`${cap}Host`]),
    port: num(row[`${cap}Port`], 5432, 1, 65535),
    database: str(row[`${cap}Database`]),
    user: str(row[`${cap}User`]),
    password: decryptValue(row[`${cap}Password`]),
    ssl: row[`${cap}Ssl`] !== false,
  };
  // 历史数据自愈：已保存端点缺少密码（旧版本保存时未落库 / 密钥变更无法解密）时，
  // 若该端点与平台默认连接串同源，回退使用环境变量里的密码，
  // 避免空密码连接触发 pg 的 "client password must be a string"
  if (!endpoint.password) {
    const env = parseDbUrl(prefix === 'source' ? process.env.DATABASE : process.env.BACKUP_DB_URL);
    if (env?.password && env.host && env.host === endpoint.host) {
      endpoint.password = env.password;
    }
  }
  return endpoint;
}

export async function getConfigRow(): Promise<any | null> {
  return queryOne<any>(`SELECT * FROM "backupconfigs" WHERE "_id" = $1 LIMIT 1`, [CONFIG_ID]);
}

export async function readBackupConfig(): Promise<BackupConfig | null> {
  const row = await getConfigRow();
  if (!row) return null;
  const mode = ['hourly', 'daily', 'weekly'].includes(str(row.scheduleMode))
    ? (str(row.scheduleMode) as ScheduleMode)
    : 'daily';
  return {
    enabled: row.enabled === true,
    source: rowToEndpoint(row, 'source'),
    target: rowToEndpoint(row, 'target'),
    scheduleMode: mode,
    intervalHours: num(row.intervalHours, 24, 1, 168),
    weekday: num(row.weekday, 1, 1, 7),
    hour: num(row.hour, 2, 0, 23),
    minute: num(row.minute, 30, 0, 59),
    lastRunAt: row.lastRunAt ? new Date(row.lastRunAt).toISOString() : null,
    lastStatus: row.lastStatus || null,
    updatedAt: row.updated ? new Date(row.updated).toISOString() : null,
  };
}

/** 从连接串解析出端点（用于首次打开页面时预填当前生产库） */
export function parseDbUrl(url: string | undefined | null): BackupEndpoint | null {
  const raw = str(url);
  if (!raw.startsWith('postgres://') && !raw.startsWith('postgresql://')) return null;
  try {
    const u = new URL(raw);
    return {
      engine: 'selfhost',
      host: u.hostname,
      port: Number(u.port) || 5432,
      database: (u.pathname || '/').replace(/^\//, '') || 'postgres',
      user: decodeURIComponent(u.username || 'postgres'),
      password: decodeURIComponent(u.password || ''),
      ssl: /[?&]sslmode=(require|prefer|verify-ca|verify-full)/i.test(raw),
    };
  } catch {
    return null;
  }
}

/** 把端点拼回 PostgreSQL 连接串（密码做 URL 编码） */
export function toConnectionUrl(ep: BackupEndpoint): string {
  const user = encodeURIComponent(ep.user || 'postgres');
  const pass = encodeURIComponent(ep.password || '');
  const host = str(ep.host);
  const db = encodeURIComponent(ep.database || 'postgres');
  const ssl = ep.ssl ? 'require' : 'disable';
  return `postgresql://${user}:${pass}@${host}:${ep.port || 5432}/${db}?sslmode=${ssl}`;
}

function singleLine(v: any) {
  return str(v).replace(/[\r\n\t]/g, '');
}

/** 表单输入 → 端点（密码为空时沿用已保存的密码） */
export function mergeEndpoint(
  input: EndpointInput | undefined,
  existing: BackupEndpoint | null,
  envUrl?: string
): BackupEndpoint {
  const base = existing || parseDbUrl(envUrl) || null;
  const host = singleLine(input?.host !== undefined ? input.host : base?.host || '');
  const database = singleLine(input?.database !== undefined ? input.database : base?.database || '');
  const user = singleLine(input?.user !== undefined ? input.user : base?.user || '');
  const password = input?.password ? String(input.password) : base?.password || '';
  return {
    engine: singleLine(input?.engine) || base?.engine || 'selfhost',
    host,
    port: num(input?.port ?? base?.port, 5432, 1, 65535),
    database,
    user,
    password,
    ssl: input?.ssl !== undefined ? input.ssl !== false : base?.ssl !== false,
  };
}

export interface BackupConfigView {
  enabled: boolean;
  source: Omit<BackupEndpoint, 'password'> & { hasPassword: boolean };
  target: Omit<BackupEndpoint, 'password'> & { hasPassword: boolean };
  scheduleMode: ScheduleMode;
  intervalHours: number;
  weekday: number;
  hour: number;
  minute: number;
  lastRunAt: string | null;
  lastStatus: string | null;
  /** 平台环境变量是否提供了默认连接串（用于预填与兜底） */
  env: {
    sourceHost: string | null;
    targetHost: string | null;
  };
}

function publicEndpoint(ep: BackupEndpoint) {
  return {
    engine: ep.engine,
    host: ep.host,
    port: ep.port,
    database: ep.database,
    user: ep.user,
    ssl: ep.ssl,
    hasPassword: Boolean(ep.password),
  };
}

export function toConfigView(cfg: BackupConfig | null): BackupConfigView {
  const envSource = parseDbUrl(process.env.DATABASE);
  const envTarget = parseDbUrl(process.env.BACKUP_DB_URL);
  const empty: BackupEndpoint = {
    engine: 'selfhost',
    host: '',
    port: 5432,
    database: '',
    user: '',
    password: '',
    ssl: true,
  };
  const source = cfg?.source || envSource || empty;
  const target = cfg?.target || envTarget || empty;
  return {
    enabled: cfg?.enabled ?? false,
    source: publicEndpoint(source),
    target: publicEndpoint(target),
    scheduleMode: cfg?.scheduleMode || 'daily',
    intervalHours: cfg?.intervalHours ?? 24,
    weekday: cfg?.weekday ?? 1,
    hour: cfg?.hour ?? 2,
    minute: cfg?.minute ?? 30,
    lastRunAt: cfg?.lastRunAt ?? null,
    lastStatus: cfg?.lastStatus ?? null,
    env: {
      sourceHost: envSource?.host || null,
      targetHost: envTarget?.host || null,
    },
  };
}

export interface SaveConfigInput {
  enabled?: boolean;
  source?: EndpointInput;
  target?: EndpointInput;
  scheduleMode?: string;
  intervalHours?: number | string;
  weekday?: number | string;
  hour?: number | string;
  minute?: number | string;
}

export async function saveBackupConfig(input: SaveConfigInput, adminId: string): Promise<BackupConfigView> {
  const row = await getConfigRow();
  const existingSource = row ? rowToEndpoint(row, 'source') : null;
  const existingTarget = row ? rowToEndpoint(row, 'target') : null;

  const source = mergeEndpoint(input.source, existingSource, process.env.DATABASE);
  const target = mergeEndpoint(input.target, existingTarget, process.env.BACKUP_DB_URL);
  const enabled = input.enabled === true;

  if (enabled) {
    if (!source.host || !source.database || !source.user) {
      throw Object.assign(new Error('请填写完整的源数据库连接参数'), { status: 400 });
    }
    if (!target.host || !target.database || !target.user) {
      throw Object.assign(new Error('请填写完整的备份数据库连接参数'), { status: 400 });
    }
  }

  const mode: ScheduleMode = ['hourly', 'daily', 'weekly'].includes(str(input.scheduleMode))
    ? (str(input.scheduleMode) as ScheduleMode)
    : 'daily';
  const intervalHours = num(input.intervalHours, 24, 1, 168);
  const weekday = num(input.weekday, 1, 1, 7);
  const hour = num(input.hour, 2, 0, 23);
  const minute = num(input.minute, 30, 0, 59);

  const sourcePassword = input.source?.password
    ? encryptValue(String(input.source.password))
    : row?.sourcePassword || (source.password ? encryptValue(source.password) : '');
  const targetPassword = input.target?.password
    ? encryptValue(String(input.target.password))
    : row?.targetPassword || (target.password ? encryptValue(target.password) : '');

  await execute(
    `INSERT INTO "backupconfigs" (
       "_id", "removed", "enabled",
       "sourceEngine", "sourceHost", "sourcePort", "sourceDatabase", "sourceUser", "sourcePassword", "sourceSsl",
       "targetEngine", "targetHost", "targetPort", "targetDatabase", "targetUser", "targetPassword", "targetSsl",
       "scheduleMode", "intervalHours", "weekday", "hour", "minute",
       "updatedBy", "updated", "created"
     ) VALUES (
       $1, false, $2,
       $3, $4, $5, $6, $7, $8, $9,
       $10, $11, $12, $13, $14, $15, $16,
       $17, $18, $19, $20, $21,
       $22, now(), now()
     )
     ON CONFLICT ("_id") DO UPDATE SET
       "enabled" = EXCLUDED."enabled",
       "sourceEngine" = EXCLUDED."sourceEngine",
       "sourceHost" = EXCLUDED."sourceHost",
       "sourcePort" = EXCLUDED."sourcePort",
       "sourceDatabase" = EXCLUDED."sourceDatabase",
       "sourceUser" = EXCLUDED."sourceUser",
       "sourcePassword" = EXCLUDED."sourcePassword",
       "sourceSsl" = EXCLUDED."sourceSsl",
       "targetEngine" = EXCLUDED."targetEngine",
       "targetHost" = EXCLUDED."targetHost",
       "targetPort" = EXCLUDED."targetPort",
       "targetDatabase" = EXCLUDED."targetDatabase",
       "targetUser" = EXCLUDED."targetUser",
       "targetPassword" = EXCLUDED."targetPassword",
       "targetSsl" = EXCLUDED."targetSsl",
       "scheduleMode" = EXCLUDED."scheduleMode",
       "intervalHours" = EXCLUDED."intervalHours",
       "weekday" = EXCLUDED."weekday",
       "hour" = EXCLUDED."hour",
       "minute" = EXCLUDED."minute",
       "updatedBy" = EXCLUDED."updatedBy",
       "updated" = now()`,
    [
      CONFIG_ID,
      enabled,
      source.engine,
      source.host,
      source.port,
      source.database,
      source.user,
      sourcePassword,
      source.ssl,
      target.engine,
      target.host,
      target.port,
      target.database,
      target.user,
      targetPassword,
      target.ssl,
      mode,
      intervalHours,
      weekday,
      hour,
      minute,
      adminId,
    ]
  );

  return toConfigView(await readBackupConfig());
}

export async function markConfigRun(status: 'success' | 'failed') {
  await execute(
    `UPDATE "backupconfigs" SET "lastRunAt" = now(), "lastStatus" = $1, "updated" = now() WHERE "_id" = $2`,
    [status, CONFIG_ID]
  ).catch(() => {});
}

/* ---------------- 执行记录 ---------------- */

export async function createBackupRecord(input: {
  triggerType: 'manual' | 'schedule';
  sourceHost: string;
  targetHost: string;
  createdBy?: string | null;
}): Promise<string> {
  const id = genId();
  await execute(
    `INSERT INTO "backuprecords" (
       "_id", "removed", "triggerType", "status", "tables", "rows", "durationMs", "message",
       "sourceHost", "targetHost", "startedAt", "createdBy", "created"
     ) VALUES ($1, false, $2, 'running', 0, 0, 0, '', $3, $4, now(), $5, now())`,
    [id, input.triggerType, input.sourceHost, input.targetHost, input.createdBy || null]
  );
  return id;
}

export async function finishBackupRecord(
  id: string,
  patch: { status: 'success' | 'failed'; tables?: number; rows?: number; durationMs?: number; message?: string }
) {
  await execute(
    `UPDATE "backuprecords"
        SET "status" = $1, "tables" = $2, "rows" = $3, "durationMs" = $4, "message" = $5, "finishedAt" = now()
      WHERE "_id" = $6`,
    [patch.status, patch.tables ?? 0, patch.rows ?? 0, patch.durationMs ?? 0, patch.message || '', id]
  ).catch(() => {});
}

export async function listBackupRecords(limit = 20) {
  const safeLimit = num(limit, 20, 1, 100);
  return query<any>(
    `SELECT "_id", "triggerType", "status", "tables", "rows", "durationMs", "message",
            "sourceHost", "targetHost", "startedAt", "finishedAt"
       FROM "backuprecords"
      WHERE "removed" = false
      ORDER BY "startedAt" DESC NULLS LAST
      LIMIT $1`,
    [safeLimit]
  );
}
