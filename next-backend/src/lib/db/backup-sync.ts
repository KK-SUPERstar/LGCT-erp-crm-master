/**
 * 备份同步：把生产库（DATABASE）全量覆盖到备份库（BACKUP_DATABASE）。
 *
 * 流程：
 *   1. 从生产库读取全部业务表数据（此阶段不触碰备份库）
 *   2. 在备份库的单个事务内 TRUNCATE 全部表 + 批量写入
 *   3. 重置自增序列，提交后逐表校验行数
 *
 * 任何一步失败都会回滚，备份库保持上一次的完整快照，不会留下半套数据。
 */
import { Client } from 'pg';

export type BackupSyncResult = {
  tables: number;
  rows: number;
  mismatches: number;
  durationMs: number;
  finishedAt: string;
};

type TableData = {
  name: string;
  columns: string[];
  jsonColumns: Set<string>;
  rows: any[][];
};

let running = false;

function makeClient(url: string) {
  const ssl = /[?&]sslmode=(require|prefer|verify-ca|verify-full)/i.test(url)
    ? { rejectUnauthorized: false }
    : undefined;
  return new Client({
    connectionString: url,
    ...(ssl ? { ssl } : {}),
    connectionTimeoutMillis: 15000,
  });
}

const quote = (name: string) => '"' + name.replace(/"/g, '""') + '"';

const CHUNK = 200;

/** 备份自身的元数据表不参与同步，避免把目标库的执行记录冲掉 */
const EXCLUDED_TABLES = new Set(['backupconfigs', 'backuprecords']);

function endpointKey(url: string): string | null {
  try {
    const u = new URL(url);
    return `${u.hostname.toLowerCase()}:${u.port || 5432}/${(u.pathname || '/').replace(/^\//, '').toLowerCase()}`;
  } catch {
    return null;
  }
}

export function isBackupSyncRunning() {
  return running;
}

export async function runBackupSync(opts: { sourceUrl?: string; targetUrl?: string } = {}): Promise<BackupSyncResult> {
  const sourceUrl = opts.sourceUrl || process.env.DATABASE;
  const targetUrl = opts.targetUrl || process.env.BACKUP_DB_URL;

  if (!sourceUrl) throw Object.assign(new Error('未配置生产库连接串 DATABASE'), { status: 503 });
  if (!targetUrl) throw Object.assign(new Error('未配置备份库连接串 BACKUP_DB_URL'), { status: 503 });
  const srcKey = endpointKey(sourceUrl);
  const dstKey = endpointKey(targetUrl);
  if (srcKey && dstKey && srcKey === dstKey) {
    throw Object.assign(new Error('源数据库与备份数据库指向同一实例，已阻止执行以防覆盖生产数据'), { status: 400 });
  }
  if (running) throw Object.assign(new Error('备份同步正在执行中，请稍后再试'), { status: 409 });

  running = true;
  const started = Date.now();
  const src = makeClient(sourceUrl);
  const dst = makeClient(targetUrl);

  try {
    await src.connect();
    await dst.connect();

    const tableRows = await src.query(
      `select tablename from pg_tables
        where schemaname = 'public' and tablename not like '\\_prisma%'
        order by tablename`
    );
    const tables: string[] = tableRows.rows
      .map((r: any) => r.tablename as string)
      .filter((t) => !EXCLUDED_TABLES.has(t));
    if (tables.length === 0) throw new Error('生产库未读取到任何表');

    // 1. 读取生产库全部数据
    const snapshot: TableData[] = [];
    for (const table of tables) {
      const meta = await src.query(
        `select column_name, data_type from information_schema.columns
          where table_schema = 'public' and table_name = $1
          order by ordinal_position`,
        [table]
      );
      const jsonColumns = new Set<string>(
        meta.rows.filter((c: any) => c.data_type === 'json' || c.data_type === 'jsonb').map((c: any) => c.column_name)
      );
      const res = await src.query(`select * from ${quote(table)}`);
      snapshot.push({
        name: table,
        columns: res.fields.map((f) => f.name),
        jsonColumns,
        rows: res.rows.map((row: any) => res.fields.map((f) => row[f.name])),
      });
    }

    // 2. 覆盖备份库（单事务）
    await dst.query('BEGIN');
    try {
      await dst.query('TRUNCATE TABLE ' + tables.map(quote).join(', '));

      let rowCount = 0;
      for (const table of snapshot) {
        const { columns, jsonColumns, rows } = table;
        if (columns.length === 0 || rows.length === 0) continue;
        const colList = columns.map(quote).join(', ');

        for (let offset = 0; offset < rows.length; offset += CHUNK) {
          const chunk = rows.slice(offset, offset + CHUNK);
          const params: any[] = [];
          const placeholders = chunk
            .map((row) => {
              const cells = row.map((value, idx) => {
                params.push(value === null || value === undefined ? null : jsonColumns.has(columns[idx]) ? JSON.stringify(value) : value);
                return '$' + params.length;
              });
              return '(' + cells.join(', ') + ')';
            })
            .join(', ');
          await dst.query(
            `insert into ${quote(table.name)} (${colList}) values ${placeholders}`,
            params
          );
          rowCount += chunk.length;
        }
      }

      // 3. 重置自增序列
      const seqs = await dst.query(
        `select c.relname as t, a.attname as col,
                pg_get_serial_sequence(quote_ident(c.relname), a.attname) as seq
           from pg_class c
           join pg_attribute a on a.attrelid = c.oid
          where c.relkind = 'r'
            and c.relnamespace = 'public'::regnamespace
            and a.attnum > 0
            and pg_get_serial_sequence(quote_ident(c.relname), a.attname) is not null`
      );
      for (const row of seqs.rows as any[]) {
        const max = await dst.query(
          `select coalesce(max(${quote(row.col)}), 0)::bigint as m from ${quote(row.t)}`
        );
        await dst.query('select setval($1::regclass, greatest($2::bigint, 1))', [row.seq, max.rows[0].m]);
      }

      await dst.query('COMMIT');

      // 4. 逐表校验行数
      let mismatches = 0;
      for (const table of snapshot) {
        const a = await src.query(`select count(*)::int as c from ${quote(table.name)}`);
        const b = await dst.query(`select count(*)::int as c from ${quote(table.name)}`);
        if (a.rows[0].c !== b.rows[0].c) {
          mismatches++;
          console.error(`[backup] 行数不一致 ${table.name}: 源=${a.rows[0].c} 备份=${b.rows[0].c}`);
        }
      }
      if (mismatches > 0) throw new Error(`备份校验未通过：${mismatches} 张表行数不一致`);

      return {
        tables: tables.length,
        rows: rowCount,
        mismatches,
        durationMs: Date.now() - started,
        finishedAt: new Date().toISOString(),
      };
    } catch (err) {
      await dst.query('ROLLBACK').catch(() => {});
      throw err;
    }
  } finally {
    await src.end().catch(() => {});
    await dst.end().catch(() => {});
    running = false;
  }
}
