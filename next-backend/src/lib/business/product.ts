/**
 * 商品业务逻辑：新品审核、提交价格审核、库存告警、批量导入。
 *
 * 多租户：商品与供应商引用查询均限定在当前租户。
 */
import { NextResponse } from 'next/server';
import { query, queryOne, execute, withTransaction } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { genId, round2, round4 } from '@/lib/db/num';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { findUnsafeField } from '@/lib/http/inputGuard';
import { availableQty } from './inventory';
import { create as createPurchase } from './purchase';
import type { Ctx } from '@/lib/http/crudHandler';

/** 商品基础字段（不含价格，价格走审核） */
const BASE_FIELDS = ['name', 'barcode', 'category', 'unit', 'supplier', 'minStock', 'description', 'image'] as const;

/** 文本字段输入安全基线：拒绝 HTML 标签与路径穿越字符 */
const TEXT_GUARD_FIELDS = ['name', 'barcode', 'category', 'unit', 'description'];

/** 商品删除守卫的单据引用面（items JSONB 内引用 product 的表） */
const ITEM_REF_TABLES: { table: string; label: string }[] = [
  { table: 'purchases', label: '采购单' },
  { table: 'sales', label: '销售单' },
  { table: 'quotes', label: '报价单' },
  { table: 'purchasereturns', label: '采购退货单' },
  { table: 'salesreturns', label: '销售退货单' },
  { table: 'invoices', label: '发票' },
];

/** 商品删除守卫的列引用面（product 列直接引用的表） */
const COLUMN_REF_TABLES: { table: string; label: string }[] = [
  { table: 'inventories', label: '库存流水' },
  { table: 'supplierprices', label: '供应商报价' },
  { table: 'pricechanges', label: '调价记录' },
];

const ITEM_PRODUCT_ID_SQL = `CASE WHEN jsonb_typeof(it->'product') = 'object'
  THEN TRIM(it->'product'->>'_id') ELSE TRIM(it->>'product') END`;

/**
 * 商品删除守卫（引用锁定协议删除侧，L-1）：先 FOR UPDATE 锁商品行，
 * 再在同一事务内检查库存与单据/流水引用后软删。与采购创建等写入的 FOR SHARE 商品锁互斥，
 * 防止「检查时无引用、删除后并发单据挂到已删商品」。
 */
