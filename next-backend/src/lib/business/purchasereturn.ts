/**
 * 采购退货业务逻辑（原生 pg + 事务）。
 * 修复旧版缺陷：returnedAmount 用原子累加而非"先读后写"覆盖，避免并发丢失。
 */
import { NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db/pool';
import { allocateNumber } from '@/lib/db/counter';
import { genId, round2 } from '@/lib/db/num';
import { resolveTenant } from '@/lib/db/tenant';
import { availableQty } from './inventory';
import { ok, fail } from '@/lib/http/response';
import { json, qs } from '@/lib/http/req';
import { runBusinessTransaction, buildBusinessTxMeta } from '@/lib/business-integrity/transaction';
import { BusinessIntegrityError } from '@/lib/business-integrity/types';
import { postJournalEntry, postReversalVoucher, ACCOUNTS } from '@/lib/business-integrity/domain-invariants/finance';
import type { Ctx } from '@/lib/http/crudHandler';

/** 兼容历史单：items.product 可能是 id 字符串，也可能嵌入了商品对象 */
const productIdOf = (it: any): string => {
  const v = it?.product;
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') return String(v._id || v.id || '');
  return String(it?.productId || '');
};
const PRODUCT_ID_SQL = `CASE WHEN jsonb_typeof(it->'product') = 'object' THEN it->'product'->>'_id' ELSE it->>'product' END`;

/** 退货单列表：带供应商名、关联采购单号、数量与明细行数 */
export async function list(ctx: Ctx): Promise<NextResponse> {
  const params = qs(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const page = Math.max(1, Number(params.page) || 1);
  const size = Math.min(100, Math.max(1, Number(params.items) || 10));
  const countRow = await queryOne<any>(
    `SELECT COUNT(*)::int AS "count", COALESCE(SUM("totalAmount"),0) AS "amount"
     FROM "purchasereturns" WHERE "removed" = false AND "tenant_id" = $1`,
    [tenant]
  );
  const rows = await query(
    `SELECT r."_id", r."number", r."date", r."totalAmount", r."note", r."items",
            r."supplier", s."name" AS "supplierName",
            r."purchase", p."number" AS "purchaseNumber"
     FROM "purchasereturns" r
     LEFT JOIN "suppliers" s ON s."_id" = r."supplier" AND s."tenant_id" = r."tenant_id"
     LEFT JOIN "purchases" p ON p."_id" = r."purchase" AND p."tenant_id" = r."tenant_id"
     WHERE r."removed" = false AND r."tenant_id" = $3
     ORDER BY r."date" DESC, r."created" DESC
     LIMIT $1 OFFSET $2`,
    [size, (page - 1) * size, tenant]
  );
  const flat = (rows as any[]).map((r) => {
    const items = Array.isArray(r.items) ? r.items : [];
    return {
      ...r,
      items,
      itemCount: items.length,
      totalQty: items.reduce((s: number, it: any) => s + (Number(it.quantity) || 0), 0),
    };
  });
  return ok(flat, 'ok', {
    pagination: { page, count: Number(countRow?.count) || 0, size },
    summary: { count: Number(countRow?.count) || 0, amount: Number(countRow?.amount) || 0 },
  });
}

/**
 * 某张已入库采购单的可退明细：已入库数量 / 已退数量 / 可退数量 / 采购加权进价。
 * 前端据此限制商品与数量，避免提交后才被后端拒绝。
 */
export async function eligible(ctx: Ctx): Promise<NextResponse> {
  const params = qs(ctx.req);
  const purchaseId = params.purchase;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  if (!purchaseId) return fail('请选择采购单', 400);
  const purchase = await queryOne<any>(
    `SELECT * FROM "purchases"
     WHERE "_id" = $1 AND "removed" = false AND "status" = 'received' AND "tenant_id" = $2 LIMIT 1`,
    [purchaseId, tenant]
  );
  if (!purchase) return fail('未找到已入库的采购单', 404);

  const purchased = new Map<string, { qty: number; amount: number; name: string; barcode: string }>();
  for (const it of purchase.items || []) {
    const id = productIdOf(it);
    if (!id) continue;
    const prev = purchased.get(id) || { qty: 0, amount: 0, name: it.name || '', barcode: it.barcode || '' };
    const qty = Number(it.quantity) || 0;
    const cost = Number(it.costPrice) || 0;
    purchased.set(id, { qty: prev.qty + qty, amount: prev.amount + qty * cost, name: prev.name || it.name || '', barcode: prev.barcode || it.barcode || '' });
  }

  const returnedRows = await query(
    `SELECT ${PRODUCT_ID_SQL} AS "productId", SUM((it->>'quantity')::numeric) AS "qty"
     FROM "purchasereturns" r
     CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r."items",'[]'::jsonb)) it
     WHERE r."purchase" = $1 AND r."removed" = false AND r."tenant_id" = $2
     GROUP BY ${PRODUCT_ID_SQL}`,
    [purchaseId, tenant]
  );
  const returnedQty = new Map<string, number>();
  for (const r of returnedRows as any[]) returnedQty.set(String(r.productId), Number(r.qty) || 0);

  const products = await query(
    `SELECT "_id", "name", "barcode" FROM "products"
     WHERE "_id" = ANY($1::text[]) AND "tenant_id" = $2`,
    [Array.from(purchased.keys()), tenant]
  );
  const productMap = new Map((products as any[]).map((p) => [String(p._id), p]));

  const items = Array.from(purchased.entries()).map(([productId, v]) => ({
    product: productId,
    name: productMap.get(productId)?.name || v.name || productId,
    barcode: productMap.get(productId)?.barcode || v.barcode || '',
    purchasedQty: round2(v.qty),
    returnedQty: round2(returnedQty.get(productId) || 0),
    remaining: round2(v.qty - (returnedQty.get(productId) || 0)),
    costPrice: v.qty > 0 ? round2(v.amount / v.qty) : 0,
  }));
  return ok({ purchase: { _id: purchase._id, number: purchase.number, supplier: purchase.supplier, date: purchase.date }, items });
}

export async function create(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const { supplier, items, date, note, purchase: purchaseId } = body;
  if (!supplier) return fail('请选择供货商');
  if (!purchaseId) return fail('采购退货必须关联一张已入库的采购单');
  if (!items || !Array.isArray(items) || items.length === 0) return fail('退货明细不能为空');

  const prepared: any[] = [];
  const failures: { row: number; barcode: string; reason: string }[] = [];

  for (let i = 0; i < items.length; i++) {
    const it = items[i] || {};
    const quantity = Math.round((Number(it.quantity) || 0) * 10000) / 10000;
    if (!quantity || quantity <= 0) { failures.push({ row: i + 1, barcode: it.barcode || '', reason: '数量无效' }); continue; }

    let product: any = null;
    const productId = productIdOf(it);
    if (productId) product = await queryOne(
      `SELECT * FROM "products" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
      [productId, tenant]
    );
    if (!product && it.barcode) product = await queryOne(
      `SELECT * FROM "products" WHERE "barcode" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
      [it.barcode, tenant]
    );
    if (!product) { failures.push({ row: i + 1, barcode: it.barcode || '', reason: '未找到商品' }); continue; }

    prepared.push({ productId: product._id, barcode: product.barcode || '', name: product.name, quantity, costPrice: 0, amount: 0 });
  }

  if (failures.length) {
    return fail(failures.map((f) => `第${f.row}行 ${f.barcode || ''} ${f.reason}`).join('；'), 400, { failures });
  }

  const docDate = date ? new Date(date) : new Date();
  if (Number.isNaN(docDate.getTime())) return fail('退货日期无效', 400);

  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'purchasereturn',
      action: 'create',
    }), async (tx, scope) => {
      // 必须关联已入库采购单：退货金额才能冲减该单应付，商品与数量也才有据可查
      const r = await tx.query(
        `SELECT * FROM "purchases"
         WHERE "_id" = $1 AND "removed" = false AND "status" = 'received' AND "tenant_id" = $2
         LIMIT 1 FOR UPDATE`,
        [purchaseId, tenant]
      );
      const linkedPurchase: any = r.rows[0];
      if (!linkedPurchase) throw Object.assign(new Error('未找到已入库的采购单，无法关联退货'), { status: 400 });
      // suppliers._id 等为 char(24) 定长，读出来可能带空格填充，比较前统一 trim
      if (String(linkedPurchase.supplier || '').trim() !== String(supplier || '').trim()) {
        throw Object.assign(new Error('退货供应商与采购单供应商不一致'), { status: 400 });
      }

      // 采购单内每个商品的入库数量与加权进价
      const purchasedQty = new Map<string, number>();
      const purchasedCost = new Map<string, { qty: number; amount: number }>();
      for (const it of linkedPurchase.items || []) {
        const id = productIdOf(it);
        if (!id) continue;
        const qty = Number(it.quantity) || 0;
        purchasedQty.set(id, (purchasedQty.get(id) || 0) + qty);
        const prev = purchasedCost.get(id) || { qty: 0, amount: 0 };
        purchasedCost.set(id, { qty: prev.qty + qty, amount: prev.amount + qty * (Number(it.costPrice) || 0) });
      }

      // 已退数量（含历史退货单）
      const returnedRows = await tx.query(
        `SELECT ${PRODUCT_ID_SQL} AS "productId", SUM((it->>'quantity')::numeric) AS "qty"
         FROM "purchasereturns" r
         CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r."items",'[]'::jsonb)) it
         WHERE r."purchase" = $1 AND r."removed" = false AND r."tenant_id" = $2
         GROUP BY ${PRODUCT_ID_SQL}`,
        [linkedPurchase._id, tenant]
      );
      const returnedQty = new Map<string, number>();
      for (const row of returnedRows.rows as any[]) returnedQty.set(String(row.productId), Number(row.qty) || 0);

      for (const p of prepared) {
        const bought = purchasedQty.get(String(p.productId));
        if (!bought) throw new BusinessIntegrityError(`商品「${p.name}」不在采购单 #${linkedPurchase.number} 中`, { status: 400, invariantCode: 'PUR-01' });
        const remaining = round2(bought - (returnedQty.get(String(p.productId)) || 0));
        if (p.quantity > remaining + 0.005) {
          throw new BusinessIntegrityError(`商品「${p.name}」可退数量仅 ${remaining}，本次 ${p.quantity}`, { status: 400, invariantCode: 'PUR-01' });
        }
        // 进价由采购单反算（同一商品多行按数量加权），不接受前端改价
        const c = purchasedCost.get(String(p.productId))!;
        p.costPrice = c.qty > 0 ? round2(c.amount / c.qty) : 0;
        p.amount = round2(p.quantity * p.costPrice);
      }

      const returnTotal = round2(prepared.reduce((s, p) => s + p.amount, 0));
      const alreadyReturned = round2(Number(linkedPurchase.returnedAmount));
      if (returnTotal > round2(Number(linkedPurchase.totalAmount)) - alreadyReturned + 0.005) {
        throw new BusinessIntegrityError(`退货金额超过采购单 #${linkedPurchase.number} 可退余额 ${round2(Number(linkedPurchase.totalAmount) - alreadyReturned)} 元`, { status: 400, invariantCode: 'PUR-01' });
      }

      const last = await tx.query(
        `SELECT "number" FROM "purchasereturns" WHERE "tenant_id" = $1 ORDER BY "number" DESC NULLS LAST LIMIT 1`,
        [tenant]
      );
      const number = await allocateNumber('purchaseReturn', Number(last.rows[0]?.number) || 0);

      // 原子扣减库存并回滚移动加权成本（仓维度：缺省默认仓，保持旧行为）
      const prWh = String(body.warehouse || 'default').trim() || 'default';
      for (const p of prepared) {
        scope.trackProduct(p.productId);
        if (prWh !== 'default') {
          const avail = await availableQty(tx, tenant, p.productId, prWh);
          if (avail < p.quantity) throw Object.assign(new Error(`商品「${p.name}」仓「${prWh}」库存不足，无法退货`), { status: 400 });
        }
        const r = await tx.query(
          `UPDATE "products" SET
             "costPrice" = CASE
               WHEN COALESCE("stock",0) - $2 > 0
                 THEN GREATEST(0, (COALESCE("stock",0)*COALESCE("costPrice",0) - $2*$3) / (COALESCE("stock",0) - $2))
               ELSE "costPrice"
             END,
             "stock" = COALESCE("stock",0) - $2,
             "updated" = now()
           WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $4 AND COALESCE("stock",0) >= $2`,
          [p.productId, p.quantity, p.costPrice, tenant]
        );
        if ((r.rowCount ?? 0) === 0) throw Object.assign(new Error(`商品「${p.name}」库存不足，无法退货`), { status: 400 });
      }

      const returnId = genId();
      const itemsJson = prepared.map((p) => ({
        product: p.productId, barcode: p.barcode, name: p.name, quantity: p.quantity, costPrice: p.costPrice, amount: p.amount,
      }));
      await tx.query(
        `INSERT INTO "purchasereturns"
         ("_id","removed","tenant_id","number","createdBy","supplier","purchase","date","items","totalAmount","note","updated","created")
         VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,now(),now())`,
        [returnId, tenant, number, ctx.admin._id, supplier, linkedPurchase._id, docDate, JSON.stringify(itemsJson), returnTotal, note?.trim() || null]
      );

      // 原子冲减采购单应付 returnedAmount
      if (linkedPurchase) {
        await tx.query(
          `UPDATE "purchases" SET "returnedAmount" = COALESCE("returnedAmount",0) + $2, "updated" = now()
           WHERE "_id" = $1 AND "tenant_id" = $3`,
          [linkedPurchase._id, returnTotal, tenant]
        );
        const p2 = (await tx.query(
          `SELECT * FROM "purchases" WHERE "_id" = $1 AND "tenant_id" = $2`,
          [linkedPurchase._id, tenant]
        )).rows[0];
        const paid = round2(Number(p2.paidAmount));
        const payableBase = round2(Number(p2.totalAmount) - Number(p2.returnedAmount));
        const payableStatus = paid >= payableBase - 0.005 ? 'settled' : paid > 0 ? 'partial' : 'open';
        await tx.query(
          `UPDATE "purchases" SET "payableStatus" = $2 WHERE "_id" = $1 AND "tenant_id" = $3`,
          [linkedPurchase._id, payableStatus, tenant]
        );
      }

      for (const p of prepared) {
        await tx.query(
          `INSERT INTO "inventories"
           ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","sourceType","sourceId","sourceNumber","unitCost","date","note","updated","created")
           VALUES ($1,false,$2,$3,$4,'out',$5,$6,'purchaseReturn',$7,$8,$9,$10,$11,now(),now())`,
          [genId(), tenant, ctx.admin._id, p.productId, p.quantity, prWh, returnId, number, p.costPrice, docDate, `采购退货单 #${number}`]
        );
      }

      // 采购退货过账复式凭证（FIN-01）：借 应付账款 / 贷 库存商品（B-064 板块二）
      const voucherId = await postJournalEntry(tx, {
        tenantId: tenant,
        sourceType: 'purchasereturn',
        sourceId: returnId,
        date: docDate,
        lines: [
          { accountCode: ACCOUNTS.AP.code, accountName: ACCOUNTS.AP.name, debit: returnTotal, memo: `采购退货冲减应付 #${number}` },
          { accountCode: ACCOUNTS.INVENTORY.code, accountName: ACCOUNTS.INVENTORY.name, credit: returnTotal, memo: '退供出库' },
        ],
        memo: `采购退货凭证 #${number}`,
        createdBy: ctx.admin._id,
      });
      scope.trackVoucher(voucherId);

      const created = await tx.query(
        `SELECT * FROM "purchasereturns" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [returnId, tenant]
      );
      return ok(created.rows[0], `采购退货单创建成功，合计 ${returnTotal}`);
    });
  } catch (err: any) {
    return fail(err.message || '创建采购退货单失败', err.status || 500);
  }
}

/**
 * 撤销采购退货（B-064 板块二内核接线）：
 *   - 回补出库库存并恢复移动加权成本、冲销出库流水；
 *   - 回滚采购单 returnedAmount 并重算应付状态；
 *   - 原退货凭证经反向凭证冲销（FIN-02）；
 *   - 软删退货单，重复撤销返回 404。
 */
export async function remove(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'purchasereturn',
      action: `remove:${id}`,
    }), async (tx, scope) => {
      const r = await tx.query(
        `SELECT * FROM "purchasereturns" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const row: any = r.rows[0];
      if (!row) throw Object.assign(new Error('未找到该采购退货单'), { status: 404 });

      const flows = await tx.query(
        `SELECT * FROM "inventories"
         WHERE "removed" = false AND "tenant_id" = $2 AND "sourceType" = 'purchaseReturn' AND "sourceId" = $1`,
        [id, tenant]
      );
      for (const f of flows.rows) {
        scope.trackProduct(f.product);
        const qty = Number(f.quantity) || 0;
        const cost = Number(f.unitCost) || 0;
        // 成本按流水记录的 unitCost 重新掺入移动加权：出库冲回的标准处理；
        // 中间若还有其他出入库，此为近似复原（stock 回到退货前且无其他变动时精确复原）。
        const upd = await tx.query(
          `UPDATE "products" SET
             "costPrice" = CASE
               WHEN COALESCE("stock",0) + $2 > 0
                 THEN (COALESCE("stock",0)*COALESCE("costPrice",0) + $2*$3) / (COALESCE("stock",0) + $2)
               ELSE "costPrice"
             END,
             "stock" = COALESCE("stock",0) + $2,
             "updated" = now()
           WHERE "_id" = $1 AND "tenant_id" = $4`,
          [f.product, qty, cost, tenant]
        );
        if ((upd.rowCount ?? 0) === 0) {
          throw Object.assign(new Error(`商品 ${f.product} 不存在，无法回滚采购退货`), { status: 409 });
        }
      }
      await tx.query(
        `UPDATE "inventories" SET "removed" = true
         WHERE "removed" = false AND "tenant_id" = $2 AND "sourceType" = 'purchaseReturn' AND "sourceId" = $1`,
        [id, tenant]
      );

      // 回滚采购单应付冲减并重算应付状态
      const purchaseId = typeof row.purchase === 'string' ? row.purchase : row.purchase?._id;
      const total = round2(Number(row.totalAmount) || 0);
      if (purchaseId) {
        const purRes = await tx.query(
          `SELECT * FROM "purchases" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
          [purchaseId, tenant]
        );
        const pur: any = purRes.rows[0];
        if (pur) {
          const newReturned = round2(Math.max(0, Number(pur.returnedAmount || 0) - total));
          const paid = round2(Number(pur.paidAmount) || 0);
          const payableBase = round2(Number(pur.totalAmount) - newReturned);
          const payableStatus = paid >= payableBase - 0.005 ? 'settled' : paid > 0 ? 'partial' : 'open';
          await tx.query(
            `UPDATE "purchases" SET "returnedAmount" = $2, "payableStatus" = $3, "updated" = now()
             WHERE "_id" = $1 AND "tenant_id" = $4`,
            [purchaseId, newReturned, payableStatus, tenant]
          );
        }
      }

      // 原退货凭证经反向凭证冲销（FIN-02）
      const reversed = await postReversalVoucher(
        tx,
        { tenant_id: tenant, source_type: 'purchasereturn', source_id: id },
        { createdBy: ctx.admin._id, memo: `采购退货撤销，冲销退货凭证 ${row.number || id}` }
      );
      scope.trackVoucher(reversed);

      await tx.query(
        `UPDATE "purchasereturns" SET "removed" = true, "updated" = now()
         WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2`,
        [id, tenant]
      );
      return ok(null, '采购退货单已撤销，库存与应付已回滚，原凭证已冲销');
    });
  } catch (err: any) {
    return fail(err.message || '撤销采购退货失败', err.status || 500);
  }
}
