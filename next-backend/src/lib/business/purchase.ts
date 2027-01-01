/**
 * 采购业务逻辑（原生 pg + 事务）。
 *
 * 流程（2026-11-19 调整）：创建(pending/待审) → 审核(approved) → 收货(入库+应付生效)。
 * 入库、移动加权平均成本、应付出账统一在 receive 阶段完成，避免「创建即入库」跳过审核控制点。
 *
 * 修复旧版缺陷：回滚时同步回滚成本价，移动加权平均在单条 UPDATE 内原子完成。
 */
import { NextResponse } from 'next/server';
import { query, queryOne, execute, withTransaction } from '@/lib/db/pool';
import { allocateNumber } from '@/lib/db/counter';
import { genId, round2, round4 } from '@/lib/db/num';
import { lockActiveProductsForReference } from './productReferenceLock';
import { resolveTenant } from '@/lib/db/tenant';
import { resolveDocumentCurrency } from '@/lib/db/currency';
import { ok, fail, notFound } from '@/lib/http/response';
import { json, pageParams, qs } from '@/lib/http/req';
import type { Ctx } from '@/lib/http/crudHandler';
import { checkSod } from '@/lib/security/sod';
import { runBusinessTransaction, buildBusinessTxMeta } from '@/lib/business-integrity/transaction';
import { BusinessIntegrityError } from '@/lib/business-integrity/types';
import { postJournalEntry, ACCOUNTS } from '@/lib/business-integrity/domain-invariants/finance';

interface Item {
  product?: string;
  barcode?: string;
  quantity: number;
  costPrice: number;
}

