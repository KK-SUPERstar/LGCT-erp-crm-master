/**
 * 库存业务逻辑：手工调整 + 批量导入（原子 + 事务）。
 *
 * 多租户：商品与库存流水均限定在当前租户。
 */
import { NextResponse } from 'next/server';
import { queryOne, query, execute, withTransaction } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { genId, round2, round4 } from '@/lib/db/num';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { runBusinessTransaction, buildBusinessTxMeta, assertRequestIdempotencyPolicy } from '@/lib/business-integrity/transaction';
import { requestHash } from '@/lib/platform/idempotency';
import { BusinessIntegrityError } from '@/lib/business-integrity/types';
import type { Ctx } from '@/lib/http/crudHandler';

/** 按 (商品, 仓) 聚合可用库存：入库加、出库减（默认仓与 products.stock 一致）。
 *  QC 待检/拒收库存（qcStatus = pending/failed）不计入可用（CAP-GAP-019 quality.inspect）。 */
export async function availableQty(tx: any, tenant: string, product: string, warehouse: string): Promise<number> {
  const r = await tx.query(
    `SELECT COALESCE(SUM(CASE WHEN "type" = 'in' THEN quantity ELSE -quantity END),0)::numeric(18,4) AS available
     FROM "inventories" WHERE "removed" = false AND "tenant_id" = $1 AND "product" = $2 AND "warehouse" = $3
       AND ("qcStatus" IS NULL OR "qcStatus" = 'passed')`,
    [tenant, product, warehouse]
  );
  return Number(r.rows[0]?.available) || 0;
}

export async function create(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const { product, type, quantity, unitCost, note, date, warehouse, batch, expiryDate } = body;
  if (!product || !type || !quantity) return fail('产品、类型和数量为必填项', 202);
  const qty = round4(Number(quantity));
  if (qty <= 0) return fail('数量必须大于 0', 202);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  // 仓维度：缺省 'default'，保持默认仓旧行为（products.stock 仅在默认仓变动）
  const wh = String(warehouse || 'default').trim() || 'default';

  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'inventory',
      action: 'create',
      idempotencyKey: ctx.req.headers.get('idempotency-key')?.trim() || ctx.req.headers.get('x-idempotency-key')?.trim() || null,
      requestHash: requestHash(body),
    }), async (tx, scope) => {
      scope.trackProduct(product);
      const cur = await tx.query(
        `SELECT * FROM "products" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [product, tenant]
      );
      if (!cur.rows.length) throw Object.assign(new Error('未找到该产品'), { status: 202 });

      if (type === 'in') {
        if (wh === 'default') {
          await tx.query(
            `UPDATE "products" SET "stock" = COALESCE("stock",0) + $2, "updated" = now()
             WHERE "_id" = $1 AND "tenant_id" = $3`,
            [product, qty, tenant]
          );
        } else {
          // 非默认仓：仓库存在性校验后同样变动 products.stock——
          // 库存口径与出库/作废路径对齐为「全仓合计」（B-063 统一口径，INV-02 提交前核对可用）
          const whRow = await tx.query(
            `SELECT 1 FROM "warehouses" WHERE "_id" = $1 AND "tenant_id" = $2 AND "removed" = false LIMIT 1`,
            [wh, tenant]
          );
          if (!whRow.rows.length) throw Object.assign(new Error(`仓库不存在：${wh}`), { status: 404 });
          await tx.query(
            `UPDATE "products" SET "stock" = COALESCE("stock",0) + $2, "updated" = now()
             WHERE "_id" = $1 AND "tenant_id" = $3`,
            [product, qty, tenant]
          );
        }
      } else if (type === 'out') {
        // 可用库存统一口径：只认按仓聚合的可用量（默认仓与 products.stock 一致，兼容旧行为）
        const available = await availableQty(tx, tenant, product, wh);
        if (available < qty) {
          throw new BusinessIntegrityError(`可用库存不足（INV-01），仓「${wh}」当前可用 ${available}，需要 ${qty}`, { status: 202, invariantCode: 'INV-01', detail: { tenant, product, wh, available, requested: qty } });
        }
        const r = await tx.query(
          `UPDATE "products" SET "stock" = COALESCE("stock",0) - $2, "updated" = now()
           WHERE "_id" = $1 AND "tenant_id" = $3 AND COALESCE("stock",0) >= $2`,
          [product, qty, tenant]
        );
        if ((r.rowCount ?? 0) === 0) {
          throw new BusinessIntegrityError(`库存不足（INV-01），当前库存为 ${cur.rows[0].stock || 0}`, { status: 202, invariantCode: 'INV-01', detail: { tenant, product, stock: cur.rows[0].stock, requested: qty } });
        }
      } else {
        throw Object.assign(new Error('无效的库存类型'), { status: 202 });
      }

      const invId = genId();
      await tx.query(
        `INSERT INTO "inventories"
         ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","batch","expiryDate","sourceType","unitCost","date","note","updated","created")
         VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,$9,'manual',$10,$11,$12,now(),now())`,
        [invId, tenant, ctx.admin._id, product, type, qty, wh, String(batch || '').trim() || null, expiryDate ? new Date(expiryDate) : null, round2(unitCost), date ? new Date(date) : new Date(), note || null]
      );
      const created = await tx.query(
        `SELECT * FROM "inventories" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [invId, tenant]
      );
      return ok(created.rows[0], '库存记录创建成功');
    });
  } catch (err: any) {
    return fail(err.message || '创建失败', err.status || 500);
  }
}

