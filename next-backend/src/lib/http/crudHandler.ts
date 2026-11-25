/**
 * 通用实体 CRUD 处理器（原生 pg）。
 * 对应旧版 createCRUDController 的 list/read/create/update/delete/search/filter/summary/listAll。
 */
import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne, execute } from '@/lib/db/pool';
import { genId, round2 } from '@/lib/db/num';
import { ENTITIES, EntityMeta } from '@/lib/entities';
import { hydrateRefs } from '@/lib/db/hydrate';
import { ok, notFound, fail } from '@/lib/http/response';
import { pageParams, json, qs } from '@/lib/http/req';

export interface Ctx {
  req: NextRequest;
  admin: any;
  entity: string;
  action: string;
  id?: string;
  /** 子路径（如 receivable/123/settle 里的 'settle'） */
  subPath?: string;
  meta?: EntityMeta;
}

/* ---------------- 列表 ---------------- */
// 分页/排序/搜索保留字：这些是控制参数，不能当作字段等值过滤
const RESERVED_PARAMS = new Set([
  'page', 'items', 'q', 'search', 'sortBy', 'sortValue', 'sortDir', 'fields', 'filter', 'equal',
]);

export async function handleList(ctx: Ctx) {
  const params = pageParams(qs(ctx.req));
  const { meta } = ctx;
  const where: string[] = [`"removed" = false`];
  const values: any[] = [];

  // 简单等值过滤（标量字段），排除分页保留字和 JSONB 数组字段
  const all = ctx.req.nextUrl.searchParams;
  for (const f of meta.writable) {
    if (RESERVED_PARAMS.has(f)) continue; // 跳过 page/items/q 等控制参数
    const v = all.get(f);
    if (v !== null && v !== '') {
      // 跳过数组/对象字段（items、payments、files 等 JSONB 数组），它们不能等值过滤
      if (['items', 'payments', 'files', 'converted'].includes(f)) continue;
      where.push(`"${f}" = $${values.length + 1}`);
      values.push(v);
    }
  }

  const q = (all.get('q') || all.get('search') || '').trim();
  if (q && meta.searchable.length) {
    const ors = meta.searchable.map((f) => `"${f}"::text ILIKE $${values.length + 1}`);
    where.push(`(${ors.join(' OR ')})`);
    values.push(`%${q}%`);
  }

  const sortBy = meta.sortable.includes(params.sortBy) ? params.sortBy : 'created';
  const dir = params.sortValue === '1' ? 'ASC' : 'DESC';

  const countRow = await queryOne<{ c: string }>(
    `SELECT COUNT(*) AS c FROM "${meta.table}" WHERE ${where.join(' AND ')}`,
    values
  );
  const count = Number(countRow?.c || 0);
  const rows = await query(
    `SELECT * FROM "${meta.table}" WHERE ${where.join(' AND ')}
     ORDER BY "${sortBy}" ${dir} NULLS LAST LIMIT ${params.items} OFFSET ${(params.page - 1) * params.items}`,
    values
  );
  await hydrateRefs(rows, meta.refs);

  return ok(rows, 'ok', { pagination: { page: params.page, count, size: params.items } });
}

/* ---------------- 全部 ---------------- */
export async function handleListAll(ctx: Ctx) {
  const rows = await query(
    `SELECT * FROM "${ctx.meta.table}" WHERE "removed" = false ORDER BY "created" DESC`
  );
  await hydrateRefs(rows, ctx.meta?.refs);
  return ok(rows);
}

/* ---------------- 读取 ---------------- */
export async function handleRead(ctx: Ctx) {
  const row = await queryOne(
    `SELECT * FROM "${ctx.meta.table}" WHERE "_id" = $1 AND "removed" = false LIMIT 1`,
    [ctx.id]
  );
  if (!row) return notFound();
  await hydrateRefs([row], ctx.meta?.refs);
  return ok(row);
}