export async function create(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const { supplier, items, date, note, expectedDate, leadDays } = body;
  if (!supplier) return fail('请选择供货商');
  if (!items || !Array.isArray(items) || items.length === 0) return fail('采购明细不能为空');
  // 提前期（CAP-GAP-016）：leadDays 为非负整数；expectedDate 可选（ISO 日期字符串）
  const leadDaysNum = Number(leadDays ?? 0);
  if (leadDaysNum < 0 || !Number.isInteger(leadDaysNum)) return fail('提前期 leadDays 必须为非负整数', 400);
  const expectedDateVal = expectedDate ? new Date(expectedDate) : null;
  if (expectedDate && Number.isNaN(expectedDateVal.getTime())) return fail('期望到货日 expectedDate 格式无效', 400);

  // 供货商存在性校验：与销售单客户校验一致，避免悬挂引用
  const supplierRow = await queryOne(
    `SELECT "_id" FROM "suppliers" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
    [supplier, tenant]
  );
  if (!supplierRow) return fail('供货商不存在或已删除', 400);

  const prepared: any[] = [];
  const failures: { row: number; barcode: string; reason: string }[] = [];

  for (let i = 0; i < items.length; i++) {
    const it = items[i] || ({} as Item);
    const quantity = round4(Number(it.quantity));
    const costPrice = Number(it.costPrice);
    if (!quantity || quantity <= 0) { failures.push({ row: i + 1, barcode: it.barcode || '', reason: '数量无效' }); continue; }
    if (Number.isNaN(costPrice) || costPrice < 0) { failures.push({ row: i + 1, barcode: it.barcode || '', reason: '进价无效' }); continue; }

    let product: any = null;
    if (it.product) product = await queryOne(
      `SELECT * FROM "products" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
      [it.product, tenant]
    );
    if (!product && it.barcode) product = await queryOne(
      `SELECT * FROM "products" WHERE "barcode" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
      [it.barcode, tenant]
    );
    if (!product) { failures.push({ row: i + 1, barcode: it.barcode || '', reason: '未找到商品' }); continue; }

    prepared.push({ productId: product._id, barcode: product.barcode || '', name: product.name, quantity, costPrice, amount: round2(quantity * costPrice) });
  }

  if (failures.length) {
    return fail(failures.map((f) => `第${f.row}行 ${f.barcode || ''} ${f.reason}`).join('；'), 400, { failures });
  }

  const totalAmount = round2(prepared.reduce((s, p) => s + p.amount, 0));

  try {
    return await withTransaction(async (tx) => {
      // 引用锁定协议（L-1）引用侧：先 FOR SHARE 锁定供应商与商品再写入（与 product.remove/supplier.remove 的 FOR UPDATE 互斥）
      const supLock = await tx.query(
        `SELECT "_id" FROM "suppliers" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR SHARE`,
        [supplier, tenant]
      );
      if (!supLock.rows.length) return fail('供货商不存在或已删除', 400);
      const missingProducts = await lockActiveProductsForReference(tx, tenant, prepared.map((p) => p.productId));
      if (missingProducts.length) {
        return fail(`商品不存在或已删除，无法引用：${missingProducts.join('、')}`, 400);
      }
      const last = await tx.query(
        `SELECT "number" FROM "purchases" WHERE "tenant_id" = $1 ORDER BY "number" DESC NULLS LAST LIMIT 1`,
        [tenant]
      );
      const number = await allocateNumber('purchase', Number(last.rows[0]?.number) || 0);

      // 创建只落单据，不动库存：入库推迟到「收货」环节，保证审核是真实控制点
      for (const p of prepared) {
        const cur = await tx.query(
          `SELECT "costPrice" FROM "products" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2`,
          [p.productId, tenant]
        );
        if (!cur.rows.length) throw Object.assign(new Error(`商品「${p.name}」不存在或已删除`), { status: 400 });
        p._oldCost = Number(cur.rows[0].costPrice) || 0;
      }

      const purchaseId = genId();
      const docCurrency = await resolveDocumentCurrency(body, tenant);
      const itemsJson = prepared.map((p) => ({
        product: p.productId, barcode: p.barcode, name: p.name, quantity: p.quantity, costPrice: p.costPrice, amount: p.amount,
      }));
      await tx.query(
        `INSERT INTO "purchases"
         ("_id","removed","tenant_id","number","createdBy","supplier","date","items","totalAmount","paidAmount","returnedAmount","payments","payableStatus","status","auditStatus","expectedDate","leadDays","note","currency","exchangeRate","updated","created")
         VALUES ($1,false,$2,$3,$4,$5,$6,$7::jsonb,$8,0,0,'[]'::jsonb,'open',$9,'pending',$10,$11,$12,$13,$14,now(),now())`,
        [purchaseId, tenant, number, ctx.admin._id, supplier, date ? new Date(date) : new Date(), JSON.stringify(itemsJson), totalAmount,
         body.asRequisition ? 'requisition' : 'pending', expectedDateVal, leadDaysNum, note?.trim() || null, docCurrency.currency, docCurrency.exchangeRate]
      );

      const created = await tx.query(
        `SELECT * FROM "purchases" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [purchaseId, tenant]
      );
      return ok(created.rows[0], `采购单创建成功，合计 ${totalAmount}，待审核通过后收货入库`);
    });
  } catch (err: any) {
    return fail(err.message || '创建采购入库单失败', err.status || 500);
  }
}

