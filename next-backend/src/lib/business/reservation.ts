/**
 * 库存预留/分配（CAP-GAP-001 allocation.allocate）。
 *
 * - 预留表 reservations：硬预留（hard，无 TTL）与软预留（soft，TTL 到期自动释放）。
 * - 可用量 = 按仓聚合可用 − 活跃预留（硬+软都占用可用量）。
 * - 出库消耗预留（consume，FIFO 扣减）；取消释放（cancel）；列表读取时自动释放过期软预留。
 */
import { NextResponse } from 'next/server';
import { query, queryOne, execute, withTransaction } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { genId, round4 } from '@/lib/db/num';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import type { Ctx } from '@/lib/http/crudHandler';
import { runBusinessTransaction, buildBusinessTxMeta, extractIdempotencyKey } from '@/lib/business-integrity/transaction';
import { requestHash } from '@/lib/platform/idempotency';

const DEFAULT_WH = 'default';

/** 按 (商品,仓) 聚合可用（入库加/出库减）。 */
async function aggregatedAvailable(tx: any, tenant: string, product: string, warehouse: string): Promise<number> {
  // 可用量口径（B-072 对齐 convert）：仅 QC 通过（passed）或未标注 qcStatus 的库存可被预留，
  // 待检（pending/failed）库存不进入可预留口径——消除「预留成功但转硬被拒」的口径分歧。
  const r = await tx.query(
    `SELECT COALESCE(SUM(CASE WHEN "type" = 'in' THEN quantity ELSE -quantity END),0)::numeric(18,4) AS available
     FROM "inventories" WHERE "removed" = false AND "tenant_id" = $1 AND "product" = $2 AND "warehouse" = $3
       AND ("qcStatus" IS NULL OR "qcStatus" = 'passed')`,
    [tenant, product, warehouse]
  );
  return Number(r.rows[0]?.available) || 0;
}

/** 预留互斥锁：对 (商品,仓) 的可预留库存流水行取 FOR UPDATE 行锁（M1-A 并发原子约束）。
 *  并发预留在此序列化：后到事务在锁上等待，拿到锁后以提交态重读聚合可用量，杜绝检查-插入竞态。 */
async function lockReservableStock(tx: any, tenant: string, product: string, warehouse: string): Promise<void> {
  await tx.query(
    `SELECT "_id" FROM "inventories"
     WHERE "removed" = false AND "tenant_id" = $1 AND "product" = $2 AND "warehouse" = $3
       AND ("qcStatus" IS NULL OR "qcStatus" = 'passed')
     ORDER BY "_id"
     FOR UPDATE`,
    [tenant, product, warehouse]
  );
}

/** 活跃预留合计（未软删、未过期软预留）。 */
async function activeReserved(tx: any, tenant: string, product: string, warehouse: string): Promise<number> {
  const r = await tx.query(
    `SELECT COALESCE(SUM("quantity"),0)::numeric(18,4) AS q
     FROM "reservations"
     WHERE "removed" = false AND "tenant_id" = $1 AND "product" = $2 AND "warehouse" = $3
       AND ("type" = 'hard' OR "expiresAt" IS NULL OR "expiresAt" > now())`,
    [tenant, product, warehouse]
  );
  return Number(r.rows[0]?.q) || 0;
}

/** 未被预留占用的可用量。 */
async function availableForReserve(tx: any, tenant: string, product: string, warehouse: string): Promise<number> {
  return (await aggregatedAvailable(tx, tenant, product, warehouse)) - (await activeReserved(tx, tenant, product, warehouse));
}