export async function remove(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  return withTransaction(async (tx) => {
    const rowRes = await tx.query(
      `SELECT "_id", "stock", "name" FROM "products"
        WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
      [id, tenant]
    );
    const row = rowRes.rows[0];
    if (!row) return fail('未找到该商品', 404);
    if (Math.abs(Number(row.stock || 0)) > 0.0001) {
      return fail(`商品「${row.name || id}」当前库存为 ${row.stock}，不能删除；请先盘点或调出清零`, 400);
    }

    const hits: string[] = [];
    for (const r of ITEM_REF_TABLES) {
      const q = await tx.query(
        `SELECT EXISTS (
           SELECT 1 FROM "${r.table}" t
            WHERE t."removed" = false AND t."tenant_id" = $2
              AND EXISTS (
                SELECT 1 FROM jsonb_array_elements(COALESCE(t."items", '[]'::jsonb)) it
                 WHERE ${ITEM_PRODUCT_ID_SQL} = TRIM($1)
              )
         ) AS "hit"`,
        [id, tenant]
      );
      if (q.rows[0]?.hit) hits.push(r.label);
    }
    for (const r of COLUMN_REF_TABLES) {
      const q = await tx.query(
        `SELECT EXISTS (
           SELECT 1 FROM "${r.table}"
            WHERE "product" = $1 AND "removed" = false AND "tenant_id" = $2
         ) AS "hit"`,
        [id, tenant]
      );
      if (q.rows[0]?.hit) hits.push(r.label);
    }
    if (hits.length) {
      return fail(`该商品已被${hits.join('、')}引用，不能删除；如确需停用，请先处理关联单据/流水`, 400);
    }

    await tx.query(
      `UPDATE "products" SET "removed" = true, "updated" = now()
        WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2`,
      [id, tenant]
    );
    return ok(null, '商品已删除');
  });
}

export async function create(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const badField = findUnsafeField(body, TEXT_GUARD_FIELDS);
  if (badField) return fail(`字段 ${badField} 包含不允许的内容（HTML 标签、路径穿越或公式前缀）`, 400);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const name = String(body.name || '').trim();
  if (!name) return fail('请输入商品名称', 400);
  const barcode = String(body.barcode || '').trim();
  if (barcode) {
    const dup = await queryOne(
      `SELECT "_id" FROM "products" WHERE "barcode" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
      [barcode, tenant]
    );
    if (dup) return fail(`条码 ${barcode} 已被其他商品占用`, 400);
  }
  // 价格基线校验（安全测试 E-08/P2-08）：负价格不允许建档，零售价不得低于成本价
  const costPrice = round2(body.costPrice) || 0;
  const retailPrice = round2(body.retailPrice) || 0;
  if (costPrice < 0 || retailPrice < 0) return fail('成本价与零售价不能为负数', 400);
  if (retailPrice < costPrice) return fail('零售价不能低于成本价', 400);

  const id = genId();
  const image = String(body.image || '').trim() || null;
  // 引用锁定协议（L-1）：建档引用供应商前加 FOR SHARE，与 supplier.remove 的 FOR UPDATE 互斥
  return withTransaction(async (tx) => {
    if (body.supplier) {
      const supplier = await tx.query(
        `SELECT "_id" FROM "suppliers" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR SHARE`,
        [body.supplier, tenant]
      );
      if (!supplier.rows.length) return fail('供应商不存在或不属于当前租户', 400);
    }
    await tx.query(
    `INSERT INTO "products"
       ("_id","removed","tenant_id","name","barcode","category","unit","supplier","minStock","maxStock","moq","packSize","leadTimeDays","safetyStock","description","image",
        "costPrice","retailPrice","stock","createdBy","updated","created")
     VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,0,$18,now(),now())`,
    [
      id,
      tenant,
      name,
      barcode || null,
      body.category || null,
      body.unit || '件',
      body.supplier || null,
      round2(body.minStock) || 0,
      round2(body.maxStock) || 0,
      round2(body.moq) || 0,
      round2(body.packSize) || 0,
      Math.max(0, Math.floor(Number(body.leadTimeDays) || 0)),
      round2(body.safetyStock) || 0,
      body.description || null,
      image,
      costPrice,
      retailPrice,
      ctx.admin._id,
    ]
    );
    const row = await tx.query(
      `SELECT * FROM "products" WHERE "_id" = $1 AND "tenant_id" = $2`,
      [id, tenant]
    );
    return ok(row.rows[0], '商品创建成功');
  });
}

/**
 * 更新商品：基础字段直接生效；价格变更只写入待审价并把 auditStatus 置为 pending，
 * 必须经审核台通过后才落到成本价/零售价，避免绕过价格审核。
 */
export async function update(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const badField = findUnsafeField(body, TEXT_GUARD_FIELDS);
  if (badField) return fail(`字段 ${badField} 包含不允许的内容（HTML 标签、路径穿越或公式前缀）`, 400);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const current = await queryOne<any>(
    `SELECT * FROM "products" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
    [id, tenant]
  );
  if (!current) return fail('未找到该商品', 404);

  if (body.name !== undefined && !String(body.name || '').trim()) return fail('商品名称不能为空', 400);
  const barcode = body.barcode !== undefined ? String(body.barcode || '').trim() : undefined;
  if (barcode) {
    const dup = await queryOne(
      `SELECT "_id" FROM "products" WHERE "barcode" = $1 AND "removed" = false AND "_id" <> $2 AND "tenant_id" = $3 LIMIT 1`,
      [barcode, id, tenant]
    );
    if (dup) return fail(`条码 ${barcode} 已被其他商品占用`, 400);
  }

  const sets: string[] = [];
  const values: any[] = [];
  for (const f of BASE_FIELDS) {
    if (body[f] === undefined) continue;
    const value =
      f === 'minStock'
        ? round2(body[f])
        : f === 'image'
          ? String(body[f] || '').trim() || null
          : body[f] === ''
            ? null
            : body[f];
    values.push(value);
    sets.push(`"${f}" = $${values.length + 1}`);
  }
  // 补货策略数值字段（CAP-GAP-013/015）：maxStock/moq/packSize/leadTimeDays/safetyStock
  for (const f of ['maxStock', 'moq', 'packSize', 'safetyStock'] as const) {
    if (body[f] === undefined) continue;
    values.push(round2(body[f]) || 0);
    sets.push(`"${f}" = $${values.length + 1}`);
  }
  if (body.leadTimeDays !== undefined) {
    values.push(Math.max(0, Math.floor(Number(body.leadTimeDays) || 0)));
    sets.push(`"leadTimeDays" = $${values.length + 1}`);
  }
  values.unshift(id);
  if (sets.length) {
    values.push(tenant);
    await execute(
      `UPDATE "products" SET ${sets.join(', ')}, "updated" = now()
       WHERE "_id" = $1 AND "tenant_id" = $${values.length}`,
      values
    );
  }

  const nextCost = body.costPrice !== undefined ? round2(body.costPrice) : Number(current.costPrice || 0);
  const nextRetail = body.retailPrice !== undefined ? round2(body.retailPrice) : Number(current.retailPrice || 0);
  const priceChanged =
    Math.abs(nextCost - Number(current.costPrice || 0)) > 0.005 ||
    Math.abs(nextRetail - Number(current.retailPrice || 0)) > 0.005;

  // 价格基线校验（P2-08）：只在价格确实被本次请求改动时校验，避免阻止无关更新
  if (priceChanged) {
    if (nextCost < 0 || nextRetail < 0) return fail('成本价与零售价不能为负数', 400);
    if (nextRetail < nextCost) return fail('零售价不能低于成本价', 400);
    await execute(
      `UPDATE "products" SET "pendingCostPrice" = $2, "pendingRetailPrice" = $3,
         "auditStatus" = 'pending', "updated" = now()
       WHERE "_id" = $1 AND "tenant_id" = $4`,
      [id, nextCost, nextRetail, tenant]
    );
  }

  const row = await queryOne(
    `SELECT * FROM "products" WHERE "_id" = $1 AND "tenant_id" = $2`,
    [id, tenant]
  );
  return ok(row, priceChanged ? '商品已保存，价格变更已提交审核' : '商品已保存');
}

export async function review(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const status = body.status === 'rejected' ? 'rejected' : 'approved';
  const touched = await execute(
    `UPDATE "products" SET "auditStatus" = $2, "reviewedBy" = $3, "reviewedAt" = now(), "reviewNote" = $4, "updated" = now()
     WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $5`,
    [id, status, ctx.admin._id, body.note || null, tenant]
  );
  // TEN-01 语义：跨租户/不存在的商品一律按不存在处理（404），不再返回 200+result:null
  if ((touched ?? 0) === 0) return fail('未找到该商品', 404);
  // 审核通过时把待审价格落到正式价格；无论通过或驳回都清空待审价
  if (status === 'approved') {
    await execute(
      `UPDATE "products" SET
         "costPrice" = CASE WHEN COALESCE("pendingCostPrice",0) > 0 THEN "pendingCostPrice" ELSE "costPrice" END,
         "retailPrice" = CASE WHEN COALESCE("pendingRetailPrice",0) > 0 THEN "pendingRetailPrice" ELSE "retailPrice" END,
         "pendingCostPrice" = 0, "pendingRetailPrice" = 0,
         "updated" = now()
       WHERE "_id" = $1 AND "tenant_id" = $2`,
      [id, tenant]
    );
  } else {
    await execute(
      `UPDATE "products" SET "pendingCostPrice" = 0, "pendingRetailPrice" = 0, "updated" = now()
       WHERE "_id" = $1 AND "tenant_id" = $2`,
      [id, tenant]
    );
  }
  const row = await queryOne(
    `SELECT * FROM "products" WHERE "_id" = $1 AND "tenant_id" = $2`,
    [id, tenant]
  );
  return ok(row, status === 'approved' ? '商品审核通过' : '商品已驳回');
}

export async function submitPrice(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const touched = await execute(
    `UPDATE "products" SET
       "pendingCostPrice" = $2, "pendingRetailPrice" = $3, "auditStatus" = 'pending', "updated" = now()
     WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $4`,
    [id, round2(body.costPrice), round2(body.retailPrice), tenant]
  );
  // TEN-01 语义：跨租户/不存在的商品一律按不存在处理（404）
  if ((touched ?? 0) === 0) return fail('未找到该商品', 404);
  const row = await queryOne(
    `SELECT * FROM "products" WHERE "_id" = $1 AND "tenant_id" = $2`,
    [id, tenant]
  );
  return ok(row, '价格已提交审核');
}

export async function stockAlert(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const rows = await query(
    `SELECT * FROM "products" WHERE "removed" = false AND "tenant_id" = $1
       AND COALESCE("minStock",0) > 0
       AND COALESCE("stock",0) <= COALESCE("minStock",0)
     ORDER BY (COALESCE("minStock",0) - COALESCE("stock",0)) DESC`,
    [tenant]
  );
  return ok(rows);
}

export async function bulkCreate(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const items: any[] = body.items || [];
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const created: string[] = [];
  let autoCreated = 0;
  const failures: { row: number; barcode: string; reason: string }[] = [];
  const supplierCache = new Map<string, string | null>();

  /** 供应商编号 → 供应商 ID（空编号返回 ''，未找到返回 null） */
  const resolveSupplier = async (code: string): Promise<string | null> => {
    const key = code.trim().toUpperCase();
    if (!key) return '';
    if (supplierCache.has(key)) return supplierCache.get(key)!;
    const row = await queryOne<{ _id: string }>(
      `SELECT "_id" FROM "suppliers" WHERE upper("code") = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
      [key, tenant]
    );
    const id = row?._id || null;
    supplierCache.set(key, id);
    return id;
  };

  for (let i = 0; i < items.length; i++) {
    const it = items[i] || {};
    const barcode = (it.barcode || '').trim();
    if (!barcode) { failures.push({ row: i + 1, barcode: '', reason: '条码为空' }); continue; }

    const supplierCode = String(it.supplierCode || '').trim();
    let supplier: string | null = '';
    if (supplierCode) {
      supplier = await resolveSupplier(supplierCode);
      if (supplier === null) {
        failures.push({ row: i + 1, barcode, reason: `供应商编号不存在：${supplierCode}` });
        continue;
      }
    }

    let product = await queryOne(
      `SELECT * FROM "products" WHERE "barcode" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
      [barcode, tenant]
    );
    if (!product) {
      const pid = genId();
      try {
        await execute(
          `INSERT INTO "products"
           ("_id","removed","tenant_id","name","barcode","supplier","stock","costPrice","retailPrice","createdBy","updated","created")
           VALUES ($1,false,$2,$3,$4,$5,0,$6,$7,$8,now(),now())`,
          [pid, tenant, (it.name || '').trim() || barcode, barcode, supplier || null, round2(it.costPrice), round2(it.retailPrice), ctx.admin._id]
        );
        product = { _id: pid };
        autoCreated++;
      } catch (e: any) {
        failures.push({ row: i + 1, barcode, reason: '自动创建产品失败: ' + e.message });
        continue;
      }
    }
    created.push(product._id);
  }

  return ok({ successCount: created.length, failCount: failures.length, autoCreatedProducts: autoCreated, failures }, `批量导入完成，成功 ${created.length} 条，失败 ${failures.length} 条`);
}

/** 建议补货量计算（CAP-GAP-013 inventory.min_max_replenish）：
 *  目标库存 = maxStock（>0 时）或 minStock；缺口 = 目标 − 可用；
 *  按包装倍数 packSize 向上取整；不足最小起订量 moq 时取 moq。 */
export function suggestedReplenish(available: number, minStock: number, maxStock: number, moq: number, packSize: number): number {
  const target = Number(maxStock) > 0 ? Number(maxStock) : Number(minStock) || 0;
  let gap = round4(target - available);
  if (gap <= 0) return 0;
  const pack = Number(packSize) || 0;
  if (pack > 0) gap = Math.ceil(gap / pack - 1e-9) * pack;
  const moqv = Number(moq) || 0;
  if (moqv > 0 && gap < moqv) gap = moqv;
  return round4(gap);
}

/** 补货建议列表（CAP-GAP-013）：低库存（可用 ≤ minStock）商品 + 建议补货量。 */
export async function replenish(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const warehouse = String(ctx.req.nextUrl.searchParams.get('warehouse') || 'default').trim() || 'default';
  const rows = await query(
    `SELECT * FROM "products" WHERE "removed" = false AND "tenant_id" = $1
       AND COALESCE("minStock",0) > 0
       AND COALESCE("stock",0) <= COALESCE("minStock",0)
     ORDER BY (COALESCE("minStock",0) - COALESCE("stock",0)) DESC`,
    [tenant]
  );
  const txLike = { query: async (text: string, params?: any[]) => { const rows = await query(text, params); return { rows, rowCount: rows.length }; } } as any;
  const out = [];
  for (const p of rows) {
    const available = await availableQty(txLike, tenant, p._id, warehouse);
    if (available > Number(p.minStock || 0) + 0.0001) continue; // 按仓可用量复核：默认仓 stock 已含，非默认仓可能已补
    out.push({
      product: p._id, name: p.name, barcode: p.barcode || '', supplier: p.supplier || null,
      stock: round4(available), minStock: Number(p.minStock) || 0, maxStock: Number(p.maxStock) || 0,
      moq: Number(p.moq) || 0, packSize: Number(p.packSize) || 0,
      suggestedQty: suggestedReplenish(available, Number(p.minStock) || 0, Number(p.maxStock) || 0, Number(p.moq) || 0, Number(p.packSize) || 0),
    });
  }
  return ok(out, '补货建议获取成功');
}

/** 按需补货建议（CAP-GAP-014 inventory.on_demand_replenish）：
 *  净需求 = 未满足销售需求（未出库确认销售单明细聚合）+ 活跃预留 − 可用库存；
 *  净需求 > 0 时按包装倍数/MOQ 生成补货建议。 */
export async function replenishNet(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const warehouse = String(ctx.req.nextUrl.searchParams.get('warehouse') || 'default').trim() || 'default';
  const candidates = await query(
    `SELECT DISTINCT p.* FROM "products" p
     WHERE p."removed" = false AND p."tenant_id" = $1
       AND (
         EXISTS (SELECT 1 FROM "sales" s, jsonb_array_elements(s."items") AS it
                 WHERE s."removed" = false AND s."tenant_id" = $1 AND s."status" = 'confirmed'
                   AND COALESCE(s."deliveryStatus",'pending') <> 'confirmed'
                   AND it ->> 'product' = p."_id")
         OR EXISTS (SELECT 1 FROM "reservations" r
                    WHERE r."removed" = false AND r."tenant_id" = $1 AND r."product" = p."_id")
       )`,
    [tenant]
  );
  const txLike = { query: async (text: string, params?: any[]) => { const rows = await query(text, params); return { rows, rowCount: rows.length }; } } as any;
  const out = [];
  for (const p of candidates) {
    const demandRow = await txLike.query(
      `SELECT COALESCE(SUM((it ->> 'quantity')::numeric(18,4)),0) AS demand
       FROM "sales" s, jsonb_array_elements(s."items") AS it
       WHERE s."removed" = false AND s."tenant_id" = $1 AND s."status" = 'confirmed'
         AND COALESCE(s."deliveryStatus",'pending') <> 'confirmed'
         AND it ->> 'product' = $2`,
      [tenant, p._id]
    );
    const salesDemand = round4(Number(demandRow.rows[0]?.demand) || 0);
    const resRow = await txLike.query(
      `SELECT COALESCE(SUM("quantity"),0)::numeric(18,4) AS reserved FROM "reservations"
       WHERE "removed" = false AND "tenant_id" = $1 AND "product" = $2 AND "warehouse" = $3`,
      [tenant, p._id, warehouse]
    );
    const reserved = round4(Number(resRow.rows[0]?.reserved) || 0);
    const available = await availableQty(txLike, tenant, p._id, warehouse);
    const netDemand = round4(salesDemand + reserved - available);
    if (netDemand <= 0) continue;
    // 按需建议量 = 净需求按包装倍数取整、≥ MOQ
    let suggested = netDemand;
    const pack = Number(p.packSize) || 0;
    if (pack > 0) suggested = Math.ceil(suggested / pack - 1e-9) * pack;
    const moqv = Number(p.moq) || 0;
    if (moqv > 0 && suggested < moqv) suggested = moqv;
    out.push({
      product: p._id, name: p.name, barcode: p.barcode || '', supplier: p.supplier || null,
      stock: round4(available), salesDemand, reserved, netDemand, suggestedQty: suggested,
      minStock: Number(p.minStock) || 0, maxStock: Number(p.maxStock) || 0,
      moq: Number(p.moq) || 0, packSize: Number(p.packSize) || 0,
    });
  }
  return ok(out, '按需补货建议获取成功');
}

/** 重订货点计算（CAP-GAP-015 inventory.reorder_point）：
 *  ROP = 近 14 日日均销量（销售出库流水）× 提前期（leadTimeDays）+ 安全库存（safetyStock）；
 *  可用 ≤ ROP 时触发补货建议（缺口按包装倍数/MOQ 取整）。 */
export async function reorderPoint(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const warehouse = String(ctx.req.nextUrl.searchParams.get('warehouse') || 'default').trim() || 'default';
  const products = await query(
    `SELECT * FROM "products" WHERE "removed" = false AND "tenant_id" = $1
       AND (COALESCE("leadTimeDays",0) > 0 OR COALESCE("safetyStock",0) > 0)`,
    [tenant]
  );
  const txLike = { query: async (text: string, params?: any[]) => { const rows = await query(text, params); return { rows, rowCount: rows.length }; } } as any;
  const out = [];
  for (const p of products) {
    const leadDays = Number(p.leadTimeDays) || 0;
    const safety = Number(p.safetyStock) || 0;
    // 近 14 日销售出库日均（按仓聚合）
    const demandRow = await txLike.query(
      `SELECT COALESCE(SUM("quantity"),0)::numeric(18,4) AS sold
       FROM "inventories"
       WHERE "removed" = false AND "tenant_id" = $1 AND "product" = $2 AND "warehouse" = $3
         AND "type" = 'out' AND "sourceType" IN ('sale','saleAudit')
         AND "date" >= now() - interval '14 days'`,
      [tenant, p._id, warehouse]
    );
    const dailyAvg = round4(Number(demandRow.rows[0]?.sold) || 0) / 14;
    const rop = round4(dailyAvg * leadDays + safety);
    const available = await availableQty(txLike, tenant, p._id, warehouse);
    if (available > rop + 0.0001) continue; // 未跌破重订货点
    const gap = round4(rop - available);
    let suggested = gap;
    const pack = Number(p.packSize) || 0;
    if (pack > 0) suggested = Math.ceil(suggested / pack - 1e-9) * pack;
    const moqv = Number(p.moq) || 0;
    if (moqv > 0 && suggested < moqv) suggested = moqv;
    out.push({
      product: p._id, name: p.name, barcode: p.barcode || '', supplier: p.supplier || null,
      stock: round4(available), leadTimeDays: leadDays, safetyStock: safety,
      dailyAvgDemand: round4(dailyAvg), reorderPoint: rop, gap, suggestedQty: round4(suggested),
      minStock: Number(p.minStock) || 0, maxStock: Number(p.maxStock) || 0,
      moq: Number(p.moq) || 0, packSize: Number(p.packSize) || 0,
    });
  }
  return ok(out, '重订货点补货建议获取成功');
}

/** 补货建议转采购单（CAP-GAP-013）：POST {supplier, warehouse?, items:[{product, quantity}]}。 */
export async function replenishConvert(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const supplier = String(body.supplier || '');
  const items = Array.isArray(body.items) ? body.items : [];
  if (!supplier) return fail('请选择供应商', 400);
  if (!items.length) return fail('请至少包含一条补货明细', 400);
  const synthCtx = {
    admin: ctx.admin,
    req: { nextUrl: { searchParams: new URLSearchParams() }, json: async () => body },
  } as unknown as Ctx;
  return createPurchase(synthCtx);
}