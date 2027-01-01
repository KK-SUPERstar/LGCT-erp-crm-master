/**
 * 销售单业务逻辑（原生 pg + 事务）。
 */
import { NextResponse } from 'next/server';
import { query, queryOne, execute, withTransaction } from '@/lib/db/pool';
import { allocateNumber } from '@/lib/db/counter';
import { genId, round2, round4 } from '@/lib/db/num';
import { toCents, centsToNumber, mulCents, sumCents } from '@/lib/db/money';
import { ok, fail, notFound } from '@/lib/http/response';
import { json, pageParams, qs } from '@/lib/http/req';
import { hydrateRefs } from '@/lib/db/hydrate';
import { resolveTenant } from '@/lib/db/tenant';
import { resolveDocumentCurrency } from '@/lib/db/currency';
import { availableQty } from './inventory';
import { consumeInTx, releaseSaleReservationsInTx } from './reservation';
import { checkSod } from '@/lib/security/sod';
import { consumeBatchInTx } from './inventory';
import { deriveReceivable } from './settlement';
import { requestHash } from '@/lib/platform/idempotency';
import { runBusinessTransaction, buildBusinessTxMeta } from '@/lib/business-integrity/transaction';
import { assertDocumentTransition } from '@/lib/business-integrity/domain-invariants/document';
import { postSaleVoucher, postReversalVoucher } from '@/lib/business-integrity/domain-invariants/finance';
import type { Ctx } from '@/lib/http/crudHandler';

interface Item {
  product?: string;
  barcode?: string;
  quantity: number;
  price: number;
}

interface PreparedItem {
  productId: string;
  barcode: string;
  name: string;
  quantity: number;
  price: number;
  costPrice: number;
  amount: number;
}

function mergeRequested(items: { product: string; quantity: number }[]): Map<string, number> {
  const map = new Map<string, number>();
  items.forEach((it) => map.set(String(it.product), (map.get(String(it.product)) || 0) + it.quantity));
  return map;
}

async function resolveProduct(it: Item, tenant: string): Promise<any> {
  let p = null;
  if (it.product) p = await queryOne(
    `SELECT * FROM "products" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
    [it.product, tenant]
  );
  if (!p && it.barcode) p = await queryOne(
    `SELECT * FROM "products" WHERE "barcode" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
    [it.barcode, tenant]
  );
  return p;
}