/** 释放预留并写审计（CAP-GAP-007）：type=expired（TTL 到期）或 cancelled（手动）。 */
async function releaseWithAudit(tx: any, tenant: string, reservationId: string, type: 'expired' | 'cancelled', reason: string, releasedBy: string | null): Promise<void> {
  // 注意：调用方可能已软删该行，quantity 列保留释放前数量，直接按 ID 读取
  const r = await tx.query(
    `SELECT "quantity" FROM "reservations" WHERE "_id" = $1 AND "tenant_id" = $2`,
    [reservationId, tenant]
  );
  const qty = Number(r.rows[0]?.quantity) || 0;
  await tx.query(
    `INSERT INTO "reservationaudits"
       ("_id","removed","tenant_id","reservation","type","quantity","reason","releasedAt","releasedBy","updated","created")
       VALUES ($1,false,$2,$3,$4,$5,$6,now(),$7,now(),now())`,
    [genId(), tenant, reservationId, type, qty, reason, releasedBy]
  );
}

/** 事务内释放单条预留（已释放幂等跳过）。 */
export async function releaseInTx(tx: any, tenant: string, reservationId: string, type: 'expired' | 'cancelled', reason: string, releasedBy: string | null): Promise<boolean> {
  const r = await tx.query(
    `SELECT "_id" FROM "reservations" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
    [reservationId, tenant]
  );
  if ((r.rowCount ?? 0) === 0) return false; // 已释放/不存在：幂等
  await tx.query(
    `UPDATE "reservations" SET "removed" = true, "updated" = now() WHERE "_id" = $1`,
    [reservationId]
  );
  await releaseWithAudit(tx, tenant, reservationId, type, reason, releasedBy);
  return true;
}

/** 事务内释放某销售单的全部活跃预留（CAP-GAP-008 allocation.release_reservation）：取消/作废路径调用，幂等。 */
export async function releaseSaleReservationsInTx(tx: any, tenant: string, saleId: string, reason: string, releasedBy: string | null): Promise<number> {
  const rows = await tx.query(
    `SELECT "_id" FROM "reservations"
     WHERE "removed" = false AND "tenant_id" = $1 AND "sourceType" = 'sale' AND "sourceId" = $2`,
    [tenant, saleId]
  );
  for (const r of rows.rows) {
    await releaseInTx(tx, tenant, r._id, 'cancelled', reason, releasedBy);
  }
  return rows.rows.length;
}

/** 释放过期软预留（幂等；列表/创建前调用），并逐条写审计。 */
export async function expireSoft(tx: any, tenant: string): Promise<number> {
  const rows = await tx.query(
    `SELECT "_id" FROM "reservations"
     WHERE "removed" = false AND "tenant_id" = $1 AND "type" = 'soft'
       AND "expiresAt" IS NOT NULL AND "expiresAt" <= now()`,
    [tenant]
  );
  for (const r of rows.rows) {
    await tx.query(
      `UPDATE "reservations" SET "removed" = true, "updated" = now() WHERE "_id" = $1`,
      [r._id]
    );
    await releaseWithAudit(tx, tenant, r._id, 'expired', 'TTL 到期自动释放', null);
  }
  return rows.rows.length;
}

export async function create(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const product = String(body.product || '');
  const warehouse = String(body.warehouse || DEFAULT_WH).trim() || DEFAULT_WH;
  const quantity = round4(Number(body.quantity));
  const type = body.type === 'hard' ? 'hard' : 'soft';
  const ttlMinutes = Math.max(0, Math.floor(Number(body.ttlMinutes ?? 30)));
  const batch = String(body.batch || '').trim() || null;

  if (!product) return fail('请选择商品', 400);
  if (!quantity || quantity <= 0) return fail('预留数量必须大于 0', 400);

  const idemKey = extractIdempotencyKey(ctx.req);
  return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
    entity: 'reservation',
    action: 'create',
    idempotencyKey: idemKey || null,
    requestHash: requestHash(body),
  }), async (tx, scope) => {
    await expireSoft(tx, tenant);
    const prod = await tx.query(
      `SELECT 1 FROM "products" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
      [product, tenant]
    );
    if (!prod.rows.length) throw Object.assign(new Error('未找到该商品'), { status: 404 });
    if (warehouse !== DEFAULT_WH) {
      const wh = await tx.query(
        `SELECT 1 FROM "warehouses" WHERE "_id" = $1 AND "tenant_id" = $2 AND "removed" = false LIMIT 1`,
        [warehouse, tenant]
      );
      if (!wh.rows.length) throw Object.assign(new Error(`仓库不存在：${warehouse}`), { status: 404 });
    }
    // 预留互斥：锁可预留库存流水行后再算聚合可用（M1-A 并发原子约束，INV-01 口径）
    await lockReservableStock(tx, tenant, product, warehouse);
    const available = await availableForReserve(tx, tenant, product, warehouse);
    if (available < quantity) {
      // 可用量不足属业务拒绝（非不变量违规）：不写 bi_audit_violations，与既有 400 语义一致
      throw Object.assign(new Error(`可用库存不足，仓「${warehouse}」可预留 ${available}，需要 ${quantity}`), { status: 400 });
    }
    const expiresAt = type === 'soft' ? new Date(Date.now() + ttlMinutes * 60_000) : null;
    const id = genId();
    await tx.query(
      `INSERT INTO "reservations"
       ("_id","removed","tenant_id","product","warehouse","quantity","type","batch","expiresAt","sourceType","sourceId","note","createdBy","updated","created")
       VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now(),now())`,
      [id, tenant, product, warehouse, quantity, type, batch, expiresAt, body.sourceType || null, body.sourceId || null, body.note || null, ctx.admin._id]
    );
    const row = await tx.query(`SELECT * FROM "reservations" WHERE "_id" = $1`, [id]);
    await scope.recordExecution('INV-01', {
      product, warehouse, quantity, type,
      availableBefore: available,
      qcCaliber: 'passed_or_unlabeled',
      mutex: 'inventory_rows_for_update',
    });
    return ok(row.rows[0], type === 'soft' ? `软预留创建成功，${ttlMinutes} 分钟后自动释放` : '硬预留创建成功');
  });
}

