/**
 * 数据库列宽前置校验（安全测试 D-01/D-01b）。
 *
 * 超长字符串过去直接打到 PostgreSQL，得到 22001/22021 → 500。
 * 现在在入口先按 information_schema 的 varchar 列宽拒绝，返回 400。
 *
 * 列宽来自 information_schema.columns（当前 schema 的 varchar/char 列），
 * 进程内缓存一次；加载失败时不拦截，交由 PG 错误映射层兜底（pool.mapDbError）。
 */
import { query } from '@/lib/db/pool';

type LimitMap = Record<string, Record<string, number>>;

let cache: LimitMap | null = null;
let loading: Promise<LimitMap> | null = null;

async function loadLimits(): Promise<LimitMap> {
  if (cache) return cache;
  if (!loading) {
    loading = (async () => {
      const rows = await query<{ table_name: string; column_name: string; max_len: number }>(
        `SELECT "table_name", "column_name", "character_maximum_length" AS "max_len"
           FROM "information_schema"."columns"
          WHERE "table_schema" = current_schema()
            AND "data_type" IN ('character varying', 'character')`
      );
      const map: LimitMap = {};
      for (const r of rows) {
        const t = String(r.table_name);
        const c = String(r.column_name);
        const n = Number(r.max_len) || 0;
        if (n > 0) (map[t] = map[t] || {})[c] = n;
      }
      cache = map;
      return map;
    })();
    // 加载失败则允许下次重试，而不是缓存一个空结果
    loading.catch(() => {
      if (loading && cache === null) loading = null;
    });
  }
  return loading;
}

/** 返回第一个超出数据库列宽上限的字符串字段名；全部合法返回 null。 */
export async function findOverlongField(
  meta: { table: string },
  data: Record<string, unknown>
): Promise<string | null> {
  if (!data) return null;
  let limits: LimitMap;
  try {
    limits = await loadLimits();
  } catch {
    return null;
  }
  const cols = limits[meta.table] || {};
  for (const [k, v] of Object.entries(data)) {
    if (typeof v === 'string' && cols[k] && v.length > cols[k]) return k;
  }
  return null;
}
