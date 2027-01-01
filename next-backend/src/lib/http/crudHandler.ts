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
import { resolveTenant } from '@/lib/db/tenant';
import { findUnsafeField } from '@/lib/http/inputGuard';
import { findOverlongField } from '@/lib/http/column-limits';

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
  // 多租户隔离：所有查询默认带 tenant_id 条件（值来自 JWT，用户无法伪造）
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const where: string[] = [`"removed" = false`, `"tenant_id" = $1`];
  const values: any[] = [tenant];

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
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const rows = await query(
    `SELECT * FROM "${ctx.meta.table}" WHERE "removed" = false AND "tenant_id" = $1 ORDER BY "created" DESC`,
    [tenant]
  );
  await hydrateRefs(rows, ctx.meta?.refs);
  return ok(rows);
}

/* ---------------- 读取 ---------------- */
export async function handleRead(ctx: Ctx) {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const row = await queryOne(
    `SELECT * FROM "${ctx.meta.table}" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
    [ctx.id, tenant]
  );
  if (!row) return notFound();
  await hydrateRefs([row], ctx.meta?.refs);
  return ok(row);
}

/* ---------------- 创建 ---------------- */
/**
 * 通用 update 禁止直接改写的业务实体：
 * 这些实体存在需要业务守卫的字段（金额、状态、归属、单据号、库存数量等），
 * 只能走各自的专用接口（如 sale/priceAudit、purchase/audit、invoice/update），
 * 不能经由通用 handleUpdate 绕过审批、金额校验或库存联动。
 */
const GENERIC_UPDATE_DENIED = new Set([
  'sale', 'purchase', 'salesreturn', 'purchasereturn', 'payment', 'paymentout',
  'inventory', 'quote', 'supplierprice', 'pricechange',
]);

/**
 * 通用 create 禁止的实体：这些表必须经专用事务接口写入，
 * 以便在写入前对商品/供应商加 FOR SHARE 锁定（引用锁定协议 L-1，与删除侧 FOR UPDATE 互斥）并做引用校验。
 */
const GENERIC_CREATE_DENIED = new Set(['pricechange']);

export async function handleCreate(ctx: Ctx) {
  if (GENERIC_CREATE_DENIED.has(ctx.entity)) {
    return fail('该实体不支持通用创建，请使用专用业务接口（如 pricing/adjust）', 403);
  }
  const body = await json(ctx.req);
  const badField = findUnsafeField(body, ctx.meta.writable);
  if (badField) {
    return fail(`字段 ${badField} 包含不允许的内容（HTML 标签、路径穿越或公式前缀）`, 400);
  }
  // 实体必填字段校验（仓库名称等）
  if (ctx.entity === 'warehouse' && !String(body.name || '').trim()) {
    return fail('请输入仓库名称', 400);
  }
  // 租户由服务端写入，忽略前端传入的 tenant_id，避免越权写入他人租户
  const data: Record<string, any> = {
    createdBy: ctx.admin._id,
    tenant_id: resolveTenant(ctx.admin?.tenantId, ctx.req),
  };
  for (const k of ctx.meta.writable) {
    if (body[k] !== undefined) data[k] = body[k];
  }
  // 金额类字段统一两位小数
  for (const k of ['amount', 'totalAmount', 'totalCost', 'grossProfit', 'costPrice', 'retailPrice', 'unitPrice', 'unitCost', 'oldPrice', 'newPrice', 'subTotal', 'taxTotal', 'total', 'discount', 'credit', 'quantity', 'stock']) {
    if (data[k] !== undefined) data[k] = round2(data[k]);
  }
  if (!data.date && body.date === undefined && ctx.meta.table !== 'products' && ctx.meta.table !== 'clients' && ctx.meta.table !== 'suppliers' && ctx.meta.table !== 'warehouses' && ctx.meta.table !== 'paymentmodes' && ctx.meta.table !== 'taxes') {
    data.date = new Date();
  }

  // 必填校验：缺失必填字段直接 400，不再落库后因空值产生无意义的半成品记录
  for (const k of ctx.meta.required || []) {
    const v = data[k];
    if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
      return fail(`字段 ${k} 为必填项`, 400);
    }
  }
  // 列宽前置校验：超长字符串返回 400 而不是 PostgreSQL 22001 → 500
  const overlong = await findOverlongField(ctx.meta, data);
  if (overlong) return fail(`字段 ${overlong} 超过数据库列宽上限，请缩短后重试`, 400);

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
  if (GENERIC_UPDATE_DENIED.has(ctx.entity)) {
    return fail('该业务单据不支持通用更新，请使用对应业务接口', 403);
  }
  const body = await json(ctx.req);
  const badField = findUnsafeField(body, ctx.meta.writable);
  if (badField) {
    return fail(`字段 ${badField} 包含不允许的内容（HTML 标签、路径穿越或公式前缀）`, 400);
  }
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const sets: string[] = [];
  const values: any[] = [ctx.id];
  for (const k of ctx.meta.writable) {
    if (body[k] !== undefined) {
      values.push(body[k]);
      sets.push(`"${k}" = $${values.length}`);
    }
  }
  if (sets.length) {
    // 列宽前置校验：超长字符串返回 400 而不是 PostgreSQL 22001 → 500
    const provided: Record<string, any> = {};
    for (const k of ctx.meta.writable) {
      if (body[k] !== undefined) provided[k] = body[k];
    }
    const overlong = await findOverlongField(ctx.meta, provided);
    if (overlong) return fail(`字段 ${overlong} 超过数据库列宽上限，请缩短后重试`, 400);
    values.push(new Date());
    sets.push(`"updated" = $${values.length}`);
    values.push(tenant);
    await execute(
      `UPDATE "${ctx.meta.table}" SET ${sets.join(', ')} WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $${values.length}`,
      values
    );
  }
  const row = await queryOne(
    `SELECT * FROM "${ctx.meta.table}" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2`,
    [ctx.id, tenant]
  );
  if (!row) return notFound();
  return ok(row, '更新成功');
}

/* ---------------- 删除（软删） ---------------- */
export async function handleDelete(ctx: Ctx) {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const res = await execute(
    `UPDATE "${ctx.meta.table}" SET "removed" = true, "updated" = now() WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2`,
    [ctx.id, tenant]
  );
  if (res === 0) return notFound();
  return ok(null, '删除成功');
}

/* ---------------- 搜索 ---------------- */
export async function handleSearch(ctx: Ctx) {
  const all = ctx.req.nextUrl.searchParams;
  const q = (all.get('q') || '').trim();
  // fields 来自请求参数，必须与实体声明的 searchable 求交集后再拼入 SQL。
  // 历史实现直接使用请求值，双引号可被闭合，构成注入面（handleList 的过滤字段
  // 是遍历 meta.writable 白名单，写法正确，唯独这里漏了）。
  const allowed = ctx.meta?.searchable ?? [];
  const requested = (all.get('fields') || '')
    .split(',')
    .map((f) => f.trim())
    .filter(Boolean);
  const fields = requested.length ? requested.filter((f) => allowed.includes(f)) : allowed;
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
