/**
 * 商品业务逻辑：新品审核、提交价格审核、库存告警、批量导入。
 */
import { NextResponse } from 'next/server';
import { query, queryOne, execute } from '@/lib/db/pool';
import { genId, round2 } from '@/lib/db/num';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { findUnsafeField } from '@/lib/http/inputGuard';
import type { Ctx } from '@/lib/http/crudHandler';

/** 商品基础字段（不含价格，价格走审核） */
const BASE_FIELDS = ['name', 'barcode', 'category', 'unit', 'supplier', 'minStock', 'description', 'image'] as const;

/** 文本字段输入安全基线：拒绝 HTML 标签与路径穿越字符 */
const TEXT_GUARD_FIELDS = ['name', 'barcode', 'category', 'unit', 'description'];

export async function create(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const badField = findUnsafeField(body, TEXT_GUARD_FIELDS);
  if (badField) return fail(`字段 ${badField} 包含不允许的内容（HTML 标签、路径穿越或公式前缀）`, 400);
  const name = String(body.name || '').trim();
  if (!name) return fail('请输入商品名称', 400);
  const barcode = String(body.barcode || '').trim();
  if (barcode) {
    const dup = await queryOne(`SELECT "_id" FROM "products" WHERE "barcode" = $1 AND "removed" = false LIMIT 1`, [barcode]);
    if (dup) return fail(`条码 ${barcode} 已被其他商品占用`, 400);
  }
  // 价格基线校验（安全测试 E-08/P2-08）：负价格不允许建档，零售价不得低于成本价
  const costPrice = round2(body.costPrice) || 0;
  const retailPrice = round2(body.retailPrice) || 0;
  if (costPrice < 0 || retailPrice < 0) return fail('成本价与零售价不能为负数', 400);
  if (retailPrice < costPrice) return fail('零售价不能低于成本价', 400);

  const id = genId();
  const image = String(body.image || '').trim() || null;
  await execute(
    `INSERT INTO "products"
       ("_id","removed","name","barcode","category","unit","supplier","minStock","description","image",
        "costPrice","retailPrice","stock","createdBy","updated","created")
     VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,0,$12,now(),now())`,
    [
      id,
      name,
      barcode || null,
      body.category || null,
      body.unit || '件',
      body.supplier || null,
      round2(body.minStock) || 0,
      body.description || null,
      image,
      costPrice,
      retailPrice,
      ctx.admin._id,
    ]
  );
  const row = await queryOne(`SELECT * FROM "products" WHERE "_id" = $1`, [id]);
  return ok(row, '商品创建成功');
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
  const current = await queryOne<any>(`SELECT * FROM "products" WHERE "_id" = $1 AND "removed" = false LIMIT 1`, [id]);
  if (!current) return fail('未找到该商品', 404);

  if (body.name !== undefined && !String(body.name || '').trim()) return fail('商品名称不能为空', 400);
  const barcode = body.barcode !== undefined ? String(body.barcode || '').trim() : undefined;
  if (barcode) {
    const dup = await queryOne(
      `SELECT "_id" FROM "products" WHERE "barcode" = $1 AND "removed" = false AND "_id" <> $2 LIMIT 1`,
      [barcode, id]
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
  values.unshift(id);
  if (sets.length) {
    await execute(`UPDATE "products" SET ${sets.join(', ')}, "updated" = now() WHERE "_id" = $1`, values);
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
       WHERE "_id" = $1`,
      [id, nextCost, nextRetail]
    );
  }

  const row = await queryOne(`SELECT * FROM "products" WHERE "_id" = $1`, [id]);
  return ok(row, priceChanged ? '商品已保存，价格变更已提交审核' : '商品已保存');
}

export async function review(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const status = body.status === 'rejected' ? 'rejected' : 'approved';
  await execute(
    `UPDATE "products" SET "auditStatus" = $2, "reviewedBy" = $3, "reviewedAt" = now(), "reviewNote" = $4, "updated" = now()
     WHERE "_id" = $1 AND "removed" = false`,
    [id, status, ctx.admin._id, body.note || null]
  );
  // 审核通过时把待审价格落到正式价格；无论通过或驳回都清空待审价
  if (status === 'approved') {
    await execute(
      `UPDATE "products" SET
         "costPrice" = CASE WHEN COALESCE("pendingCostPrice",0) > 0 THEN "pendingCostPrice" ELSE "costPrice" END,
         "retailPrice" = CASE WHEN COALESCE("pendingRetailPrice",0) > 0 THEN "pendingRetailPrice" ELSE "retailPrice" END,
         "pendingCostPrice" = 0, "pendingRetailPrice" = 0,
         "updated" = now()
       WHERE "_id" = $1`,
      [id]
    );
  } else {
    await execute(
      `UPDATE "products" SET "pendingCostPrice" = 0, "pendingRetailPrice" = 0, "updated" = now() WHERE "_id" = $1`,
      [id]
    );
  }
  const row = await queryOne(`SELECT * FROM "products" WHERE "_id" = $1`, [id]);
  return ok(row, status === 'approved' ? '商品审核通过' : '商品已驳回');
}

export async function submitPrice(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  await execute(
    `UPDATE "products" SET
       "pendingCostPrice" = $2, "pendingRetailPrice" = $3, "auditStatus" = 'pending', "updated" = now()
     WHERE "_id" = $1 AND "removed" = false`,
    [id, round2(body.costPrice), round2(body.retailPrice)]
  );
  const row = await queryOne(`SELECT * FROM "products" WHERE "_id" = $1`, [id]);
  return ok(row, '价格已提交审核');
}

export async function stockAlert(ctx: Ctx): Promise<NextResponse> {
  const rows = await query(
    `SELECT * FROM "products" WHERE "removed" = false
       AND COALESCE("minStock",0) > 0
       AND COALESCE("stock",0) <= COALESCE("minStock",0)
     ORDER BY (COALESCE("minStock",0) - COALESCE("stock",0)) DESC`
  );
  return ok(rows);
}

export async function bulkCreate(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const items: any[] = body.items || [];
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
      `SELECT "_id" FROM "suppliers" WHERE upper("code") = $1 AND "removed" = false LIMIT 1`,
      [key]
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

    let product = await queryOne(`SELECT * FROM "products" WHERE "barcode" = $1 AND "removed" = false LIMIT 1`, [barcode]);
    if (!product) {
      const pid = genId();
      try {
        await execute(
          `INSERT INTO "products" ("_id","removed","name","barcode","supplier","stock","costPrice","retailPrice","createdBy","updated","created")
           VALUES ($1,false,$2,$3,$4,0,$5,$6,$7,now(),now())`,
          [pid, (it.name || '').trim() || barcode, barcode, supplier || null, round2(it.costPrice), round2(it.retailPrice), ctx.admin._id]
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