export async function remove(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  try {
    return await withTransaction(async (tx) => {
      const purchase = await tx.query(
        `SELECT * FROM "purchases" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const row = purchase.rows[0];
      if (!row) throw Object.assign(new Error('未找到该采购单'), { status: 404 });
      if (Number(row.paidAmount) > 0) {
        throw Object.assign(new Error(`该采购单已付款 ${row.paidAmount} 元，不能删除。请先冲销付款后再作废。`), { status: 400 });
      }
      await tx.query(
        `UPDATE "purchases" SET "removed" = true, "status" = 'cancelled', "updated" = now()
         WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2`,
        [id, tenant]
      );

      // 只有「已收货」的单据才动过库存，未收货（待审/待收货）直接作废即可
      const received = row.status === 'received';
      if (received) {
        const flows = await tx.query(
          `SELECT * FROM "inventories"
           WHERE "removed" = false AND "sourceType" = 'purchase' AND "sourceId" = $1 AND "tenant_id" = $2`,
          [id, tenant]
        );
        if (flows.rows.length) {
          for (const f of flows.rows) {
            // 同步回滚库存与移动加权成本：新成本 =（原库存成本 − 本次入库成本）/（原库存 − 本次数量）
            const fqty = Number(f.quantity) || 0;
            const fcost = Number(f.unitCost) || 0;
            const upd = await tx.query(
              `UPDATE "products" SET
                 "costPrice" = CASE
                   WHEN COALESCE("stock",0) - $2 > 0
                     THEN GREATEST(0, (COALESCE("stock",0)*COALESCE("costPrice",0) - $2*$3) / (COALESCE("stock",0) - $2))
                   ELSE "costPrice"
                 END,
                 "stock" = COALESCE("stock",0) - $2,
                 "updated" = now()
               WHERE "_id" = $1 AND "tenant_id" = $4 AND COALESCE("stock",0) >= $2`,
              [f.product, fqty, fcost, tenant]
            );
            if ((upd.rowCount ?? 0) === 0) {
              throw Object.assign(new Error('商品库存不足，无法回滚该采购单入库，请先处理相关出库/退货'), { status: 400 });
            }
          }
          await tx.query(
            `UPDATE "inventories" SET "removed" = true
             WHERE "sourceType" = 'purchase' AND "sourceId" = $1 AND "tenant_id" = $2`,
            [id, tenant]
          );
        } else {
          for (const it of row.items || []) {
            const pid = typeof it.product === 'object' && it.product ? String(it.product._id || '') : String(it.product || '');
            if (!pid) continue;
            const qty = Number(it.quantity) || 0;
            const cost = Number(it.costPrice) || 0;
            const upd = await tx.query(
              `UPDATE "products" SET
                 "costPrice" = CASE
                   WHEN COALESCE("stock",0) - $2 > 0
                     THEN GREATEST(0, (COALESCE("stock",0)*COALESCE("costPrice",0) - $2*$3) / (COALESCE("stock",0) - $2))
                   ELSE "costPrice"
                 END,
                 "stock" = COALESCE("stock",0) - $2,
                 "updated" = now()
               WHERE "_id" = $1 AND "tenant_id" = $4 AND COALESCE("stock",0) >= $2`,
              [pid, qty, cost, tenant]
            );
            if ((upd.rowCount ?? 0) === 0) {
              throw Object.assign(new Error('商品库存不足，无法回滚该采购单入库，请先处理相关出库/退货'), { status: 400 });
            }
          }
        }
      }
      return ok(null, received ? '采购单已删除，库存已回滚' : '采购单已作废（未入库，无库存变动）');
    });
  } catch (err: any) {
    return fail(err.message || '删除失败', err.status || 500);
  }
}

export async function audit(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const status = body.status === 'rejected' ? 'rejected' : 'approved';
  try {
    return await withTransaction(async (tx) => {
      // 行锁 + 事务：审核状态与收货/作废属同一状态机，必须原子。
      // 历史实现是「事务外 SELECT 校验 → 裸 UPDATE」，并发下会出现审核与收货互相覆盖。
      const r = await tx.query(
        `SELECT * FROM "purchases" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const row0 = r.rows[0];
      if (!row0) throw Object.assign(new Error('未找到该采购单'), { status: 404 });
      if (row0.status === 'received') throw Object.assign(new Error('已收货的采购单不能再审核'), { status: 400 });
      if (row0.status === 'cancelled') throw Object.assign(new Error('已作废的采购单不能再审核'), { status: 400 });
      if (row0.auditStatus === status) return ok(row0, '该采购单已是此审核状态，无需重复操作');
      // 与销售价格审核同口径：非 owner 不能审核自己创建的单据（SoD 注册表统一强制，CAP-GAP-026）
      checkSod(ctx.admin, 'purchase.audit', row0.createdBy);
      await tx.query(
        `UPDATE "purchases" SET "auditStatus" = $2::varchar, "reviewedBy" = $3, "reviewedAt" = now(), "reviewNote" = $4,
           "status" = CASE WHEN $2::text = 'rejected' THEN 'cancelled' ELSE "status" END,
           "updated" = now()
         WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $5`,
        [id, status, ctx.admin._id, body.note || null, tenant]
      );
      const row = (await tx.query(
        `SELECT * FROM "purchases" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [id, tenant]
      )).rows[0];
      return ok(row, status === 'approved' ? '审核通过，待收货入库' : '已驳回，单据作废');
    });
  } catch (err: any) {
    return fail(err.message || '审核失败', err.status || 500);
  }
}

/** 采购订单下达（CAP-GAP-017 purchase.create_order）：approved → ordered 下达动作。
 *  申请单/待审订单审核通过后，由授权人下达为采购订单（status='ordered'），收货前置。 */
export async function place(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  try {
    return await withTransaction(async (tx) => {
      const r = await tx.query(
        `SELECT * FROM "purchases" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const row0 = r.rows[0];
      if (!row0) throw Object.assign(new Error('未找到该采购单'), { status: 404 });
      if (row0.status === 'ordered') return ok(row0, '该采购单已下达，无需重复操作');
      if (row0.status === 'received') throw Object.assign(new Error('已收货的采购单无需下达'), { status: 400 });
      if (row0.status === 'cancelled') throw Object.assign(new Error('已作废的采购单不能下达'), { status: 400 });
      if ((row0.auditStatus || 'pending') !== 'approved') {
        throw Object.assign(new Error('采购单未通过审核，不能下达'), { status: 400 });
      }
      await tx.query(
        `UPDATE "purchases" SET "status" = 'ordered', "orderedBy" = $2, "orderedAt" = now(), "updated" = now()
         WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $3`,
        [id, ctx.admin._id, tenant]
      );
      const row = (await tx.query(
        `SELECT * FROM "purchases" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [id, tenant]
      )).rows[0];
      return ok(row, '采购订单已下达，可执行收货入库');
    });
  } catch (err: any) {
    return fail(err.message || '下达失败', err.status || 500);
  }
}

export async function receive(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'purchase',
      action: `receive:${id}`,
    }), async (tx, scope) => {
      const r = await tx.query(
        `SELECT * FROM "purchases" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const row = r.rows[0];
      if (!row) throw Object.assign(new Error('未找到该采购单'), { status: 404 });
      if (row.status === 'received') return ok(row, '该采购单已收货，无需重复操作');
      if (row.status === 'cancelled') throw Object.assign(new Error('已作废的采购单不能收货'), { status: 400 });
      if ((row.auditStatus || 'pending') !== 'approved') {
        // WF-01 审核门禁：未审核通过不得收货（B-064 板块二：拒绝计入内核违规审计）
        throw new BusinessIntegrityError('采购单尚未审核通过，不能收货入库', { status: 400, invariantCode: 'WF-01' });
      }

      // 提前期守卫（CAP-GAP-016 purchase.check_lead_time）：期望到货日 = 下单日 + leadDays，
      // 早于期望到货日的收货被拒绝并写审计（expectedDate 为空或 leadDays=0 不守卫，兼容存量）
      const expectedAt = row.expectedDate ? new Date(row.expectedDate) : null;
      const leadDays = Number(row.leadDays) || 0;
      if (expectedAt && !Number.isNaN(expectedAt.getTime())) {
        const expectedDate = new Date(expectedAt);
        expectedDate.setDate(expectedDate.getDate() + leadDays);
        if (new Date() < expectedDate) {
          throw Object.assign(
            new Error(`提前收货被拒绝：期望到货日为 ${expectedAt.toISOString().slice(0, 10)}（下单日 + ${leadDays} 天提前期），当前尚未到期`),
            { status: 400, earlyReceipt: true, expectedDate: expectedAt.toISOString(), leadDays }
          );
        }
      }

      // 收货：原子入库 + 移动加权平均成本（仓维度：缺省默认仓，保持旧行为）
      const wh = String(ctx.req.nextUrl.searchParams.get('warehouse') || 'default').trim() || 'default';
      for (const it of row.items || []) {
        const qty = Number(it.quantity) || 0;
        if (!it.product || qty <= 0) continue;
        scope.trackProduct(it.product);
        if (wh !== 'default') {
          const whRow = await tx.query(
            `SELECT 1 FROM "warehouses" WHERE "_id" = $1 AND "tenant_id" = $2 AND "removed" = false LIMIT 1`,
            [wh, tenant]
          );
          if (!whRow.rows.length) throw Object.assign(new Error(`仓库不存在：${wh}`), { status: 404 });
        }
        const upd = await tx.query(
          `UPDATE "products" SET
             "costPrice" = CASE
               WHEN COALESCE("stock",0) > 0
                 THEN (COALESCE("stock",0)*COALESCE("costPrice",0) + $2::numeric*$3::numeric) / (COALESCE("stock",0) + $2::numeric)
               ELSE $3::numeric
             END,
             "stock" = COALESCE("stock",0) + $2::numeric,
             "defaultWarehouse" = CASE WHEN $4 = 'default' THEN COALESCE("defaultWarehouse",'default') ELSE "defaultWarehouse" END,
             "updated" = now()
           WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $5`,
          [it.product, qty, Number(it.costPrice) || 0, wh, tenant]
        );
        // 历史实现不校验 rowCount：商品被软删或 ID 失效时仍继续写库存流水，
        // 产生「有流水、无库存」的孤儿记录。这里直接让整单收货失败回滚。
        if ((upd.rowCount ?? 0) === 0) {
          throw Object.assign(
            new Error(`商品不存在或已删除，无法入库：${it.product}`),
            { status: 409 }
          );
        }
        await tx.query(
          `INSERT INTO "inventories"
           ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","sourceType","sourceId","sourceNumber","unitCost","date","note","qcStatus","updated","created")
           VALUES ($1,false,$2,$3,$4,'in',$5,$6,'purchase',$7,$8,$9,$10,$11,'pending',now(),now())`,
          [genId(), tenant, ctx.admin._id, it.product, qty, wh, id, row.number, Number(it.costPrice) || 0, row.date ? new Date(row.date) : new Date(), `采购入库单:${id}`]
        );
        // QC 待检（CAP-GAP-019）：来料检验通过（passed）后转可用，拒收（failed）不可用
        // 批次成本入账（CAP-GAP-005）：每明细行一个批次，FIFO 扣减依据
        await tx.query(
          `INSERT INTO "batchcosts"
             ("_id","removed","tenant_id","product","warehouse","batch","unitCost","quantity","remaining","sourceType","sourceId","date","createdBy","updated","created")
             VALUES ($1,false,$2,$3,$4,$5,$6,$7,$7,'purchase',$8,$9,$10,now(),now())`,
          [genId(), tenant, it.product, wh, `采购-${id}-${it.product.slice(-6)}`, Number(it.costPrice) || 0, qty, id, row.date ? new Date(row.date) : new Date(), ctx.admin._id]
        );
      }

      await tx.query(
        `UPDATE "purchases" SET "status" = 'received', "receivedBy" = $2, "receivedAt" = now(),
           "receiveNote" = $3, "payableStatus" = 'open', "updated" = now()
         WHERE "_id" = $1 AND "tenant_id" = $4`,
        [id, ctx.admin._id, ctx.req.nextUrl.searchParams.get('note') || null, tenant]
      );

      // 采购入库过账复式凭证（FIN-01）：借 库存商品 / 贷 应付账款（B-064 板块二）
      const total = round2(Number(row.totalAmount) || 0);
      if (total > 0) {
        const voucherId = await postJournalEntry(tx, {
          tenantId: tenant,
          sourceType: 'purchase',
          sourceId: id,
          date: row.date ? new Date(row.date) : new Date(),
          lines: [
            { accountCode: ACCOUNTS.INVENTORY.code, accountName: ACCOUNTS.INVENTORY.name, debit: total, memo: `采购入库 #${row.number || id}` },
            { accountCode: ACCOUNTS.AP.code, accountName: ACCOUNTS.AP.name, credit: total, memo: '确认应付账款' },
          ],
          memo: `采购入库凭证 #${row.number || id}`,
          createdBy: ctx.admin._id,
        });
        scope.trackVoucher(voucherId);
      }

      // 执行证据（bi_execution_log）：审核门禁 / 采购一致性与数量校验 / 单据状态流转 / 凭证平衡
      await scope.recordExecution('WF-01', { purchaseId: id, number: row.number || null, guard: 'receive_requires_approved_audit' });
      await scope.recordExecution('PUR-01', { purchaseId: id, number: row.number || null, items: (row.items || []).length });
      await scope.recordExecution('DOC-01', { purchaseId: id, from: String(row.status || 'approved'), to: 'received' });
      if (total > 0) {
        await scope.recordExecution('FIN-01', { purchaseId: id, number: row.number || null, voucherBalanced: true });
      }

      const updated = await tx.query(
        `SELECT * FROM "purchases" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [id, tenant]
      );
      return ok(updated.rows[0], '已确认收货，库存已入库、应付已生成');
    });
  } catch (err: any) {
    // 提前收货拒绝审计（CAP-GAP-016）：事务已回滚，用新连接写审计确保留痕
    if (err.earlyReceipt) {
      try {
        await execute(
          `INSERT INTO "purchaseleadaudits" ("_id","removed","tenant_id","purchase","expectedDate","leadDays","reason","createdBy","updated","created")
           VALUES ($1,false,$2,$3,$4,$5,$6,$7,now(),now())`,
          [genId(), tenant, id, err.expectedDate || null, err.leadDays || 0, err.message || '提前收货被拒绝', ctx.admin._id]
        );
      } catch { /* 审计写入失败不覆盖主错误 */ }
    }
    return fail(err.message || '收货失败', err.status || 500);
  }
}

export async function payables(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const rows = await query(
    `SELECT p.*, s."name" AS "supplierName"
     FROM "purchases" p
     LEFT JOIN "suppliers" s ON s."_id" = p."supplier" AND s."tenant_id" = p."tenant_id"
     WHERE p."removed" = false AND p."status" = 'received' AND p."tenant_id" = $1
       AND COALESCE(p."totalAmount",0) - COALESCE(p."returnedAmount",0) - COALESCE(p."paidAmount",0) > 0.005
     ORDER BY p."date" DESC`,
    [tenant]
  );
  return ok(rows);
}

export async function replenish(ctx: Ctx): Promise<NextResponse> {
  const days = Math.max(1, Math.min(365, Number(qs(ctx.req).days) || 30));
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const rows = await query(
    `SELECT p.*, s."name" AS "supplierName",
            COALESCE((
              SELECT SUM((it->>'quantity')::numeric)
              FROM "sales" sa, jsonb_array_elements(COALESCE(sa."items",'[]'::jsonb)) it
              WHERE sa."removed" = false AND sa."status" <> 'cancelled' AND sa."tenant_id" = $2
                AND sa."date" >= (now() - ($1::text || ' days')::interval)
                AND (CASE WHEN jsonb_typeof(it->'product') = 'object'
                          THEN it->'product'->>'_id' ELSE it->>'product' END) = p."_id"::text
            ), 0)::numeric AS "soldLastDays"
     FROM "products" p
     LEFT JOIN "suppliers" s ON s."_id" = p."supplier" AND s."tenant_id" = p."tenant_id"
     WHERE p."removed" = false AND p."tenant_id" = $2
       AND COALESCE(p."minStock",0) > 0
       AND COALESCE(p."stock",0) <= COALESCE(p."minStock",0)
     ORDER BY (COALESCE(p."minStock",0) - COALESCE(p."stock",0)) DESC, COALESCE(p."stock",0) ASC`,
    [String(days), tenant]
  );
  return ok(rows, 'ok', { summary: { days } });
}

/**
 * 供应商往来余额：应付（已收货未付）、预付（无单据零散付款）、应退（付超部分）。
 * 只做聚合读取，不改任何单据状态。
 */
export async function ledger(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const rows = await query(
    `SELECT s."_id" AS "supplierId", s."name" AS "supplierName",
            COALESCE((
              SELECT SUM(p."totalAmount" - p."returnedAmount" - p."paidAmount")
              FROM "purchases" p
              WHERE p."supplier" = s."_id" AND p."removed" = false AND p."tenant_id" = $1
                AND p."status" = 'received'
                AND p."totalAmount" - p."returnedAmount" - p."paidAmount" > 0.005
            ), 0)::numeric AS "payable",
            COALESCE((
              SELECT SUM(p."paidAmount" - GREATEST(p."totalAmount" - p."returnedAmount", 0))
              FROM "purchases" p
              WHERE p."supplier" = s."_id" AND p."removed" = false AND p."tenant_id" = $1
                AND p."status" = 'received'
                AND p."paidAmount" > GREATEST(p."totalAmount" - p."returnedAmount", 0) + 0.005
            ), 0)::numeric AS "refundDue",
            COALESCE((
              SELECT SUM(po."amount") FROM "paymentouts" po
              WHERE po."supplier" = s."_id" AND po."removed" = false AND po."tenant_id" = $1 AND po."purchase" IS NULL
            ), 0)::numeric AS "advance"
     FROM "suppliers" s
     WHERE s."removed" = false AND s."tenant_id" = $1
     ORDER BY s."name"`,
    [tenant]
  );
  const items = (rows as any[]).map((r) => {
    const payable = round2(Number(r.payable));
    const advance = round2(Number(r.advance));
    const refundDue = round2(Number(r.refundDue));
    return {
      supplierId: r.supplierId,
      supplierName: r.supplierName,
      payable,
      advance,
      refundDue,
      // 供应商往来净额：正数=我方应付，负数=我方多付（预付/应退）
      net: round2(payable - advance - refundDue),
    };
  });
  return ok(items);
}

export async function analytics(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const rows = await query(
    `SELECT p."totalAmount", p."date", p."status", p."auditStatus", p."paidAmount", p."returnedAmount",
            p."_id", p."number", p."supplier", s."name" AS "supplierName"
     FROM "purchases" p
     LEFT JOIN "suppliers" s ON s."_id" = p."supplier" AND s."tenant_id" = p."tenant_id"
     WHERE p."removed" = false AND p."status" <> 'cancelled' AND p."tenant_id" = $1
     ORDER BY p."date" DESC`,
    [tenant]
  );
  const total = round2(rows.reduce((s, r) => s + Number(r.totalAmount), 0));
  const received = rows.filter((r) => r.status === 'received');
  const receivedTotal = round2(received.reduce((s, r) => s + Number(r.totalAmount), 0));
  return ok({
    count: rows.length,
    total,
    receivedCount: received.length,
    receivedTotal,
    /** 明细列表：前端表格与供应商占比都读这个字段 */
    purchases: rows,
  });
}

export async function detail(ctx: Ctx): Promise<NextResponse> {
  const params = qs(ctx.req);
  const supplier = params.supplier;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const values: any[] = [tenant];
  let where = `p."removed" = false AND p."status" <> 'cancelled' AND p."tenant_id" = $1`;
  if (supplier) {
    values.push(supplier);
    where += ` AND p."supplier" = $${values.length}`;
  }
  const rows = await query(
    `SELECT p."_id" AS "purchaseId", p."number", p."date", p."status", p."supplier",
            CASE WHEN jsonb_typeof(it->'product') = 'object' THEN it->'product'->>'_id' ELSE it->>'product' END AS "productId",
            COALESCE(pr."name", it->>'name', it->'product'->>'name') AS "productName",
            (it->>'quantity')::numeric AS "quantity",
            (it->>'costPrice')::numeric AS "costPrice",
            (it->>'amount')::numeric AS "amount",
            COALESCE(pr."barcode", it->>'barcode', it->'product'->>'barcode') AS "barcode"
     FROM "purchases" p
     CROSS JOIN LATERAL jsonb_array_elements(COALESCE(p."items",'[]'::jsonb)) it
     LEFT JOIN "products" pr ON pr."_id" = CASE WHEN jsonb_typeof(it->'product') = 'object' THEN it->'product'->>'_id' ELSE it->>'product' END
       AND pr."removed" = false AND pr."tenant_id" = p."tenant_id"
     WHERE ${where}
     ORDER BY p."date" DESC, p."number" DESC`,
    values
  );
  const flat = (rows as any[]).map((r) => ({
    ...r,
    product: { _id: r.productId, name: r.productName },
    purchase: { _id: r.purchaseId, number: r.number },
    amount: r.amount ?? round2(Number(r.quantity || 0) * Number(r.costPrice || 0)),
  }));
  return ok(flat);
}