export async function bulkCreate(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const items: any[] = body.items || [];
  const type = body.type === 'out' ? 'out' : 'in';
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);

  // 入口级幂等策略（CON-01）：租户策略 requiredIn 含 inventory 时，缺键直接拒绝；
  // 批量导入按行提交，行事务 skipIdempotencyEnforcement（整体幂等未覆盖，按行执行）
  await assertRequestIdempotencyPolicy(ctx);

  const created: string[] = [];
  const failures: { row: number; barcode: string; reason: string }[] = [];
  let autoCreatedProducts = 0;
  /** 仓维度：批量导入行级 warehouse，缺省 'default'（保持默认仓旧行为） */
  const whOf = (item: any) => String(item.warehouse || 'default').trim() || 'default';
  /** 批次效期（CAP-GAP-004）：行级 batch/expiryDate，缺省无批次无效期（FEFO 排最后）。 */
  const batchOf = (item: any) => String(item.batch || '').trim() || null;
  const expiryOf = (item: any) => (item.expiryDate ? new Date(item.expiryDate) : null);

  for (let i = 0; i < items.length; i++) {
    const item = items[i] || {};
    const barcode = (item.barcode || '').trim();
    if (!barcode) { failures.push({ row: i + 1, barcode: '', reason: '条码为空' }); continue; }
    const qty = round4(Number(item.quantity));
    if (!qty || qty <= 0) { failures.push({ row: i + 1, barcode, reason: '数量无效' }); continue; }
    if (qty > 100000) { failures.push({ row: i + 1, barcode, reason: '单行数量超过上限 100000' }); continue; }

    try {
      await runBusinessTransaction(buildBusinessTxMeta(ctx, {
        entity: 'inventory',
        action: 'bulkCreate',
        skipIdempotencyEnforcement: true,
      }), async (tx, scope) => {
        const dup = await tx.query(
          `SELECT count(*)::int AS c FROM "products"
           WHERE "barcode" = $1 AND "removed" = false AND "tenant_id" = $2`,
          [barcode, tenant]
        );
        if (Number(dup.rows[0]?.c || 0) > 1) {
          throw Object.assign(new Error(`条码 ${barcode} 对应多个商品，请先合并或在商品页指定`), { status: 202 });
        }
        let product = (await tx.query(
          `SELECT * FROM "products"
           WHERE "barcode" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
          [barcode, tenant]
        )).rows[0];
        if (!product) {
          const newName = (item.name || '').trim();
          if (!newName) throw Object.assign(new Error('商品不存在，且未填写商品名称'), { status: 202 });
          const pid = genId();
          await tx.query(
            `INSERT INTO "products"
             ("_id","removed","tenant_id","name","barcode","stock","costPrice","retailPrice","createdBy","updated","created")
             VALUES ($1,false,$2,$3,$4,0,$5,$6,$7,now(),now())`,
            [pid, tenant, newName, barcode, round2(item.costPrice), round2(item.retailPrice), ctx.admin._id]
          );
          product = { _id: pid, stock: 0, reserved: 0 };
          autoCreatedProducts++;
        }
        scope.trackProduct(product._id);

        const wh = whOf(item);
        if (type === 'in' && wh !== 'default') {
          const whRow = await tx.query(
            `SELECT 1 FROM "warehouses" WHERE "_id" = $1 AND "tenant_id" = $2 AND "removed" = false LIMIT 1`,
            [wh, tenant]
          );
          if (!whRow.rows.length) throw Object.assign(new Error(`仓库不存在：${wh}`), { status: 404 });
        }
        if (type === 'in') {
          if (item.costPrice !== undefined && item.costPrice !== '' && !Number.isNaN(Number(item.costPrice))) {
            await tx.query(
              `UPDATE "products" SET "costPrice" = $2, "updated" = now() WHERE "_id" = $1 AND "tenant_id" = $3`,
              [product._id, round2(item.costPrice), tenant]
            );
          }
          if (item.retailPrice !== undefined && item.retailPrice !== '' && !Number.isNaN(Number(item.retailPrice))) {
            await tx.query(
              `UPDATE "products" SET "retailPrice" = $2, "updated" = now() WHERE "_id" = $1 AND "tenant_id" = $3`,
              [product._id, round2(item.retailPrice), tenant]
            );
          }
          if (wh === 'default') {
            await tx.query(
              `UPDATE "products" SET "stock" = COALESCE("stock",0) + $2, "updated" = now()
               WHERE "_id" = $1 AND "tenant_id" = $3`,
              [product._id, qty, tenant]
            );
          } else {
            // 非默认仓同样计入 products.stock（B-063 统一口径：全仓合计，与出库/作废一致）
            await tx.query(
              `UPDATE "products" SET "stock" = COALESCE("stock",0) + $2, "updated" = now()
               WHERE "_id" = $1 AND "tenant_id" = $3`,
              [product._id, qty, tenant]
            );
          }
        } else {
          const available = await availableQty(tx, tenant, product._id, wh);
          if (available < qty) throw Object.assign(new Error(`可用库存不足，仓「${wh}」可用 ${available}，需要 ${qty}`), { status: 202 });
          const r = await tx.query(
            `UPDATE "products" SET "stock" = COALESCE("stock",0) - $2, "updated" = now()
             WHERE "_id" = $1 AND "tenant_id" = $3 AND COALESCE("stock",0) >= $2`,
            [product._id, qty, tenant]
          );
          if ((r.rowCount ?? 0) === 0) throw Object.assign(new Error(`库存不足，仓「${wh}」可用 ${available}，需要 ${qty}`), { status: 202 });
        }

        const invId = genId();
        await tx.query(
          `INSERT INTO "inventories"
            ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","batch","expiryDate","sourceType","unitCost","date","note","updated","created")
            VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,$9,'import',$10,$11,$12,now(),now())`,
          [invId, tenant, ctx.admin._id, product._id, type, qty, wh, batchOf(item), expiryOf(item), round2(Number(item.unitCost) || 0), item.date ? new Date(item.date) : new Date(), (item.note || '').trim() || null]
        );
        created.push(invId);
      });
    } catch (e: any) {
      failures.push({ row: i + 1, barcode, reason: e.message });
    }
  }

  // 逐行独立事务 → 部分成功是常态，必须在响应里显式标记，
  // 否则前端拿到 200 会当成整单成功（历史问题：一半失败但界面提示「成功」）
  const partial = failures.length > 0;
  const label = type === 'in' ? '入库' : '出库';
  return ok(
    {
      successCount: created.length,
      failCount: failures.length,
      autoCreatedProducts,
      failures,
      partial,
    },
    partial
      ? `批量${label}部分成功：成功 ${created.length} 条，失败 ${failures.length} 条`
      : `批量${label}成功 ${created.length} 条`,
    partial ? { partial: true } : {}
  );
}

/** 按商品与仓查询可用库存（多仓地基，B-024）。query: ?product=X&warehouse=Y；不带参数返回全量按 (商品,仓) 聚合。 */
export async function availability(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const product = ctx.req.nextUrl.searchParams.get('product') || '';
  const warehouse = ctx.req.nextUrl.searchParams.get('warehouse') || '';
  const params: any[] = [tenant];
  let where = `i."removed" = false AND i."tenant_id" = $1 AND (i."qcStatus" IS NULL OR i."qcStatus" = 'passed')`;
  if (product) { params.push(product); where += ` AND "product" = $${params.length}`; }
  if (warehouse) { params.push(warehouse); where += ` AND "warehouse" = $${params.length}`; }
  const rows = await query(
    `SELECT i."product", i."warehouse",
            COALESCE(SUM(CASE WHEN i."type" = 'in' THEN i.quantity ELSE -i.quantity END),0)::numeric(18,4) AS available,
            p."name" AS "productName", w."name" AS "warehouseName"
     FROM "inventories" i
     LEFT JOIN "products" p ON p."_id" = i."product" AND p."tenant_id" = i."tenant_id"
     LEFT JOIN "warehouses" w ON w."_id" = i."warehouse" AND w."tenant_id" = i."tenant_id"
     WHERE ${where}
     GROUP BY i."product", i."warehouse", p."name", w."name"
     ORDER BY i."product" ASC, i."warehouse" ASC`,
    params
  );
  return ok(rows || [], '可用库存查询成功');
}

/** 可用量承诺 ATP（CAP-GAP-021 sales.allocate_stock）：按商品/仓的可用量查询与预留承诺。
 *  ATP = 按仓聚合可用（入库−出库，排除 QC 待检/拒收）− 活跃预留（硬+软）。 */
export async function atp(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const product = String(ctx.req.nextUrl.searchParams.get('product') || '');
  const warehouse = String(ctx.req.nextUrl.searchParams.get('warehouse') || 'default').trim() || 'default';
  const requested = round4(Number(ctx.req.nextUrl.searchParams.get('quantity') || 0));
  if (!product) return fail('请选择商品', 400);

  const r = await query(
    `SELECT COALESCE(SUM(CASE WHEN i."type" = 'in' THEN i.quantity ELSE -i.quantity END),0)::numeric(18,4) AS available
     FROM "inventories" i
     WHERE i."removed" = false AND i."tenant_id" = $1 AND i."product" = $2 AND i."warehouse" = $3
       AND (i."qcStatus" IS NULL OR i."qcStatus" = 'passed')`,
    [tenant, product, warehouse]
  );
  const available = Number(r[0]?.available) || 0;
  const reservedRows = await query(
    `SELECT COALESCE(SUM("quantity"),0)::numeric(18,4) AS reserved
     FROM "reservations"
     WHERE "removed" = false AND "tenant_id" = $1 AND "product" = $2 AND "warehouse" = $3`,
    [tenant, product, warehouse]
  );
  const reserved = Number(reservedRows[0]?.reserved) || 0;
  const atp = round4(available - reserved);
  return ok({
    product, warehouse, available: round4(available), reserved: round4(reserved),
    atp, requested: round4(requested),
    sufficient: requested > 0 ? atp >= requested - 0.0001 : true,
  }, 'ATP 可用量承诺查询成功');
}

/** FEFO 拣货计划（CAP-GAP-004 allocation.pick_fefo）：按效期优先选批，禁止过期批次出库。 */
export async function fefo(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const product = String(ctx.req.nextUrl.searchParams.get('product') || '');
  const warehouse = String(ctx.req.nextUrl.searchParams.get('warehouse') || 'default').trim() || 'default';
  const quantity = round4(Number(ctx.req.nextUrl.searchParams.get('quantity') || 0));
  if (!product) return fail('请选择商品', 400);
  if (!quantity || quantity <= 0) return fail('拣货数量必须大于 0', 400);

  // 仅未过期批次参与 FEFO（禁止过期批次出库）；expiryDate 为空的批次排最后
  const batchRows = await query(
    `SELECT i."batch", i."expiryDate", COALESCE(SUM(i."quantity"),0)::numeric(18,4) AS quantity
     FROM "inventories" i
     WHERE i."removed" = false AND i."tenant_id" = $1 AND i."product" = $2 AND i."warehouse" = $3
       AND (i."expiryDate" IS NULL OR i."expiryDate" > now())
     GROUP BY i."batch", i."expiryDate"
     ORDER BY i."expiryDate" ASC NULLS LAST`,
    [tenant, product, warehouse]
  );
  const totalAvailable = batchRows.reduce((s: number, r: any) => s + Number(r.quantity), 0);
  if (totalAvailable < quantity) {
    return fail(`未过期批次库存不足：可用 ${totalAvailable}，需要 ${quantity}（过期批次禁止出库）`, 400);
  }
  const plan = [];
  let remaining = quantity;
  for (const r of batchRows) {
    if (remaining <= 0) break;
    const qty = Number(r.quantity) || 0;
    if (qty <= 0) continue;
    const take = Math.min(qty, remaining);
    plan.push({ batch: r.batch || '(无批次)', expiryDate: r.expiryDate, quantity: take });
    remaining = round4(remaining - take);
  }
  return ok({ plan, requested: quantity, totalAvailable: round4(totalAvailable) }, 'FEFO 拣货计划生成成功');
}

/** FIFO 拣货计划（CAP-GAP-005 allocation.pick_fifo）：按入库日期先进先出选批。 */
export async function fifo(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const product = String(ctx.req.nextUrl.searchParams.get('product') || '');
  const warehouse = String(ctx.req.nextUrl.searchParams.get('warehouse') || 'default').trim() || 'default';
  const quantity = round4(Number(ctx.req.nextUrl.searchParams.get('quantity') || 0));
  if (!product) return fail('请选择商品', 400);
  if (!quantity || quantity <= 0) return fail('拣货数量必须大于 0', 400);

  // 按入库日期 ASC（先进先出）；批次成本表 remaining 汇总
  const batchRows = await query(
    `SELECT "batch", "date", COALESCE(SUM("remaining"),0)::numeric(18,4) AS quantity
     FROM "batchcosts"
     WHERE "removed" = false AND "tenant_id" = $1 AND "product" = $2 AND "warehouse" = $3
       AND "remaining" > 0
     GROUP BY "batch", "date"
     ORDER BY "date" ASC`,
    [tenant, product, warehouse]
  );
  const totalAvailable = batchRows.reduce((s: number, r: any) => s + Number(r.quantity), 0);
  if (totalAvailable < quantity) {
    return fail(`FIFO 批次库存不足：可用 ${totalAvailable}，需要 ${quantity}`, 400);
  }
  const plan = [];
  let remaining = quantity;
  for (const r of batchRows) {
    if (remaining <= 0) break;
    const qty = Number(r.quantity) || 0;
    if (qty <= 0) continue;
    const take = Math.min(qty, remaining);
    plan.push({ batch: r.batch || '(无批次)', date: r.date, quantity: take });
    remaining = round4(remaining - take);
  }
  return ok({ plan, requested: quantity, totalAvailable: round4(totalAvailable) }, 'FIFO 拣货计划生成成功');
}

/** 按批次优先级拣货计划（CAP-GAP-003 allocation.pick_by_batch_priority）：
 *  批次优先级（priority 数值大优先）→ 批次状态（仅 available 可用批次）→ 效期 ASC → 入库日期 ASC。 */
export async function batchPick(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const product = String(ctx.req.nextUrl.searchParams.get('product') || '');
  const warehouse = String(ctx.req.nextUrl.searchParams.get('warehouse') || 'default').trim() || 'default';
  const quantity = round4(Number(ctx.req.nextUrl.searchParams.get('quantity') || 0));
  if (!product) return fail('请选择商品', 400);
  if (!quantity || quantity <= 0) return fail('拣货数量必须大于 0', 400);

  // 仅可用状态批次（available）参与；按优先级降序 → 效期升序 → 入库日期升序
  const batchRows = await query(
    `SELECT i."batch", i."expiryDate", i."date", i."priority", i."batchStatus",
            COALESCE(SUM(i."quantity"),0)::numeric(18,4) AS quantity
     FROM "inventories" i
     WHERE i."removed" = false AND i."tenant_id" = $1 AND i."product" = $2 AND i."warehouse" = $3
       AND COALESCE(i."batchStatus",'available') = 'available'
       AND (i."expiryDate" IS NULL OR i."expiryDate" > now())
     GROUP BY i."batch", i."expiryDate", i."date", i."priority", i."batchStatus"
     ORDER BY i."priority" DESC, i."expiryDate" ASC NULLS LAST, i."date" ASC`,
    [tenant, product, warehouse]
  );
  const totalAvailable = batchRows.reduce((s: number, r: any) => s + Number(r.quantity), 0);
  if (totalAvailable < quantity) {
    return fail(`可用批次库存不足：可用 ${totalAvailable}，需要 ${quantity}（非 available 状态批次不参与）`, 400);
  }
  const plan = [];
  let remaining = quantity;
  for (const r of batchRows) {
    if (remaining <= 0) break;
    const qty = Number(r.quantity) || 0;
    if (qty <= 0) continue;
    const take = Math.min(qty, remaining);
    plan.push({ batch: r.batch || '(无批次)', expiryDate: r.expiryDate, date: r.date, priority: Number(r.priority) || 0, batchStatus: r.batchStatus, quantity: take });
    remaining = round4(remaining - take);
  }
  return ok({ plan, requested: quantity, totalAvailable: round4(totalAvailable) }, '按批次优先级拣货计划生成成功');
}

/**
 * 出库按 FIFO 扣减批次成本（CAP-GAP-005）：按入库日期扣减 batchcosts.remaining，
 * 返回实际扣减的批次计划；不足抛 400。调用方负责整体事务。
 */
export async function consumeBatchInTx(tx: any, tenant: string, product: string, warehouse: string, quantity: number): Promise<any[]> {
  if (quantity <= 0) return [];
  const rows = await tx.query(
    `SELECT * FROM "batchcosts"
     WHERE "removed" = false AND "tenant_id" = $1 AND "product" = $2 AND "warehouse" = $3 AND "remaining" > 0
     ORDER BY "date" ASC`,
    [tenant, product, warehouse]
  );
  const plan: any[] = [];
  let remaining = round4(quantity);
  for (const r of rows.rows) {
    if (remaining <= 0) break;
    const qty = Number(r.remaining) || 0;
    if (qty <= 0) continue;
    const take = Math.min(qty, remaining);
    await tx.query(
      `UPDATE "batchcosts" SET "remaining" = "remaining" - $2, "updated" = now() WHERE "_id" = $1`,
      [r._id, take]
    );
    plan.push({ batch: r.batch || '(无批次)', quantity: take, unitCost: Number(r.unitCost) });
    remaining = round4(remaining - take);
  }
  if (round4(remaining) > 0) {
    throw Object.assign(new Error(`FIFO 批次库存不足，无法扣减：还差 ${remaining}`), { status: 400 });
  }
  return plan;
}

/** 库存余额投影（B-057，只读）：统一账面库存、QC 可用量、预留承诺、批次成本剩余与差异诊断口径。
 *  GET /inventory/balance?product=&warehouse= —— 按 (商品, 仓) 聚合只读投影，不写任何数据。
 *  口径：
 *   bookQty       = 流水账面（in − out，全 QC 状态）
 *   qcAvailable   = QC 可用（排除 qcStatus pending/failed）
 *   reserved      = 活跃预留承诺（hard + 未过期 soft）
 *   committedAvail = qcAvailable − reserved（承诺后可用）
 *   batchRemaining = 批次成本剩余合计（batchcosts.remaining）
 * 差异诊断：默认仓账面 vs products.stock、批次剩余超可用、承诺后可用为负、预留超可用。 */
export async function balance(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const productFilter = String(ctx.req.nextUrl.searchParams.get('product') || '').trim();
  const warehouseFilter = String(ctx.req.nextUrl.searchParams.get('warehouse') || '').trim();
  // 过滤条件参数化：占位符按实际参数顺序动态编号（$2/$3...）
  const conds: string[] = [];
  const params: unknown[] = [tenant];
  let paramIdx = 2;
  if (productFilter) { conds.push(`"product" = $${paramIdx++}`); params.push(productFilter); }
  if (warehouseFilter) { conds.push(`"warehouse" = $${paramIdx++}`); params.push(warehouseFilter); }
  const resConds = conds;
  const batchConds = conds;
  const flowWhere = `"removed" = false AND "tenant_id" = $1${conds.length ? ` AND ${conds.join(' AND ')}` : ''}`;

  const [bookRows, qcRows, resRows, batchRows] = await Promise.all([
    query(`SELECT "product", "warehouse",
             COALESCE(SUM(CASE WHEN "type" = 'in' THEN quantity ELSE -quantity END),0)::numeric(18,4) AS book_qty
           FROM "inventories" WHERE ${flowWhere} GROUP BY "product", "warehouse"`, params),
    query(`SELECT "product", "warehouse",
             COALESCE(SUM(CASE WHEN "type" = 'in' THEN quantity ELSE -quantity END),0)::numeric(18,4) AS qc_available
           FROM "inventories" WHERE ${flowWhere}
             AND ("qcStatus" IS NULL OR "qcStatus" = 'passed') GROUP BY "product", "warehouse"`, params),
    query(`SELECT "product", "warehouse",
             COALESCE(SUM("quantity"),0)::numeric(18,4) AS reserved
           FROM "reservations" WHERE "removed" = false AND "tenant_id" = $1
             AND ("type" = 'hard' OR "expiresAt" > now())
             ${resConds.length ? `AND ${resConds.join(' AND ')}` : ''}
           GROUP BY "product", "warehouse"`, params),
    query(`SELECT "product", "warehouse",
             COALESCE(SUM("remaining"),0)::numeric(18,4) AS batch_remaining
           FROM "batchcosts" WHERE "removed" = false AND "tenant_id" = $1
             ${batchConds.length ? `AND ${batchConds.join(' AND ')}` : ''}
           GROUP BY "product", "warehouse"`, params),
  ]);

  const productIds = [
    ...bookRows.map((r: any) => String(r.product)),
    ...qcRows.map((r: any) => String(r.product)),
    ...resRows.map((r: any) => String(r.product)),
    ...batchRows.map((r: any) => String(r.product)),
  ];
  const nameMap = new Map<string, string>();
  if (productIds.length) {
    const seen = Array.from(new Set(productIds));
    for (let i = 0; i < seen.length; i += 200) {
      const ph = seen.slice(i, i + 200).map((_, j) => `$${j + 2}`).join(', ');
      const prodRows = await query(
        `SELECT "_id", "name" FROM "products" WHERE "removed" = false AND "tenant_id" = $1 AND "_id" IN (${ph})`,
        [tenant, ...seen.slice(i, i + 200)],
      );
      prodRows.forEach((p: any) => nameMap.set(String(p._id), p.name || String(p._id)));
    }
  }

  // 默认仓账面（products.stock）——差异诊断对照
  const stockConds: string[] = [];
  const stockParams: unknown[] = [tenant];
  let stockIdx = 2;
  if (productFilter) { stockConds.push(`"_id" = $${stockIdx++}`); stockParams.push(productFilter); }
  const stockRows = await query(
    `SELECT "_id", "stock" FROM "products" WHERE "removed" = false AND "tenant_id" = $1${stockConds.length ? ` AND ${stockConds.join(' AND ')}` : ''}`,
    stockParams,
  );
  const stockMap = new Map<string, number>();
  stockRows.forEach((s: any) => stockMap.set(String(s._id), Number(s.stock) || 0));

  const merge = new Map<string, {
    product: string; warehouse: string; bookQty: number; qcAvailable: number;
    reserved: number; committedAvail: number; batchRemaining: number; productStock: number | null;
    discrepancies: string[];
  }>();
  const put = (product: string, warehouse: string, field: string, value: number) => {
    const key = `${product}|${warehouse}`;
    let row = merge.get(key);
    if (!row) {
      row = { product, warehouse, bookQty: 0, qcAvailable: 0, reserved: 0, committedAvail: 0, batchRemaining: 0, productStock: null, discrepancies: [] };
      merge.set(key, row);
    }
    (row as any)[field] = value;
  };
  bookRows.forEach((r: any) => put(String(r.product), String(r.warehouse), 'bookQty', Number(r.book_qty)));
  qcRows.forEach((r: any) => put(String(r.product), String(r.warehouse), 'qcAvailable', Number(r.qc_available)));
  resRows.forEach((r: any) => put(String(r.product), String(r.warehouse), 'reserved', Number(r.reserved)));
  batchRows.forEach((r: any) => put(String(r.product), String(r.warehouse), 'batchRemaining', Number(r.batch_remaining)));

  const out = Array.from(merge.values()).map((row) => {
    row.committedAvail = round4(row.qcAvailable - row.reserved);
    if (row.warehouse === 'default') row.productStock = stockMap.get(row.product) ?? null;
    // 差异诊断口径
    if (row.warehouse === 'default' && row.productStock !== null && Math.abs(row.bookQty - row.productStock) > 0.005) {
      row.discrepancies.push(`default_warehouse_book_vs_stock: 流水账面 ${row.bookQty} vs products.stock ${row.productStock}`);
    }
    if (row.batchRemaining > row.qcAvailable + 0.005) {
      row.discrepancies.push(`batch_over_available: 批次剩余 ${row.batchRemaining} 超过 QC 可用 ${row.qcAvailable}`);
    }
    if (row.reserved > row.qcAvailable + 0.005) {
      row.discrepancies.push(`reserved_over_available: 预留承诺 ${row.reserved} 超过 QC 可用 ${row.qcAvailable}`);
    }
    if (row.committedAvail < -0.005) {
      row.discrepancies.push(`negative_committed_available: 承诺后可用 ${row.committedAvail} 为负`);
    }
    return {
      product: row.product,
      productName: nameMap.get(row.product) || row.product,
      warehouse: row.warehouse,
      bookQty: round4(row.bookQty),
      qcAvailable: round4(row.qcAvailable),
      reserved: round4(row.reserved),
      committedAvail: round4(row.committedAvail),
      batchRemaining: round4(row.batchRemaining),
      productStock: row.productStock,
      discrepancies: row.discrepancies,
    };
  });

  return ok(out, '库存余额投影获取成功');
}