export async function create(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const { client, items, date, note } = body;

  if (!client) return fail('请选择客户');
  if (!items || !Array.isArray(items) || items.length === 0) return fail('销售明细不能为空');

  // 客户存在性校验：避免写出指向不存在客户的孤儿单据（破坏对账/应收口径）
  const clientRow = await queryOne(
    `SELECT "_id" FROM "clients" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
    [client, tenant]
  );
  if (!clientRow) return fail('客户不存在或已删除', 400);

  const prepared: PreparedItem[] = [];
  const failures: { row: number; barcode: string; reason: string }[] = [];

  for (let i = 0; i < items.length; i++) {
    const it = items[i] || ({} as Item);
    const quantity = round4(Number(it.quantity));
    const price = Number(it.price);
    if (!quantity || quantity <= 0) { failures.push({ row: i + 1, barcode: it.barcode || '', reason: '数量无效' }); continue; }
    if (Number.isNaN(price) || price <= 0) { failures.push({ row: i + 1, barcode: it.barcode || '', reason: '单价无效（必须大于 0）' }); continue; }

    const product = await resolveProduct(it, tenant);
    if (!product) { failures.push({ row: i + 1, barcode: it.barcode || '', reason: '未找到产品' }); continue; }

    // 成本底线（安全测试 E-02/P2-07）：成交价低于成本价直接拒绝，防止员工随意让价
    // 造成毛利为负的单据（如需让价先走调价审批）。等于成本价允许。
    const productCost = Number(product.costPrice) || 0;
    if (price < productCost) {
      failures.push({ row: i + 1, barcode: it.barcode || '', reason: `成交价低于成本价 ${productCost}` });
      continue;
    }

    prepared.push({
      productId: product._id,
      barcode: product.barcode || '',
      name: product.name,
      quantity,
      price,
      costPrice: Number(product.costPrice) || 0,
      // 金额一律走整数分：quantity × price 不再用浮点相乘
      amount: centsToNumber(mulCents(quantity, toCents(price))),
    });
  }

  if (failures.length) {
    return fail(failures.map((f) => `第${f.row}行 ${f.barcode || ''} ${f.reason}`).join('；'), 400, { failures });
  }

  // 合并校验库存（仓维度：默认仓沿用 products.stock 旧口径；其他仓按流水聚合）
  // CAP-GAP-025 sales.post_inventory：建单只承诺（软预留），不扣库存；
  //   可用 = 账面/聚合可用 − 活跃预留（硬+软），确认出库（delivery）时才实扣
  const saleWh = String(body.warehouse || 'default').trim() || 'default';
  const requested = mergeRequested(prepared.map((p) => ({ product: p.productId, quantity: p.quantity })));
  const txLike = { query: async (text: string, params?: any[]) => { const rows = await query(text, params); return { rows, rowCount: rows.length }; } } as any;
  for (const [productId, need] of requested.entries()) {
    let available: number;
    // ATP 按仓口径：products.stock 是全仓合计（B-063 与出库/作废语义对齐），
    // 默认仓可用必须按流水聚合，避免把其他仓的库存超卖给默认仓
    available = await availableQty(txLike, tenant, productId, saleWh);
    // 活跃预留（硬+软）占用：预留模式按 ATP 口径；普通单同样按承诺口径校验（CAP-GAP-025）
    const resRows = await txLike.query(
      `SELECT COALESCE(SUM("quantity"),0)::numeric(18,4) AS reserved FROM "reservations"
       WHERE "removed" = false AND "tenant_id" = $1 AND "product" = $2 AND "warehouse" = $3`,
      [tenant, productId, saleWh]
    );
    available = round4(available - (Number(resRows.rows[0]?.reserved) || 0));
    if (available < need) {
      return fail(`商品「${prepared.find((p) => p.productId === productId)?.name}」库存不足，仓「${saleWh}」当前可用 ${available}，需要 ${need}`);
    }
  }

  // 合计用整数分累加：0.1+0.2 类误差不会进 totalAmount/totalCost
  const totalAmountCents = sumCents(prepared.map((p) => mulCents(p.quantity, toCents(p.price))));
  const totalCostCents = sumCents(prepared.map((p) => mulCents(p.quantity, toCents(p.costPrice))));
  const totalAmount = centsToNumber(totalAmountCents);
  const totalCost = centsToNumber(totalCostCents);

  // 信用校验（CAP-GAP-011 crm.verify_credit + CAP-GAP-023 sales.check_credit）：
  // 客户设信用额度时，应收未收 + 本单不得超限；超限可凭审批入口（creditApproved + 理由）特批放行并留痕
  const creditClientRow = await queryOne<any>(
    `SELECT "creditLimit", COALESCE("creditDays",30) AS "creditDays" FROM "clients" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2`,
    [client, tenant]
  );
  const creditLimit = Number(creditClientRow?.creditLimit) || 0;
  const creditDays = Number(creditClientRow?.creditDays) || 30;
  // 账期到期日（CAP-GAP-023）：按客户账期天数计算应收到期日
  const baseDate = date ? new Date(date) : new Date();
  const dueDate = new Date(baseDate.getTime() + creditDays * 24 * 60 * 60 * 1000);
  let creditApproved = false;
  if (creditLimit > 0) {
    const usedRow = await queryOne<any>(
      `SELECT COALESCE(SUM("totalAmount" - COALESCE("paidAmount",0) - COALESCE("returnDeducted",0)),0)::numeric(18,4) AS used
       FROM "sales" WHERE "client" = $1 AND "removed" = false AND "tenant_id" = $2 AND "status" NOT IN ('cancelled','draft')`,
      [client, tenant]
    );
    const used = Number(usedRow?.used) || 0;
    if (used + totalAmount > creditLimit + 0.005) {
      const approvalReason = String(body.creditApprovalReason || '').trim();
      if (body.creditApproved && approvalReason) {
        creditApproved = true; // 审批入口放行，事务内写审批记录留痕
      } else {
        return fail(`客户信用额度不足：已用 ${round2(used)} + 本单 ${totalAmount} 超过额度 ${creditLimit}（如需超限下单请走信用特批并填写理由）`, 400);
      }
    }
  }

  // 平台幂等层（CON-01）：统一由业务事务内核接管（同租户同 Idempotency-Key 同参 → 重放原响应；
  // 同键异参 → 409；023 平台层存储，键缺省时直接放行，兼容存量无键客户端）。
  const idemKey = String(ctx.req.headers.get('idempotency-key') || '').trim();

  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'sale',
      action: 'create',
      idempotencyKey: idemKey || null,
      requestHash: requestHash(body),
    }), async (tx) => {
      const last = await tx.query(
        `SELECT "number" FROM "sales" WHERE "tenant_id" = $1 ORDER BY "number" DESC NULLS LAST LIMIT 1`,
        [tenant]
      );
      const number = await allocateNumber('sale', Number(last.rows[0]?.number) || 0);

      // 预留消耗（CAP-GAP-001 allocation.allocate）：出库前先消耗对应预留（FIFO 扣减）
      for (const rv of (body.reservations || []) as any[]) {
        await consumeInTx(tx, tenant, String(rv.product || ''), String(rv.warehouse || saleWh), Number(rv.quantity) || 0);
      }
      // CAP-GAP-025：批次扣减不再在建单执行（fifoPick 建单扣批次与新口径冲突），统一移到出库确认（delivery）事务内

      const saleId = genId();
      const docCurrency = await resolveDocumentCurrency(body, tenant);
      const itemsJson = prepared.map((p) => ({
        product: p.productId, barcode: p.barcode, name: p.name,
        quantity: p.quantity, price: p.price, costPrice: p.costPrice, amount: p.amount,
      }));
      // 应收确认关卡：普通销售单默认 pending，需财务在台账确认后才能收款；
      // POS 即时收款（body.autoReceivableConfirm=true）建单即确认，否则收银会被卡住。
      // 草稿单（CAP-GAP-024 sales.confirm_order）：不生成应收，确认通过价格审核后才转 confirmed。
      const autoConfirm = Boolean(body.autoReceivableConfirm);
      const asDraft = Boolean(body.asDraft);
      const receivableStatus = autoConfirm && !asDraft ? 'confirmed' : 'pending';
      // 信用特批留痕（CAP-GAP-023 sales.check_credit）：超限放行时写审批记录（审批入口），usedAmount 取本单前口径
      let usedAmountForApproval = 0;
      if (creditApproved) {
        const usedRow2 = await tx.query(
          `SELECT COALESCE(SUM("totalAmount" - COALESCE("paidAmount",0) - COALESCE("returnDeducted",0)),0)::numeric(18,4) AS used
           FROM "sales" WHERE "client" = $1 AND "removed" = false AND "tenant_id" = $2 AND "status" NOT IN ('cancelled','draft')`,
          [client, tenant]
        );
        usedAmountForApproval = Number(usedRow2.rows[0]?.used) || 0;
      }
      await tx.query(
        `INSERT INTO "sales"
         ("_id","removed","tenant_id","number","createdBy","client","date","dueDate","priority","items","totalAmount","totalCost","grossProfit","paidAmount","paymentStatus","payments","receivableStatus","receivableConfirmedBy","receivableConfirmedAt","settlementStatus","returnDeducted","status","note","deliveryStatus","priceAuditStatus","currency","exchangeRate","updated","created")
         VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,0,'unpaid','[]'::jsonb,$13,$14,$15,'open',0,$16,$17,'pending','pending',$18,$19,now(),now())`,
         [saleId, tenant, number, ctx.admin._id, client, date ? new Date(date) : new Date(), dueDate, Math.max(0, Number(body.priority) || 0), JSON.stringify(itemsJson),
          totalAmount, totalCost, centsToNumber(totalAmountCents - totalCostCents), receivableStatus,
          autoConfirm ? ctx.admin._id : null, autoConfirm ? new Date() : null,
          asDraft ? 'draft' : 'confirmed', note?.trim() || null, docCurrency.currency, docCurrency.exchangeRate]
       );

      if (creditApproved) {
        await tx.query(
          `INSERT INTO "creditapprovals"
             ("_id","removed","tenant_id","sale","client","amount","usedAmount","creditLimit","reason","status","approver","approvedAt","createdBy","updated","created")
             VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,'approved',$9,now(),$10,now(),now())`,
          [genId(), tenant, saleId, client, totalAmount, usedAmountForApproval, creditLimit,
           String(body.creditApprovalReason || '').trim(), ctx.admin._id, ctx.admin._id]
        );
      }

      // CAP-GAP-025 sales.post_inventory：建单只承诺、不扣库存——
      //   预留模式（reserveStock）建硬预留；普通单建软预留（TTL 7 天，出库确认时实扣）；
      //   库存扣减与出库流水（含批次/库位）统一延到出库确认（delivery）事务内执行
      for (const p of prepared) {
        if (body.reserveStock) {
          await tx.query(
            `INSERT INTO "reservations"
               ("_id","removed","tenant_id","product","warehouse","quantity","type","expiresAt","sourceType","sourceId","note","createdBy","updated","created")
               VALUES ($1,false,$2,$3,$4,$5,'hard',NULL,'sale',$6,$7,$8,now(),now())`,
            [genId(), tenant, p.productId, saleWh, p.quantity, saleId, `销售建单预留（ATP）：${number}`, ctx.admin._id]
          );
        } else {
          await tx.query(
            `INSERT INTO "reservations"
               ("_id","removed","tenant_id","product","warehouse","quantity","type","expiresAt","sourceType","sourceId","note","createdBy","updated","created")
               VALUES ($1,false,$2,$3,$4,$5,'soft',now() + interval '7 days','sale',$6,$7,$8,now(),now())`,
            [genId(), tenant, p.productId, saleWh, p.quantity, saleId, `销售建单承诺（出库确认时扣减）：${number}`, ctx.admin._id]
          );
        }
      }

      const created = await tx.query(
        `SELECT * FROM "sales" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [saleId, tenant]
      );
      const result = created.rows[0];
      const message = `销售单创建成功，合计 ${totalAmount}`;
      // 幂等结果由业务事务内核在提交前统一落库：事务回滚则幂等记录一并回滚，不会留下"成功"假象
      return ok(result, message);
    });
  } catch (err: any) {
    return fail(err.message || '创建销售单失败', err.status || 500, err.detail);
  }
}

