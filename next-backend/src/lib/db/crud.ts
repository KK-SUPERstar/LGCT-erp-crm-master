/**
 * 通用 CRUD 数据访问层（原生 pg 手写 SQL）。
 * 相比旧通用 createCRUDController，这里：
 *   - 明确白名单字段，禁止前端改写财务/状态字段（由各实体覆盖 update 逻辑）
 *   - 列表分页/排序/搜索统一实现
 */
import { query, queryOne, execute } from '@/lib/db/pool';
import { genId } from '@/lib/db/num';

export interface CrudOptions {
  /** 表名 */
  table: string;
  /** 允许写入的字段白名单 */
  writable: string[];
  /** 列表时允许排序的字段（默认 created） */
  sortable?: string[];
  /** 搜索字段（ILIKE） */
  searchable?: string[];
}

/** 列表：分页 + 排序 + 搜索 + 过滤 */
export async function list(
  opts: CrudOptions,
  params: Record<string, any>
): Promise<{ result: any[]; pagination: { page: number; count: number; size: number } }> {
  const page = Math.max(1, Number(params.page) || 1);
  const items = Math.max(1, Math.min(1000, Number(params.items) || 10));

  const where: string[] = [`"removed" = false`];
  const values: any[] = [];

  // 通用过滤字段（等值）
  const filterFields = opts.sortable || [];
  for (const f of opts.writable) {
    if (params[f] !== undefined && params[f] !== '' && params[f] !== null) {
      // 只允许对非 JSONB 的标量做等值过滤（简单场景）
      where.push(`"${f}" = $${values.length + 1}`);
      values.push(params[f]);
    }
  }

  // 搜索
  const q = (params.q || params.search || '').toString().trim();
  if (q && opts.searchable && opts.searchable.length) {
    const ors = opts.searchable.map(
      (f) => `"${f}"::text ILIKE $${values.length + 1}`
    );
    where.push(`(${ors.join(' OR ')})`);
    values.push(`%${q}%`);
  }

  // 排序
  const sortBy = opts.sortable?.includes(params.sortBy) ? params.sortBy : 'created';
  const dir = String(params.sortValue ?? params.sortDir ?? -1) === '1' ? 'ASC' : 'DESC';

  const countRow = await queryOne<{ c: string }>(
    `SELECT COUNT(*) AS c FROM "${opts.table}" WHERE ${where.join(' AND ')}`,
    values
  );
  const count = Number(countRow?.c || 0);

  const offset = (page - 1) * items;
  const rows = await query(
    `SELECT * FROM "${opts.table}" WHERE ${where.join(' AND ')}
     ORDER BY "${sortBy}" ${dir} NULLS LAST
     LIMIT ${items} OFFSET ${offset}`,
    values
  );

  return { result: rows, pagination: { page, count, size: items } };
}

/** 读取单条 */
export async function read(table: string, id: string) {
  return queryOne<any>(
    `SELECT * FROM "${table}" WHERE "_id" = $1 AND "removed" = false LIMIT 1`,
    [id]
  );
}

/** 创建（返回新建行） */
export async function create(table: string, data: Record<string, any>) {
  const id = genId();
  const keys = Object.keys(data);
  const cols = ['_id', ...keys];
  const values: any[] = [id, ...keys.map((k) => data[k])];
  const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');
  await execute(
    `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')})
     VALUES (${placeholders})`,
    values
  );
  return read(table, id);
}

/** 更新（只允许白名单字段） */
export async function update(table: string, id: string, data: Record<string, any>, writable: string[]) {
  const sets: string[] = [];
  const values: any[] = [id];
  for (const k of writable) {
    if (data[k] !== undefined) {
      values.push(data[k]);
      sets.push(`"${k}" = $${values.length}`);
    }
  }
  if (!sets.length) return read(table, id);
  await execute(
    `UPDATE "${table}" SET ${sets.join(', ')} WHERE "_id" = $1 AND "removed" = false`,
    values
  );
  return read(table, id);
}

/** 软删除 */
export async function softDelete(table: string, id: string) {
  return execute(
    `UPDATE "${table}" SET "removed" = true WHERE "_id" = $1 AND "removed" = false`,
    [id]
  );
}

/** 列表全部（listAll，供下拉选择） */
export async function listAll(table: string, extraWhere = '') {
  return query(
    `SELECT * FROM "${table}" WHERE "removed" = false ${extraWhere} ORDER BY "created" DESC`
  );
}