/* ---------------- 创建 ---------------- */
export async function handleCreate(ctx: Ctx) {
  const body = await json(ctx.req);
  const data: Record<string, any> = { createdBy: ctx.admin._id };
  for (const k of ctx.meta.writable) {
    if (body[k] !== undefined) data[k] = body[k];
  }
  // 金额类字段统一两位小数
  for (const k of ['amount', 'totalAmount', 'totalCost', 'grossProfit', 'costPrice', 'retailPrice', 'unitPrice', 'unitCost', 'oldPrice', 'newPrice', 'subTotal', 'taxTotal', 'total', 'discount', 'credit', 'quantity', 'stock']) {
    if (data[k] !== undefined) data[k] = round2(data[k]);
  }
  if (!data.date && body.date === undefined && ctx.meta.table !== 'products' && ctx.meta.table !== 'clients' && ctx.meta.table !== 'suppliers' && ctx.meta.table !== 'paymentmodes' && ctx.meta.table !== 'taxes') {
    data.date = new Date();
  }

  // 自动编号：由数据库序列生成，避免并发创建时重号
  if (ctx.meta.autoCode) {
    const { column, prefix, width } = ctx.meta.autoCode;
    const seq = await queryOne<{ n: string }>(
      `SELECT nextval(($1 || '_' || $2 || '_seq')::regclass) AS n`,
      [ctx.meta.table, column]
    );
    data[column] = `${prefix}${String(seq?.n ?? '').padStart(width, '0')}`;
  }

  const id = genId();
  const cols = ['_id', 'removed', ...Object.keys(data)];
  const values: any[] = [id, false, ...Object.keys(data).map((k) => data[k])];
  const ph = values.map((_, i) => `$${i + 1}`).join(', ');
  await execute(
    `INSERT INTO "${ctx.meta.table}" (${cols.map((c) => `"${c}"`).join(', ')})
     VALUES (${ph})`,
    values
  );
  const row = await queryOne(`SELECT * FROM "${ctx.meta.table}" WHERE "_id" = $1`, [id]);
  return ok(row, '创建成功');
}

/* ---------------- 更新 ---------------- */
export async function handleUpdate(ctx: Ctx) {
  const body = await json(ctx.req);
  const sets: string[] = [];
  const values: any[] = [ctx.id];
  for (const k of ctx.meta.writable) {
    if (body[k] !== undefined) {
      values.push(body[k]);
      sets.push(`"${k}" = $${values.length}`);
    }
  }
  if (sets.length) {
    values.push(new Date());
    sets.push(`"updated" = $${values.length}`);
    await execute(
      `UPDATE "${ctx.meta.table}" SET ${sets.join(', ')} WHERE "_id" = $1 AND "removed" = false`,
      values
    );
  }
  const row = await queryOne(
    `SELECT * FROM "${ctx.meta.table}" WHERE "_id" = $1 AND "removed" = false`,
    [ctx.id]
  );
  if (!row) return notFound();
  return ok(row, '更新成功');
}

/* ---------------- 删除（软删） ---------------- */
export async function handleDelete(ctx: Ctx) {
  const res = await execute(
    `UPDATE "${ctx.meta.table}" SET "removed" = true, "updated" = now() WHERE "_id" = $1 AND "removed" = false`,
    [ctx.id]
  );
  if (res === 0) return notFound();
  return ok(null, '删除成功');
}

/* ---------------- 搜索 ---------------- */
export async function handleSearch(ctx: Ctx) {
  const all = ctx.req.nextUrl.searchParams;
  const q = (all.get('q') || '').trim();
  const fields = all.get('fields')?.split(',').filter(Boolean) || ctx.meta.searchable;
  let rows: any[] = [];
  if (q && fields.length) {
    const ors = fields.map((f) => `"${f}"::text ILIKE $1`);
    rows = await query(
      `SELECT * FROM "${ctx.meta.table}" WHERE "removed" = false AND (${ors.join(' OR ')}) ORDER BY "created" DESC LIMIT 100`,
      [`%${q}%`]
    );
  }
  return ok(rows);
}

/* ---------------- 过滤 ---------------- */
export async function handleFilter(ctx: Ctx) {
  return handleList(ctx);
}

/* ---------------- 汇总 ---------------- */
export async function handleSummary(ctx: Ctx) {
  const row = await queryOne<{ c: string }>(
    `SELECT COUNT(*) AS c FROM "${ctx.meta.table}" WHERE "removed" = false`
  );
  return ok({ count: Number(row?.c || 0) });
}