export async function remove(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'sale',
      action: `remove:${id}`,
    }), async (tx, scope) => {
      const sale = await tx.query(
        `SELECT * FROM "sales" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const row = sale.rows[0];
      if (!row) throw Object.assign(new Error('未找到该销售单'), { status: 404 });
      if (Number(row.paidAmount) > 0) {
        throw Object.assign(new Error(`该销售单已收款 ${row.paidAmount} 元，不能删除。请先冲销收款后再作废。`), { status: 400 });
      }
      const upd = await tx.query(
        `UPDATE "sales" SET "removed" = true, "status" = 'cancelled', "updated" = now()
         WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2`,
        [id, tenant]
      );
      if ((upd.rowCount ?? 0) === 0) return ok(null, '销售单已删除，无需重复操作');
      for (const it of row.items || []) scope.trackProduct(it.product);

      // 释放该销售单的活跃预留（CAP-GAP-008 allocation.release_reservation）：作废/删除路径幂等释放
      const releasedReservations = await releaseSaleReservationsInTx(tx, tenant, id, '销售单作废，关联预留释放', ctx.admin._id);

      // 回补库存：sale 与 saleAudit 两种流水都要认。
      // 按 type 反向回补：out（出库）→ 加回；in（回补）→ 减回。
      const flows = await tx.query(
        `SELECT * FROM "inventories"
         WHERE "removed" = false AND "tenant_id" = $2
           AND "sourceType" IN ('sale','saleAudit')
           AND "sourceId" = $1`,
        [id, tenant]
      );
      if (flows.rows.length) {
        for (const f of flows.rows) {
          scope.trackProduct(f.product);
          const qty = Number(f.quantity) || 0;
          const delta = f.type === 'in' ? -qty : qty;
          // 仓维度：仅默认仓变动过 products.stock；非默认仓只冲销流水
          if (String(f.warehouse || 'default') === 'default') {
            // 回补同样要设下限：审核期曾加库存（saleAudit in）、期间又被售出时，
            // 无下限的减法会把库存扣成负数。这里宁可让删单失败，也不做负库存。
            const upd = await tx.query(
              `UPDATE "products" SET "stock" = COALESCE("stock",0) + $2, "updated" = now()
               WHERE "_id" = $1 AND "tenant_id" = $3 AND ($2 >= 0 OR COALESCE("stock",0) + $2 >= 0)`,
              [f.product, delta, tenant]
            );
            if ((upd.rowCount ?? 0) === 0) {
              throw Object.assign(
                new Error('库存不足，无法回滚该销售单的库存变动，请先核对库存流水'),
                { status: 409 }
              );
            }
          }
        }
        await tx.query(
          `UPDATE "inventories" SET "removed" = true
           WHERE "sourceType" IN ('sale','saleAudit') AND "sourceId" = $1 AND "tenant_id" = $2`,
          [id, tenant]
        );
      } else {
        // 无流水兜底：按单据当前明细回补
        for (const it of row.items || []) {
          if (!it.product) continue;
          scope.trackProduct(it.product);
          await tx.query(
            `UPDATE "products" SET "stock" = COALESCE("stock",0) + $2, "updated" = now()
             WHERE "_id" = $1 AND "tenant_id" = $3`,
            [it.product, Number(it.quantity) || 0, tenant]
          );
        }
      }
      // 已过账的销售凭证经反向凭证冲销（FIN-02：不得直接修改已过账凭证）
      const reversed = await postReversalVoucher(tx, { tenant_id: tenant, source_type: 'sale', source_id: id }, {
        createdBy: ctx.admin._id,
        memo: `销售单删除，冲销销售凭证 ${row.number || id}`,
      });
      scope.trackVoucher(reversed);
      return ok(null, '销售单已删除，库存已回滚');
    });
  } catch (err: any) {
    return fail(err.message || '删除失败', err.status || 500, err.detail);
  }
}

/** 销售单作废（CAP-GAP-022 sales.cancel_order）：统一作废状态机。
 *  校验未出库（deliveryStatus≠confirmed）且未收款（paidAmount=0）；
 *  status → cancelled 并留痕（cancelledBy/cancelledAt/cancelReason）；
 *  按流程释放预留（B-032 幂等释放 + 审计）与回补库存（建单扣过的库存冲销）。 */
export async function cancel(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const reason = String(body.reason || '').trim() || '销售单作废';
  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'sale',
      action: `cancel:${id}`,
    }), async (tx, scope) => {
      const sale = await tx.query(
        `SELECT * FROM "sales" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const row = sale.rows[0];
      if (!row) throw Object.assign(new Error('未找到该销售单'), { status: 404 });
      if (row.status === 'cancelled') return ok(row, '该销售单已作废，无需重复操作');
      assertDocumentTransition('sale', row.status, 'cancelled', { saleId: id });
      if (String(row.deliveryStatus || '') === 'confirmed') {
        throw Object.assign(new Error('已出库的销售单不能作废，请走销售退货流程'), { status: 400 });
      }
      if (Number(row.paidAmount) > 0) {
        throw Object.assign(new Error(`该销售单已收款 ${row.paidAmount} 元，不能作废。请先冲销收款后再作废。`), { status: 400 });
      }
      await tx.query(
        `UPDATE "sales" SET "status" = 'cancelled', "cancelledBy" = $2, "cancelledAt" = now(), "cancelReason" = $3, "updated" = now()
         WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $4`,
        [id, ctx.admin._id, reason, tenant]
      );
      // 释放该销售单的活跃预留（CAP-GAP-008：取消路径幂等释放并写审计）
      const releasedReservations = await releaseSaleReservationsInTx(tx, tenant, id, `销售单作废：${reason}`, ctx.admin._id);
      // 回补库存：建单时扣过的库存冲销（reserved 模式无出库流水，仅释放预留）
      const flows = await tx.query(
        `SELECT * FROM "inventories"
         WHERE "removed" = false AND "tenant_id" = $2
           AND "sourceType" IN ('sale','saleAudit')
           AND "sourceId" = $1`,
        [id, tenant]
      );
      if (flows.rows.length) {
        for (const f of flows.rows) {
          scope.trackProduct(f.product);
          const qty = Number(f.quantity) || 0;
          const delta = f.type === 'in' ? -qty : qty;
          if (String(f.warehouse || 'default') === 'default') {
            const upd = await tx.query(
              `UPDATE "products" SET "stock" = COALESCE("stock",0) + $2, "updated" = now()
               WHERE "_id" = $1 AND "tenant_id" = $3 AND ($2 >= 0 OR COALESCE("stock",0) + $2 >= 0)`,
              [f.product, delta, tenant]
            );
            if ((upd.rowCount ?? 0) === 0) {
              throw Object.assign(new Error('库存不足，无法回滚该销售单的库存变动，请先核对库存流水'), { status: 409 });
            }
          }
        }
        await tx.query(
          `UPDATE "inventories" SET "removed" = true
           WHERE "sourceType" IN ('sale','saleAudit') AND "sourceId" = $1 AND "tenant_id" = $2`,
          [id, tenant]
        );
      }
      // 如存在历史已过账销售凭证（防御性），经反向凭证冲销（FIN-02）
      const reversed = await postReversalVoucher(tx, { tenant_id: tenant, source_type: 'sale', source_id: id }, {
        createdBy: ctx.admin._id,
        memo: `销售单作废，冲销历史销售凭证 ${row.number || id}`,
      });
      scope.trackVoucher(reversed);
      const updated = (await tx.query(
        `SELECT * FROM "sales" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [id, tenant]
      )).rows[0];
      return ok(updated, `销售单已作废${releasedReservations > 0 ? `，释放预留 ${releasedReservations} 条` : ''}`);
    });
  } catch (err: any) {
    return fail(err.message || '作废失败', err.status || 500, err.detail);
  }
}

/** 销售单确认（CAP-GAP-024 sales.confirm_order）：draft → confirmed 确认守卫。
 *  价格审核（priceAuditStatus='approved'）作为确认前置节点：未审价拒绝确认；
 *  已确认幂等；已作废不能确认。确认后才进入应收/出库等后续环节。 */
export async function confirm(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'sale',
      action: `confirm:${id}`,
    }), async (tx) => {
      const sale = await tx.query(
        `SELECT * FROM "sales" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const row = sale.rows[0];
      if (!row) throw Object.assign(new Error('未找到该销售单'), { status: 404 });
      if (row.status === 'confirmed') return ok(row, '该销售单已确认，无需重复操作');
      assertDocumentTransition('sale', row.status, 'confirmed', { saleId: id });
      if (row.status === 'cancelled') throw Object.assign(new Error('已作废的销售单不能确认'), { status: 400 });
      if ((row.priceAuditStatus || 'pending') !== 'approved') {
        throw Object.assign(new Error('价格审核未通过，不能确认销售单（请先完成价格审核）'), { status: 400 });
      }
      await tx.query(
        `UPDATE "sales" SET "status" = 'confirmed', "updated" = now()
         WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2`,
        [id, tenant]
      );
      const updated = (await tx.query(
        `SELECT * FROM "sales" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [id, tenant]
      )).rows[0];
      return ok(updated, '销售单已确认');
    });
  } catch (err: any) {
    return fail(err.message || '确认失败', err.status || 500, err.detail);
  }
}

export async function analytics(ctx: Ctx): Promise<NextResponse> {
  const params = qs(ctx.req);
  const from = params.from;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const dateWhere = from ? `AND "date" >= $2` : '';
  const dateVal = from ? [tenant, new Date(from)] : [tenant];
  const rows = await query(
    `SELECT "totalAmount", "totalCost", "grossProfit", "date", "paymentStatus", "status"
     FROM "sales" WHERE "removed" = false AND "status" NOT IN ('cancelled','draft') AND "tenant_id" = $1 ${dateWhere} ORDER BY "date" DESC`,
    dateVal
  );
  const revenueCents = sumCents(rows.map((r) => toCents(r.totalAmount)));
  const costCents = sumCents(rows.map((r) => toCents(r.totalCost)));
  const revenue = centsToNumber(revenueCents);
  const cost = centsToNumber(costCents);
  return ok({ count: rows.length, revenue, cost, grossProfit: centsToNumber(revenueCents - costCents), sales: rows });
}

export async function receivables(ctx: Ctx): Promise<NextResponse> {
  // 应收台账口径（2026-11-19 统一）：
  //   纳入：仍有未收余额(outstanding>0) 或 仍有已收未核销(settleable>0) 的销售单/发票
  //   排除：已作废、已核销且余额为 0 的单据
  //   退货冲减参与应收与核销上限计算（deriveReceivable）
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const [sales, invoices] = await Promise.all([
    query(`SELECT * FROM "sales"
           WHERE "removed" = false AND "status" NOT IN ('cancelled','draft') AND "tenant_id" = $1
           ORDER BY "date" DESC`, [tenant]),
    query(`SELECT * FROM "invoices"
           WHERE "removed" = false AND "status" NOT IN ('cancelled','refunded') AND "tenant_id" = $1
           ORDER BY "date" DESC`, [tenant]),
  ]);

  const saleRows = sales
    .map((s: any) => ({ ...s, docType: 'sale', ...deriveReceivable(s) }))
    .filter((r: any) => r.outstanding > 0.005 || r.settleable > 0.005);

  const invoiceRows = invoices
    .map((i: any) => {
      const totalAmount = round2(Number(i.total || 0) - Number(i.discount || 0));
      const paidAmount = round2(Number(i.credit || 0));
      const outstanding = round2(Math.max(0, totalAmount - paidAmount));
      return {
        ...i,
        docType: 'invoice',
        totalAmount,
        paidAmount,
        returnDeducted: 0,
        settledAmount: 0,
        settleable: 0,
        settlementStatus: null,
        receiptStatus: null,
        outstanding,
      };
    })
    .filter((r: any) => r.outstanding > 0.005);

  const rows = [...saleRows, ...invoiceRows].sort(
    (a: any, b: any) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime()
  );
  await hydrateRefs(rows, { client: { table: 'clients', label: 'name' } }, tenant);
  return ok(rows);
}

/** 某销售单的核销流水（按时间倒序），用于台账抽屉展示可追溯记录 */
export async function settlements(ctx: Ctx): Promise<NextResponse> {
  const saleId = ctx.id || '';
  if (!saleId) return fail('请指定销售单');
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const rows = await query(
    `SELECT "_id","sale","amount","note","createdBy","date","created"
       FROM "receivablesettlements"
      WHERE "removed" = false AND "sale" = $1 AND "tenant_id" = $2
      ORDER BY "created" DESC`,
    [saleId, tenant]
  );
  await hydrateRefs(rows, { createdBy: { table: 'admins', label: 'name' } }, tenant);
  return ok(rows);
}

export async function deliveryList(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const rows = await query(
    `SELECT * FROM "sales"
     WHERE "removed" = false AND "status" NOT IN ('cancelled','draft') AND "deliveryStatus" = 'pending' AND "tenant_id" = $1
     ORDER BY "date" DESC`,
    [tenant]
  );
  await hydrateRefs(rows, { client: { table: 'clients', label: 'name' } }, tenant);
  return ok(rows);
}

export async function priceAudit(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const status = body.status === 'rejected' ? 'rejected' : 'approved';

  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'sale',
      action: `priceAudit:${id}`,
    }), async (tx, scope) => {
      const found = await tx.query(
        `SELECT * FROM "sales" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
        [id, tenant]
      );
      if (!found.rows.length) return fail('未找到该销售单', 404);
      const sale = found.rows[0];
      // 职责分离（CAP-GAP-026 security.check_sod）：申请人与审批人冲突统一走 SoD 注册表强制
      checkSod(ctx.admin, 'sale.priceAudit', sale.createdBy);
      const oldItems: any[] = sale.items || [];

      // 审核通过且带调整后的明细：重算金额/成本/毛利，并同步库存
      const adjusted: any[] | null =
        status === 'approved' && Array.isArray(body.items) && body.items.length ? body.items : null;

      let itemsJson = oldItems;
      let totalAmount = Number(sale.totalAmount) || 0;
      let totalCost = Number(sale.totalCost) || 0;
      let grossProfit = Number(sale.grossProfit) || 0;

      if (adjusted) {
      // 本单旧占用量（开单时已预占，审核调整数量时这部分是可用的）
      const oldOccupied = new Map<string, number>();
      oldItems.forEach((it: any) => {
        const pid = String(it.product);
        if (pid) oldOccupied.set(pid, (oldOccupied.get(pid) || 0) + Number(it.quantity || 0));
      });

      // 逐行校验 + 取商品成本价（用于重算毛利）
      const prepared: any[] = [];
      for (let i = 0; i < adjusted.length; i++) {
        const it = adjusted[i] || {};
        const pid = it.product || it._id;
        if (!pid) return fail(`第 ${i + 1} 行缺少商品`);
        const qty = round4(Number(it.quantity));
        const price = Number(it.price);
        if (!qty || qty <= 0) return fail(`第 ${i + 1} 行数量无效`);
        if (Number.isNaN(price) || price < 0) return fail(`第 ${i + 1} 行单价无效`);

        const pr = await tx.query(
          `SELECT * FROM "products" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
          [pid, tenant]
        );
        if (!pr.rows.length) return fail(`第 ${i + 1} 行商品不存在`);
        const prod = pr.rows[0];

        // 可用库存 = 当前账面库存 + 本单旧占用（本单预占的部分对审核是放开的）
        const available = (Number(prod.stock) || 0) + (oldOccupied.get(String(pid)) || 0);
        if (qty > available) {
          return fail(`第 ${i + 1} 行「${prod.name}」数量 ${qty} 超过可用库存 ${available}`);
        }

        prepared.push({
            product: pid,
            barcode: it.barcode || prod.barcode || '',
            name: prod.name,
            quantity: qty,
            price: round2(price),
            costPrice: Number(prod.costPrice) || 0,
            amount: round2(qty * price),
          });
        }

        // 数量变化：先按旧明细回补库存，再按新明细扣减（保持库存流水可追溯）
        const oldQty = new Map<string, number>();
        const newQty = new Map<string, number>();
        oldItems.forEach((it: any) => oldQty.set(String(it.product), (oldQty.get(String(it.product)) || 0) + Number(it.quantity || 0)));
        prepared.forEach((it: any) => newQty.set(String(it.product), (newQty.get(String(it.product)) || 0) + it.quantity));

        const allPids = new Set([...oldQty.keys(), ...newQty.keys()]);
        for (const pid of allPids) {
          scope.trackProduct(pid);
          const delta = (oldQty.get(pid) || 0) - (newQty.get(pid) || 0); // 正=回补，负=补扣
          if (Math.abs(delta) < 0.0001) continue;
          const stockUpd = await tx.query(
            // SET 必须带 COALESCE：stock 为 NULL 时 `NULL + $2` 仍是 NULL，
            // 会把整列隐性清零（WHERE 的 COALESCE 判空挡不住 SET 侧）
            `UPDATE "products" SET "stock" = COALESCE("stock",0) + $2, "updated" = now()
             WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $3
               AND ($2 >= 0 OR COALESCE("stock",0) + $2 >= 0)`,
            [pid, delta, tenant]
          );
          if ((stockUpd.rowCount ?? 0) === 0) {
            throw Object.assign(new Error('商品库存不足，审核调整失败，请刷新后重试'), { status: 409 });
          }
          await tx.query(
            `INSERT INTO "inventories"
             ("_id","removed","tenant_id","createdBy","product","type","quantity","sourceType","sourceId","sourceNumber","unitCost","date","note","updated","created")
             VALUES ($1,false,$2,$3,$4,$5,$6,'saleAudit',$7,$8,$9,now(),$10,now(),now())`,
            [
              genId(), tenant, ctx.admin._id, pid,
              delta > 0 ? 'in' : 'out', Math.abs(delta),
              id, sale.number || null, 0,
              `销售单审核调整:${id}`,
            ]
          );
        }

        itemsJson = prepared;
        totalAmount = round2(prepared.reduce((s, p) => s + p.amount, 0));
        totalCost = round2(prepared.reduce((s, p) => s + p.quantity * p.costPrice, 0));
        grossProfit = round2(totalAmount - totalCost);

        await tx.query(
          `UPDATE "sales" SET "items" = $2::jsonb, "totalAmount" = $3, "totalCost" = $4, "grossProfit" = $5, "updated" = now()
           WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $6`,
          [id, JSON.stringify(itemsJson), totalAmount, totalCost, grossProfit, tenant]
        );
      }

      await tx.query(
        `UPDATE "sales" SET "priceAuditStatus" = $2, "priceAuditBy" = $3, "priceAuditAt" = now(), "priceAuditNote" = $4, "updated" = now()
         WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $5`,
        [id, status, ctx.admin._id, body.note || null, tenant]
      );
      // 必须在同一事务连接里读回，否则看不到未提交的修改（会返回旧值）
      const finalRow = await tx.query(
        `SELECT * FROM "sales" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [id, tenant]
      );
      return ok(finalRow.rows[0], status === 'approved' ? '价格审核通过' : '价格审核驳回');
    });
  } catch (err: any) {
    return fail(err.message || '审核失败', err.status || 500, err.detail);
  }
}

/**
 * 销售单审核详情：返回单据 + 每个明细对应的商品当前定价（零售/批发/成本）与差异。
 * 供财务在审核时「一眼看出价格出入」并据此调整。
 */
export async function auditDetail(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const sale = await queryOne<any>(
    `SELECT * FROM "sales" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
    [id, tenant]
  );
  if (!sale) return notFound('未找到该销售单');

  const items: any[] = sale.items || [];
  if (!items.length) return ok({ ...sale, auditItems: [] });

  // 本单对各商品的预占数量（开单时已从库存扣除，但尚未实际出库）
  // 审核校验必须用「可用库存 = 当前库存 + 本单预占」，否则本单占的量会被误当成别人的库存，导致无法审核
  const occupied = new Map<string, number>();
  items.forEach((it: any) => {
    const pid = String(it.product);
    if (pid) occupied.set(pid, (occupied.get(pid) || 0) + Number(it.quantity || 0));
  });

  // 批量取商品当前定价
  const ids = Array.from(new Set(items.map((it) => String(it.product)).filter(Boolean)));
  const priceMap = new Map<string, any>();
  if (ids.length) {
    const ph = ids.map((_, i) => `$${i + 1}`).join(', ');
    const tenantParam = ids.length + 1;
    const prods = await query(
      `SELECT "_id", "name", "barcode", "retailPrice", "unitPrice", "costPrice", "stock"
       FROM "products" WHERE "_id" IN (${ph}) AND "tenant_id" = $${tenantParam}`,
      [...ids, tenant]
    );
    (prods as any[]).forEach((p) => priceMap.set(String(p._id), p));
  }

  const auditItems = items.map((it: any) => {
    const prod = priceMap.get(String(it.product));
    const salePrice = Number(it.price) || 0;
    const retailPrice = Number(prod?.retailPrice) || 0;
    const unitPrice = Number(prod?.unitPrice) || 0;
    const costPrice = Number(prod?.costPrice) || 0;
    const rawStock = Number(prod?.stock) || 0;
    const occupiedQty = occupied.get(String(it.product)) || 0;
    return {
      ...it,
      productName: prod?.name || it.name || it.barcode || '-',
      retailPrice: round2(retailPrice),
      unitPrice: round2(unitPrice),
      costPrice: round2(costPrice),
      stock: round2(rawStock + occupiedQty),   // 可用库存 = 当前 + 本单预占（审核校验用）
      rawStock: round2(rawStock),              // 账面实时库存（展示用）
      occupied: round2(occupiedQty),           // 本单预占量（展示用）
      diffRetail: round2(salePrice - retailPrice),
      diffRetailPct: retailPrice ? round2(((salePrice - retailPrice) / retailPrice) * 100) : 0,
      amount: round2(Number(it.quantity || 0) * salePrice),
    };
  });

  await hydrateRefs([sale], { client: { table: 'clients', label: 'name' } }, tenant);
  return ok({ ...sale, auditItems });
}

/**
 * 出库审查详情：单据 + 每行商品库存（仓库据此核对能否出库）。
 *
 * 注意：开单时已按数量预占（账面库存已扣），此时货物尚未实际出库。
 * 因此审查要用「可用库存 = 账面库存 + 本单预占」，否则本单占的量会被
 * 误判为库存不足，导致永远无法确认出库。
 */
export async function deliveryDetail(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const sale = await queryOne<any>(
    `SELECT * FROM "sales" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
    [id, tenant]
  );
  if (!sale) return notFound('未找到该销售单');

  const items: any[] = sale.items || [];
  // 本单预占数量（开单时已扣，出库审查阶段应放开给本单）
  const occupied = new Map<string, number>();
  items.forEach((it: any) => {
    const pid = String(it.product);
    if (pid) occupied.set(pid, (occupied.get(pid) || 0) + Number(it.quantity || 0));
  });

  const ids = Array.from(new Set(items.map((it) => String(it.product)).filter(Boolean)));
  const stockMap = new Map<string, any>();
  if (ids.length) {
    const ph = ids.map((_, i) => `$${i + 1}`).join(', ');
    const tenantParam = ids.length + 1;
    const prods = await query(
      `SELECT "_id", "name", "barcode", "stock", "retailPrice", "costPrice", "unit"
       FROM "products" WHERE "_id" IN (${ph}) AND "tenant_id" = $${tenantParam}`,
      [...ids, tenant]
    );
    (prods as any[]).forEach((p) => stockMap.set(String(p._id), p));
  }

  const detailItems = items.map((it: any) => {
    const prod = stockMap.get(String(it.product));
    const qty = Number(it.quantity) || 0;
    const rawStock = Number(prod?.stock) || 0;
    const occupiedQty = occupied.get(String(it.product)) || 0;
    const available = rawStock + occupiedQty;
    return {
      ...it,
      productName: prod?.name || it.name || it.barcode || '-',
      unit: prod?.unit || '',
      currentStock: round2(available),       // 可用库存（审查/核对用）
      rawStock: round2(rawStock),            // 账面库存（展示用）
      occupied: round2(occupiedQty),         // 本单预占（展示用）
      currentRetailPrice: round2(Number(prod?.retailPrice) || 0),
      costPrice: round2(Number(prod?.costPrice) || 0),
      enough: available >= qty,              // 用可用库存判定
    };
  });

  await hydrateRefs([sale], { client: { table: 'clients', label: 'name' } }, tenant);
  return ok({ ...sale, detailItems });
}

export async function delivery(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'sale',
      action: `delivery:${id}`,
    }), async (tx, scope) => {
      // 行锁 + 事务：出库确认要与作废/退货互斥，历史实现是裸 UPDATE，无存在性与状态校验
      const r = await tx.query(
        `SELECT * FROM "sales" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const row = r.rows[0];
      if (!row) throw Object.assign(new Error('未找到该销售单'), { status: 404 });
      if (row.status === 'cancelled') throw Object.assign(new Error('已作废的销售单不能出库'), { status: 400 });
      if (row.deliveryStatus === 'confirmed') return ok(row, '该单已出库，无需重复操作');
      // CAP-GAP-025 sales.post_inventory：扣库时点统一到出库确认（delivery）事务内——
      //   消耗本单预留（软/硬）→ FIFO 批次拣货（批次成本）→ 扣 products.stock → 按批次段写库位出库流水
      const reservedRows = await tx.query(
        `SELECT "_id","product","warehouse","quantity" FROM "reservations"
         WHERE "removed" = false AND "tenant_id" = $1 AND "sourceType" = 'sale' AND "sourceId" = $2`,
        [tenant, id]
      );
      if (reservedRows.rows.length > 0) {
        // 消耗本单全部预留（含到期软预留——本单确认出库即履行承诺，不因 TTL 到期而漏扣）
        for (const rv of reservedRows.rows) {
          await tx.query(`UPDATE "reservations" SET "removed" = true, "updated" = now() WHERE "_id" = $1`, [rv._id]);
        }
        for (const it of row.items || []) {
          const qty = Number(it.quantity) || 0;
          const wh = String(it.warehouse || 'default');
          scope.trackProduct(it.product);
          // FIFO 批次拣货（CAP-GAP-005）：仅在存在批次跟踪时按入库日期扣批次成本
          const batchRows = await tx.query(
            `SELECT COUNT(*)::int AS n FROM "batchcosts"
             WHERE "removed" = false AND "tenant_id" = $1 AND "product" = $2 AND "warehouse" = $3 AND "remaining" > 0`,
            [tenant, it.product, wh]
          );
          const batchPlan = Number(batchRows.rows[0]?.n) > 0
            ? await consumeBatchInTx(tx, tenant, String(it.product), wh, qty)
            : [];
          const r = await tx.query(
            `UPDATE "products" SET "stock" = COALESCE("stock",0) - $2, "updated" = now()
             WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $3 AND COALESCE("stock",0) >= $2`,
            [it.product, qty, tenant]
          );
          if ((r.rowCount ?? 0) === 0) {
            throw Object.assign(new Error(`商品「${it.name || it.product}」库存不足，无法出库`), { status: 400 });
          }
          if (batchPlan.length > 0) {
            // 批次流水：按批次段各写一条出库流水（批次号 + 库位 + 批次单位成本）
            for (const seg of batchPlan) {
              await tx.query(
                `INSERT INTO "inventories"
                 ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","batch","sourceType","sourceId","sourceNumber","unitCost","date","note","updated","created")
                 VALUES ($1,false,$2,$3,$4,'out',$5,$6,$7,'sale',$8,$9,$10,$11,$12,now(),now())`,
                [genId(), tenant, ctx.admin._id, it.product, seg.quantity, wh, seg.batch || null, id, row.number || '', seg.unitCost, row.date ? new Date(row.date) : new Date(), `销售出库（批次）：${row.number || id}`]
              );
            }
          } else {
            // 无批次跟踪：整行一条流水，成本取明细成本价
            await tx.query(
              `INSERT INTO "inventories"
               ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","batch","sourceType","sourceId","sourceNumber","unitCost","date","note","updated","created")
               VALUES ($1,false,$2,$3,$4,'out',$5,$6,NULL,'sale',$7,$8,$9,$10,$11,now(),now())`,
              [genId(), tenant, ctx.admin._id, it.product, qty, wh, id, row.number || '', Number(it.costPrice) || 0, row.date ? new Date(row.date) : new Date(), `销售出库：${row.number || id}`]
            );
          }
        }
      }
      await tx.query(
        `UPDATE "sales" SET "deliveryStatus" = 'confirmed', "deliveryBy" = $2, "deliveryAt" = now(), "updated" = now()
         WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $3`,
        [id, ctx.admin._id, tenant]
      );
      // 出库即收入/成本确认（CAP-GAP-025 扣库时点统一到出库确认）：过账复式总账凭证（FIN-01/03）
      const voucherId = await postSaleVoucher(tx, {
        tenantId: tenant,
        saleId: id,
        date: row.date ? new Date(row.date) : new Date(),
        totalAmount: Number(row.totalAmount) || 0,
        totalCost: Number(row.totalCost) || 0,
        createdBy: ctx.admin._id,
      });
      scope.trackVoucher(voucherId);
      const updated = (await tx.query(
        `SELECT * FROM "sales" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [id, tenant]
      )).rows[0];
      return ok(updated, '出库确认成功');
    });
  } catch (err: any) {
    return fail(err.message || '出库确认失败', err.status || 500, err.detail);
  }
}