/** 取消释放预留。 */
export async function cancel(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const idemKey = extractIdempotencyKey(ctx.req);
  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'reservation',
      action: 'cancel',
      idempotencyKey: idemKey || null,
      requestHash: requestHash(body),
    }), async (tx, scope) => {
      const r = await tx.query(
        `SELECT * FROM "reservations" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const row = r.rows[0];
      if (!row) throw Object.assign(new Error('未找到该预留或已释放'), { status: 404 });
      await tx.query(
        `UPDATE "reservations" SET "removed" = true, "updated" = now() WHERE "_id" = $1`,
        [id]
      );
      await releaseWithAudit(tx, tenant, id, 'cancelled', String(body.reason || '手动释放'), ctx.admin._id);
      await scope.recordExecution('INV-01', {
        op: 'cancel', product: row.product, warehouse: row.warehouse, quantity: row.quantity, type: row.type,
      });
      return ok(null, `预留已释放（商品 ${row.product}，数量 ${row.quantity}）`);
    });
  } catch (err: any) {
    return fail(err.message || '释放失败', err.status || 500);
  }
}

/** 幂等释放预留（CAP-GAP-008 allocation.release_reservation）：reservation/release/:id。
 *  跨租户或不存在 → 404『未找到该预留』（不向调用方泄露他租资源存在性，EXP-CAP-014-A1）；
 *  同租户已释放 → 200 幂等提示；活跃 → 内核事务释放并写审计与 INV-01 执行证据。 */
export async function release(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const idemKey = extractIdempotencyKey(ctx.req);
  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'reservation',
      action: 'release',
      idempotencyKey: idemKey || null,
      requestHash: requestHash(body),
    }), async (tx, scope) => {
      // 先按租户查行存在性：跨租户与不存在同样 404，不泄露他租资源
      const exists = await tx.query(
        `SELECT "_id" FROM "reservations" WHERE "_id" = $1 AND "tenant_id" = $2 LIMIT 1`,
        [id, tenant]
      );
      if ((exists.rowCount ?? 0) === 0) throw Object.assign(new Error('未找到该预留'), { status: 404 });
      const released = await releaseInTx(tx, tenant, id, 'cancelled', String(body.reason || '手动释放'), ctx.admin._id);
      if (released) {
        const row = await tx.query(`SELECT "product","warehouse","quantity","type" FROM "reservations" WHERE "_id" = $1`, [id]);
        await scope.recordExecution('INV-01', {
          op: 'release', product: row.rows[0]?.product, warehouse: row.rows[0]?.warehouse,
          quantity: row.rows[0]?.quantity, type: row.rows[0]?.type,
        });
      }
      return ok(null, released ? '预留已释放' : '该预留已释放或不存在，无需重复操作');
    });
  } catch (err: any) {
    return fail(err.message || '释放失败', err.status || 500);
  }
}

/** 活跃预留列表（读取时自动释放过期软预留）。 */
export async function list(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  try {
    const rows = await withTransaction(async (tx) => {
      await expireSoft(tx, tenant);
      return tx.query(
        `SELECT r.*, p."name" AS "productName", w."name" AS "warehouseName"
         FROM "reservations" r
         LEFT JOIN "products" p ON p."_id" = r."product" AND p."tenant_id" = r."tenant_id"
         LEFT JOIN "warehouses" w ON w."_id" = r."warehouse" AND w."tenant_id" = r."tenant_id"
         WHERE r."removed" = false AND r."tenant_id" = $1
           AND (r."type" = 'hard' OR r."expiresAt" IS NULL OR r."expiresAt" > now())
         ORDER BY r."created" DESC`,
        [tenant]
      );
    });
    return ok(rows.rows, '预留列表获取成功');
  } catch (err: any) {
    return fail(err.message || '预留列表获取失败', err.status || 500);
  }
}

/**
 * 出库消耗预留（FIFO 按 created 扣减；quantity 不足时抛错）。
 * 供销售出库等接入：出库前先消耗对应预留，预留扣完自动释放。
 * 注意：tx 需为事务句柄；调用方负责整体事务。
 */
export async function consumeInTx(tx: any, tenant: string, product: string, warehouse: string, quantity: number): Promise<{ consumed: number; released: number }> {
  if (quantity <= 0) return { consumed: 0, released: 0 };
  const rows = await tx.query(
    `SELECT * FROM "reservations"
     WHERE "removed" = false AND "tenant_id" = $1 AND "product" = $2 AND "warehouse" = $3
       AND ("type" = 'hard' OR "expiresAt" IS NULL OR "expiresAt" > now())
     ORDER BY "created" ASC
     FOR UPDATE`,
    [tenant, product, warehouse]
  );
  let remaining = round4(quantity);
  let consumed = 0;
  let released = 0;
  for (const r of rows.rows) {
    if (remaining <= 0) break;
    const qty = Number(r.quantity) || 0;
    if (qty <= 0) {
      await tx.query(`UPDATE "reservations" SET "removed" = true, "updated" = now() WHERE "_id" = $1`, [r._id]);
      released++;
      continue;
    }
    if (qty <= remaining) {
      await tx.query(`UPDATE "reservations" SET "removed" = true, "updated" = now() WHERE "_id" = $1`, [r._id]);
      remaining = round4(remaining - qty);
      consumed++;
      released++;
    } else {
      await tx.query(`UPDATE "reservations" SET "quantity" = "quantity" - $2, "updated" = now() WHERE "_id" = $1`, [r._id, remaining]);
      consumed++;
      remaining = 0;
    }
  }
  if (round4(remaining) > 0) {
    throw Object.assign(new Error(`预留不足，无法消耗：还差 ${remaining}`), { status: 400 });
  }
  return { consumed, released };
}

/** 软预留确认转硬（CAP-GAP-010 allocation.reserve_soft + CAP-GAP-002 allocation.harden_reservation）：
 *  软预留 → 硬预留（去掉 TTL，长期占用）；转硬前校验库存充足（可用 − 其他活跃预留 ≥ 本预留数量）。 */
export async function convert(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  try {
    return await withTransaction(async (tx) => {
      await expireSoft(tx, tenant);
      const r = await tx.query(
        `SELECT * FROM "reservations" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const row = r.rows[0];
      if (!row) throw Object.assign(new Error('未找到该预留或已释放'), { status: 404 });
      if (row.type !== 'soft') throw Object.assign(new Error('仅软预留可转硬预留'), { status: 400 });
      // 库存充足校验（CAP-GAP-002 allocation.harden_reservation）：转硬前校验可用量
      // （聚合可用 − 本预留之外的其他活跃预留）≥ 本预留数量，否则拒绝
      // 预留互斥：锁可预留库存流水行后再算聚合可用，与 create/convert 并发互斥（M1-A）
      await lockReservableStock(tx, tenant, row.product, row.warehouse);
      const availRow = await tx.query(
        `SELECT COALESCE(SUM(CASE WHEN i."type" = 'in' THEN i.quantity ELSE -i.quantity END),0)::numeric(18,4) AS available
         FROM "inventories" i
         WHERE i."removed" = false AND i."tenant_id" = $1 AND i."product" = $2 AND i."warehouse" = $3
           AND (i."qcStatus" IS NULL OR i."qcStatus" = 'passed')`,
        [tenant, row.product, row.warehouse]
      );
      const available = Number(availRow.rows[0]?.available) || 0;
      const othersRow = await tx.query(
        `SELECT COALESCE(SUM("quantity"),0)::numeric(18,4) AS reserved
         FROM "reservations"
         WHERE "removed" = false AND "tenant_id" = $1 AND "product" = $2 AND "warehouse" = $3 AND "_id" <> $4`,
        [tenant, row.product, row.warehouse, id]
      );
      const othersReserved = Number(othersRow.rows[0]?.reserved) || 0;
      const free = round4(available - othersReserved);
      if (free < Number(row.quantity) - 0.0001) {
        throw Object.assign(
          new Error(`库存不足，无法转硬预留：可用 ${free}，本预留 ${row.quantity}（商品 ${row.product}，仓 ${row.warehouse}）`),
          { status: 400 }
        );
      }
      await tx.query(
        `UPDATE "reservations" SET "type" = 'hard', "expiresAt" = NULL, "updated" = now() WHERE "_id" = $1`,
        [id]
      );
      const updated = await tx.query(`SELECT * FROM "reservations" WHERE "_id" = $1`, [id]);
      return ok(updated.rows[0], '软预留已确认转硬预留（长期占用）');
    });
  } catch (err: any) {
    return fail(err.message || '转硬失败', err.status || 500);
  }
}

/** 手动触发释放过期软预留（CAP-GAP-007 allocation.release_expired）。 */
export async function expire(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  try {
    const released = await withTransaction(async (tx) => expireSoft(tx, tenant));
    return ok({ released }, released > 0 ? `已释放 ${released} 条过期软预留` : '无过期软预留');
  } catch (err: any) {
    return fail(err.message || '释放失败', err.status || 500);
  }
}

/** 预留释放审计列表（CAP-GAP-007）。 */
export async function audits(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const rows = await query(
    `SELECT a.*, r."product" AS "reservationProduct"
     FROM "reservationaudits" a
     LEFT JOIN "reservations" r ON r."_id" = a."reservation" AND r."tenant_id" = a."tenant_id"
     WHERE a."removed" = false AND a."tenant_id" = $1
     ORDER BY a."releasedAt" DESC
     LIMIT 100`,
    [tenant]
  );
  return ok(rows, '释放审计获取成功');
}