/**
 * 应收相关操作（销售单状态机闭环）。
 *
 * 三段路径（与前端/旧契约一致）：
 *   PATCH sale/receivable/:id          → 确认应收（receivableStatus pending→confirmed/rejected）
 *   PATCH sale/receivable/:id/receipt  → 确认回单（receiptStatus pending→confirmed/rejected）
 *   PATCH sale/receivable/:id/settle   → 回款核销（settledAmount += amount，同步 settlementStatus）
 *
 * 金额闭环：settledAmount（已核销）必须 ≤ paidAmount（已收款），
 * 核销金额累加到 settledAmount，据此推导 settlementStatus。
 */
export async function receivable(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  // action 优先级：URL 子路径（/settle /receipt）> body.sub > body.action > 默认 confirm
  const action = (ctx.subPath || body.sub || body.action || 'confirm') as string;

  if (action === 'settle') {
    // 回款核销：事务 + 行锁 + 条件更新，上限取 min(应收余额, 已收未核销)
    const amount = round2(Number(body.amount));
    if (!amount || amount <= 0) return fail('核销金额必须大于 0');
    try {
      return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
        entity: 'sale',
        action: `receivable.settle:${id}`,
      }), async (tx) => {
        const r = await tx.query(
          `SELECT * FROM "sales" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
          [id, tenant]
        );
        const row = r.rows[0];
        if (!row) return notFound('未找到该销售单');
        if (row.status === 'cancelled') return fail('已作废的销售单不能核销');

        const d = deriveReceivable(row);
        if (d.settleable <= 0.005) return fail('该单已无未核销应收');
        if (amount > d.settleable + 0.005) {
          return fail(`可核销金额不足，最多可核销 ${d.settleable.toFixed(2)} 元`);
        }

        const newSettled = round2(d.settledAmount + amount);
        const settlementStatus = newSettled >= d.totalDue - 0.005 ? 'settled' : 'partial';

        const upd = await tx.query(
          `UPDATE "sales" SET
             "settledAmount" = $2,
             "settlementStatus" = $3,
             "settledBy" = $4,
             "settledAt" = now(),
             "settledNote" = $5,
             "updated" = now()
           WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $7 AND "settledAmount" = $6::numeric`,
          [id, newSettled, settlementStatus, ctx.admin._id, body.note || null, d.settledAmount, tenant]
        );
        if ((upd.rowCount ?? 0) === 0) {
          return fail('核销失败：单据已被其他操作修改，请刷新后重试', 409);
        }

        await tx.query(
          `INSERT INTO "receivablesettlements"
           ("_id","removed","tenant_id","createdBy","sale","amount","note","date","updated","created")
           VALUES ($1,false,$2,$3,$4,$5,$6,now(),now(),now())`,
          [genId(), tenant, ctx.admin._id, id, amount, body.note || null]
        );

        const updated = await tx.query(
          `SELECT * FROM "sales" WHERE "_id" = $1 AND "tenant_id" = $2`,
          [id, tenant]
        );
        return ok(
          updated.rows[0],
          settlementStatus === 'settled'
            ? '回款已全部核销'
            : `已核销 ${amount.toFixed(2)} 元，剩余可核销 ${round2(d.settleable - amount).toFixed(2)} 元`
        );
      });
    } catch (err: any) {
      return fail(err.message || '核销失败', err.status || 500, err.detail);
    }
  }

  if (action === 'receipt') {
    // 确认回单
    const status = body.status === 'rejected' || body.action === 'reject' ? 'rejected' : 'confirmed';
    try {
      return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
        entity: 'sale',
        action: `receivable.receipt:${id}`,
      }), async (tx) => {
        // 历史实现是裸 UPDATE：单据不存在也返回成功，且与作废/审核并发时会互相覆盖
        const r = await tx.query(
          `SELECT "receiptStatus" FROM "sales"
           WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
          [id, tenant]
        );
        const row0 = r.rows[0];
        if (!row0) throw Object.assign(new Error('未找到该销售单'), { status: 404 });
        if (row0.receiptStatus === status) {
          return ok(row0, '该单已是此回单状态，无需重复操作');
        }
        await tx.query(
          `UPDATE "sales" SET
             "receiptStatus" = $2,
             "receiptConfirmedBy" = $3,
             "receiptConfirmedAt" = now(),
             "receiptNote" = $4,
             "updated" = now()
           WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $5`,
          [id, status, ctx.admin._id, body.note || null, tenant]
        );
        const row = (await tx.query(
          `SELECT * FROM "sales" WHERE "_id" = $1 AND "tenant_id" = $2`,
          [id, tenant]
        )).rows[0];
        return ok(row, status === 'confirmed' ? '回单已确认' : '回单已驳回');
      });
    } catch (err: any) {
      return fail(err.message || '回单确认失败', err.status || 500, err.detail);
    }
  }

  // 默认：确认应收（与审批中心 decide 同口径：自审隔离 + 幂等 + 行锁）
  const wantStatus = body.status === 'rejected' || body.action === 'reject' ? 'rejected' : 'confirmed';
  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'sale',
      action: `receivable.confirm:${id}`,
    }), async (tx) => {
      const r = await tx.query(
        `SELECT "receivableStatus", "createdBy" FROM "sales"
         WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const row = r.rows[0];
      if (!row) throw Object.assign(new Error('未找到该销售单'), { status: 404 });
      const cur = String(row.receivableStatus || 'pending');
      if (cur === wantStatus) {
        return ok(null, wantStatus === 'confirmed' ? '应收已确认，无需重复操作' : '应收已驳回，无需重复操作');
      }
      if (cur === 'confirmed' || cur === 'rejected') {
        throw Object.assign(new Error(`该单应收当前状态为「${cur}」，不能再${wantStatus === 'confirmed' ? '确认' : '驳回'}`), { status: 400 });
      }
      // 职责分离（CAP-GAP-026 security.check_sod）：应收确认与价格审核同口径，SoD 注册表统一强制
      checkSod(ctx.admin, 'sale.receivable', row.createdBy);
      await tx.query(
        `UPDATE "sales" SET
           "receivableStatus" = $2,
           "receivableConfirmedBy" = $3,
           "receivableConfirmedAt" = now(),
           "receivableNote" = $4,
           "updated" = now()
         WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $5`,
        [id, wantStatus, ctx.admin._id, body.note || null, tenant]
      );
      const updated = await tx.query(
        `SELECT * FROM "sales" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [id, tenant]
      );
      return ok(updated.rows[0], wantStatus === 'confirmed' ? '应收已确认' : '应收已驳回');
    });
  } catch (err: any) {
    return fail(err.message || '操作失败', err.status || 500, err.detail);
  }
}
