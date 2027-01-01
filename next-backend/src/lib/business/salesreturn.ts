/**
 * 销售退货业务逻辑（原生 pg + 事务）。
 *
 * 完整闭环：
 *   1. 创建退货单：校验原单可退数量/金额 → 回补库存 + 生成入库流水（财务态 pending）
 *   2. 财务确认（finance / 审批中心）：冲减关联销售单应收
 *   3. 财务驳回：反向扣回已回补的库存并冲销入库流水，避免「货没退回来、库存却多了」
 *
 * 2026-11-19 增强：
 *   - 必须关联原销售单；
 *   - 退货数量 ≤ 原单已售数量 − 已退数量（含待财务确认的退货单）；
 *   - 退货金额 + 已冲减 ≤ 原单金额。
 */
import { NextResponse } from 'next/server';
import { queryOne, withTransaction } from '@/lib/db/pool';
import { allocateNumber } from '@/lib/db/counter';
import { genId, round2, round4 } from '@/lib/db/num';
import { toCents, centsToNumber, mulCents, sumCents } from '@/lib/db/money';
import { resolveTenant, DEFAULT_TENANT } from '@/lib/db/tenant';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { recalcSettlement } from './settlement';
import { generateInTx } from './creditnote';
import { runBusinessTransaction, buildBusinessTxMeta } from '@/lib/business-integrity/transaction';
import { BusinessIntegrityError } from '@/lib/business-integrity/types';
import { postJournalEntry, postReversalVoucher, ACCOUNTS } from '@/lib/business-integrity/domain-invariants/finance';
import type { Ctx } from '@/lib/http/crudHandler';

/** 反向扣回退货入库的库存，并冲销入库流水（幂等：流水已冲销则直接返回） */
export async function rollbackInTx(tx: any, returnId: string, tenant: string = DEFAULT_TENANT) {
  const flows = await tx.query(
    `SELECT * FROM "inventories"
     WHERE "removed" = false AND "sourceType" = 'saleReturn' AND "sourceId" = $1 AND "tenant_id" = $2`,
    [returnId, tenant]
  );
  if (!flows.rows.length) return { rolled: false, message: '库存已回滚，无需重复处理' };

  for (const f of flows.rows) {
    const qty = Number(f.quantity) || 0;
    if (qty <= 0) continue;
    // B-063 口径统一：products.stock 为全仓合计，非默认仓退货回补同样冲销（历史漂移由对账发现修复）
    const upd = await tx.query(
      `UPDATE "products" SET "stock" = COALESCE("stock",0) - $2, "updated" = now()
       WHERE "_id" = $1 AND "tenant_id" = $3 AND COALESCE("stock",0) >= $2`,
      [f.product, qty, tenant]
    );
    if ((upd.rowCount ?? 0) === 0) {
      throw Object.assign(
        new Error(`商品「${f.productName || f.product}」当前库存不足，已回补的 ${qty} 件可能已售出，无法回滚本次退货`),
        { status: 400 }
      );
    }
  }
  await tx.query(
    `UPDATE "inventories" SET "removed" = true
     WHERE "sourceType" = 'saleReturn' AND "sourceId" = $1 AND "tenant_id" = $2`,
    [returnId, tenant]
  );
  return { rolled: true, message: '库存已回滚' };
}

/** 供审批中心驳回分支复用：独立事务版 */
export async function rollbackReturnStock(returnId: string, tenant: string = DEFAULT_TENANT): Promise<{ rolled: boolean; message: string }> {
  return withTransaction((tx: any) => rollbackInTx(tx, returnId, tenant));
}

/** 原单可退数量表：已售 − 已退（排除已驳回的退货单） */
async function returnedQtyMap(tx: any, saleId: string, tenant: string = DEFAULT_TENANT) {
  const map = new Map<string, number>();
  const rows = await tx.query(
    `SELECT "items" FROM "salesreturns"
     WHERE "sale" = $1 AND "removed" = false AND "tenant_id" = $2
       AND COALESCE("financeStatus",'pending') <> 'rejected'`,
    [saleId, tenant]
  );
  for (const r of rows.rows) {
    for (const it of r.items || []) {
      const pid = String(it.product || '');
      if (!pid) continue;
      map.set(pid, (map.get(pid) || 0) + Number(it.quantity || 0));
    }
  }
  return map;
}

export async function create(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const { client, items, date, reason, sale: saleId } = body;
  if (!client) return fail('请选择客户');
  if (!saleId) return fail('请选择原销售单：退货必须关联原单，才能冲减应收并校验可退数量');
  if (!items || !Array.isArray(items) || items.length === 0) return fail('退货明细不能为空');

  const prepared: any[] = [];
  const failures: { row: number; barcode: string; reason: string }[] = [];

  for (let i = 0; i < items.length; i++) {
    const it = items[i] || {};
    const quantity = round4(Number(it.quantity));
    // 单价最终按原单加权反算，这里允许前端不传；仅拦截显式传入的非法/负数
    const price = Number(it.price ?? 0);
    if (!quantity || quantity <= 0) { failures.push({ row: i + 1, barcode: it.barcode || '', reason: '数量无效' }); continue; }
    if (Number.isNaN(price) || price < 0) { failures.push({ row: i + 1, barcode: it.barcode || '', reason: '单价无效' }); continue; }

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

    prepared.push({
      productId: product._id, barcode: product.barcode || '', name: product.name,
      quantity, price, costPrice: Number(product.costPrice) || 0, amount: round2(quantity * price),
    });
  }

  if (failures.length) {
    return fail(failures.map((f) => `第${f.row}行 ${f.barcode || ''} ${f.reason}`).join('；'), 400, { failures });
  }

  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'salesreturn',
      action: 'create',
    }), async (tx, scope) => {
      const saleRes = await tx.query(
        `SELECT * FROM "sales" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [saleId, tenant]
      );
      const sale = saleRes.rows[0];
      if (!sale) throw Object.assign(new Error('未找到原销售单，无法创建退货'), { status: 404 });
      if (sale.status === 'cancelled') throw Object.assign(new Error('原销售单已作废，不能退货'), { status: 400 });

      // 按商品校验可退数量，并记录原单单价（退货单价锁定原单，不接受前端改价）
      const soldMap = new Map<string, number>();
      const soldAmountMap = new Map<string, number>();
      // 原单成本快照：退货必须按原单 costPrice 回冲，而不是当前 product.costPrice。
      // 采购调价后若取当前成本，毛利与存货金额会同时失真且无法追溯。
      const soldCostMap = new Map<string, { qty: number; cost: number }>();
      for (const it of sale.items || []) {
        const pid = typeof it.product === 'object' && it.product ? String(it.product._id || '') : String(it.product || '');
        if (!pid) continue;
        const q = Number(it.quantity || 0);
        soldMap.set(pid, (soldMap.get(pid) || 0) + q);
        soldAmountMap.set(pid, (soldAmountMap.get(pid) || 0) + q * (Number(it.price) || 0));
        const prev = soldCostMap.get(pid) || { qty: 0, cost: 0 };
        prev.qty += q;
        prev.cost += q * (Number(it.costPrice) || 0);
        soldCostMap.set(pid, prev);
      }
      const alreadyMap = await returnedQtyMap(tx, saleId, tenant);
      const missing: string[] = [];
      for (const p of prepared) {
        const sold = soldMap.get(String(p.productId)) || 0;
        if (sold <= 0) { missing.push(`「${p.name}」不在原销售单中`); continue; }
        const already = alreadyMap.get(String(p.productId)) || 0;
        const left = sold - already;
        if (p.quantity > left) missing.push(`「${p.name}」可退 ${Math.max(0, left)} 件，本次申请 ${p.quantity} 件`);
      }
      if (missing.length) throw new BusinessIntegrityError(`退货数量超出可退范围：${missing.join('；')}`, { status: 400, invariantCode: 'SAL-01' });

      // 锁定退货单价 = 原单该商品加权平均单价，防止前端改价逃税/虚增冲减
      for (const p of prepared) {
        const sold = soldMap.get(String(p.productId)) || 0;
        const soldAmt = soldAmountMap.get(String(p.productId)) || 0;
        p.price = sold > 0 ? round2(soldAmt / sold) : p.price;
        p.amount = round2(p.quantity * p.price);
        // 成本同样锁定原单快照；历史单据没有 costPrice 时保留商品当前成本兜底
        const snap = soldCostMap.get(String(p.productId));
        if (snap && snap.qty > 0 && snap.cost > 0) {
          p.costPrice = round4(snap.cost / snap.qty);
        }
      }
      const totalAmountCents = sumCents(prepared.map((p) => mulCents(p.quantity, toCents(p.price))));
      const totalCostCents = sumCents(prepared.map((p) => mulCents(p.quantity, toCents(p.costPrice))));
      const totalAmount = centsToNumber(totalAmountCents);
      const totalCost = centsToNumber(totalCostCents);

      // 金额上限：累计冲减不得超过原单金额
      const capped = round2(Number(sale.totalAmount || 0) - Number(sale.returnDeducted || 0));
      if (totalAmount > capped + 0.005) {
        throw Object.assign(
          new Error(`退货金额 ${totalAmount} 超过原单可退金额 ${capped}（原单 ${round2(Number(sale.totalAmount || 0))}，已冲减 ${round2(Number(sale.returnDeducted || 0))}）`),
          { status: 400 }
        );
      }

      const last = await tx.query(
        `SELECT "number" FROM "salesreturns" WHERE "tenant_id" = $1 ORDER BY "number" DESC NULLS LAST LIMIT 1`,
        [tenant]
      );
      const number = await allocateNumber('salesReturn', Number(last.rows[0]?.number) || 0);

      // 回补库存（B-063 口径统一：products.stock 为全仓合计，各仓回补都计入，与出库/作废一致）
      const retWh = String(body.warehouse || 'default').trim() || 'default';
      for (const p of prepared) {
        scope.trackProduct(p.productId);
        await tx.query(
          `UPDATE "products" SET "stock" = COALESCE("stock",0) + $2, "updated" = now()
           WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $3`,
          [p.productId, p.quantity, tenant]
        );
      }

      const returnId = genId();
      const itemsJson = prepared.map((p) => ({
        product: p.productId, barcode: p.barcode, name: p.name, quantity: p.quantity, price: p.price, costPrice: p.costPrice, amount: p.amount,
      }));
      await tx.query(
        `INSERT INTO "salesreturns"
         ("_id","removed","tenant_id","number","client","sale","date","items","totalAmount","totalCost","reason","warehouseStatus","financeStatus","status","createdBy","updated","created")
         VALUES ($1,false,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,'confirmed','pending','pending',$11,now(),now())`,
        [returnId, tenant, number, client, saleId, date ? new Date(date) : new Date(), JSON.stringify(itemsJson), totalAmount, totalCost, reason?.trim() || null, ctx.admin._id]
      );

      // 生成入库流水（销售退货回补，仓维度）
      for (const p of prepared) {
        await tx.query(
          `INSERT INTO "inventories"
           ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","sourceType","sourceId","sourceNumber","unitCost","date","note","updated","created")
           VALUES ($1,false,$2,$3,$4,'in',$5,$6,'saleReturn',$7,$8,$9,$10,$11,now(),now())`,
          [genId(), tenant, ctx.admin._id, p.productId, p.quantity, retWh, returnId, number, p.costPrice, date ? new Date(date) : new Date(), `销售退货单:${returnId}，${p.name}`]
        );
      }

      // 退货成本凭证（FIN-01）：借 库存商品 / 贷 主营业务成本（货物回仓、成本回冲，B-064 板块二）
      if (totalCost > 0) {
        const costVoucherId = await postJournalEntry(tx, {
          tenantId: tenant,
          sourceType: 'salesreturn_cost',
          sourceId: returnId,
          date: date ? new Date(date) : new Date(),
          lines: [
            { accountCode: ACCOUNTS.INVENTORY.code, accountName: ACCOUNTS.INVENTORY.name, debit: totalCost, memo: `退货回仓 #${number}` },
            { accountCode: ACCOUNTS.COGS.code, accountName: ACCOUNTS.COGS.name, credit: totalCost, memo: '冲回销售成本' },
          ],
          memo: `销售退货成本凭证 #${number}`,
          createdBy: ctx.admin._id,
        });
        scope.trackVoucher(costVoucherId);
      }

      const created = await tx.query(
        `SELECT * FROM "salesreturns" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [returnId, tenant]
      );
      return ok(created.rows[0], `销售退货单创建成功，合计 ${totalAmount}，待财务确认后冲减应收`);
    });
  } catch (err: any) {
    return fail(err.message || '创建销售退货单失败', err.status || 500);
  }
}

/** 财务确认/驳回销售退货 */
export async function finance(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'salesreturn',
      action: `finance:${id}`,
    }), async (tx, scope) => {
      const r = await tx.query(
        `SELECT * FROM "salesreturns" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const row = r.rows[0];
      if (!row) throw Object.assign(new Error('未找到该销售退货单'), { status: 404 });

      const approve = body.status !== 'rejected';
      // 幂等保护：重复确认不能重复冲减应收，重复驳回不能重复回滚库存
      const alreadyConfirmed = row.financeStatus === 'confirmed';
      const alreadyRejected = row.financeStatus === 'rejected';
      if ((approve && alreadyConfirmed) || (!approve && alreadyRejected)) {
        return ok(row, '该退货单财务状态已处理，无需重复操作');
      }

      await tx.query(
        `UPDATE "salesreturns" SET "financeStatus" = $2::varchar, "status" = $2::varchar,
           "financeBy" = $3, "financeAt" = now(), "financeNote" = $4, "updated" = now()
         WHERE "_id" = $1 AND "tenant_id" = $5`,
        [id, approve ? 'confirmed' : 'rejected', ctx.admin._id, body.note || null, tenant]
      );

      if (approve) {
        // 冲减关联销售单应收
        if (row.sale) {
          const totalAmount = round2(Number(row.totalAmount));
          await tx.query(
            `UPDATE "sales" SET "returnDeducted" = COALESCE("returnDeducted",0) + $2, "updated" = now()
             WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $3`,
            [row.sale, totalAmount, tenant]
          );
          const s2 = (await tx.query(
            `SELECT * FROM "sales" WHERE "_id" = $1 AND "tenant_id" = $2`,
            [row.sale, tenant]
          )).rows[0];
          if (s2) {
            const paid = round2(Number(s2.paidAmount));
            const payableBase = round2(Number(s2.totalAmount) - Number(s2.returnDeducted));
            const paymentStatus = payableBase <= 0 ? 'paid' : paid >= payableBase - 0.005 ? 'paid' : paid > 0 ? 'partially' : 'unpaid';
            await tx.query(
              `UPDATE "sales" SET "paymentStatus" = $2 WHERE "_id" = $1 AND "tenant_id" = $3`,
              [row.sale, paymentStatus, tenant]
            );
            // 退货冲减后重算核销额与状态：已核销超过新应收的部分自动回退（负数流水自动补写）
            await recalcSettlement(
              tx,
              row.sale,
              {
                operatorId: ctx.admin._id,
                note: '销售退货确认，冲减应收回退核销',
              },
              tenant
            );
            // 生成贷项凭证（CAP-GAP-020 returns.credit_note）：按原销售行项目精确反冲收入、销项税与成本
            await generateInTx(tx, tenant, row, ctx.admin._id);

            // 退货收入冲减凭证（FIN-01）：借 主营业务收入 / 贷 应收账款（B-064 板块二）
            const revenue = round2(Number(row.totalAmount) || 0);
            if (revenue > 0) {
              const revenueVoucherId = await postJournalEntry(tx, {
                tenantId: tenant,
                sourceType: 'salesreturn_revenue',
                sourceId: id,
                date: row.date ? new Date(row.date) : new Date(),
                lines: [
                  { accountCode: ACCOUNTS.REVENUE.code, accountName: ACCOUNTS.REVENUE.name, debit: revenue, memo: `退货冲减收入 #${row.number || id}` },
                  { accountCode: ACCOUNTS.AR.code, accountName: ACCOUNTS.AR.name, credit: revenue, memo: '冲减应收账款' },
                ],
                memo: `销售退货收入凭证 #${row.number || id}`,
                createdBy: ctx.admin._id,
              });
              scope.trackVoucher(revenueVoucherId);
            }
          }
        }
      } else if (row.warehouseStatus === 'confirmed') {
        // 驳回：把创建时回补的库存反向扣回，保证账实一致
        await rollbackInTx(tx, id, tenant);
        // 库存再次出库：同步冲销退货成本凭证（FIN-02）
        const costReversed = await postReversalVoucher(
          tx,
          { tenant_id: tenant, source_type: 'salesreturn_cost', source_id: id },
          { createdBy: ctx.admin._id, memo: `退货驳回，冲销退货成本凭证 ${row.number || id}` }
        );
        scope.trackVoucher(costReversed);
      }

      const updated = await tx.query(
        `SELECT * FROM "salesreturns" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [id, tenant]
      );
      return ok(updated.rows[0], approve ? '退货已确认，应收已冲减' : '退货已驳回，库存已回滚');
    });
  } catch (err: any) {
    return fail(err.message || '操作失败', err.status || 500);
  }
}

/**
 * 删除销售退货单（与创建/确认对称反向，避免删除后库存虚增、应收虚减）：
 *   - 已财务确认：回冲原销售单 returnDeducted，重算 paymentStatus 与核销额
 *   - 所有状态：回滚创建时回补的库存（rollbackInTx 幂等，已驳回过则自动跳过）
 *   - 最后软删单据
 */
export async function remove(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  try {
    return await runBusinessTransaction(buildBusinessTxMeta(ctx, {
      entity: 'salesreturn',
      action: `remove:${id}`,
    }), async (tx, scope) => {
      const r = await tx.query(
        `SELECT * FROM "salesreturns" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const row = r.rows[0];
      if (!row) throw Object.assign(new Error('未找到该销售退货单'), { status: 404 });

      // 已财务确认：反向冲减原销售单应收（与 finance 确认分支对称）
      if (row.financeStatus === 'confirmed' && row.sale) {
        const totalAmount = round2(Number(row.totalAmount));
        await tx.query(
          `UPDATE "sales" SET "returnDeducted" = GREATEST(0, COALESCE("returnDeducted",0) - $2), "updated" = now()
           WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $3`,
          [row.sale, totalAmount, tenant]
        );
        const s2 = (await tx.query(
          `SELECT "totalAmount","paidAmount","returnDeducted" FROM "sales"
           WHERE "_id" = $1 AND "tenant_id" = $2`,
          [row.sale, tenant]
        )).rows[0];
        if (s2) {
          const paid = round2(Number(s2.paidAmount));
          const payableBase = round2(Number(s2.totalAmount) - Number(s2.returnDeducted));
          const paymentStatus = payableBase <= 0 ? 'paid' : paid >= payableBase - 0.005 ? 'paid' : paid > 0 ? 'partially' : 'unpaid';
          await tx.query(
            `UPDATE "sales" SET "paymentStatus" = $2 WHERE "_id" = $1 AND "tenant_id" = $3`,
            [row.sale, paymentStatus, tenant]
          );
          await recalcSettlement(
            tx,
            row.sale,
            {
              operatorId: ctx.admin._id,
              note: '销售退货单删除，回冲应收回退核销',
              restore: true,
            },
            tenant
          );
        }
      }

      // 回滚创建时回补的库存（幂等：pending/confirmed 回滚，rejected 已回滚过则跳过）
      await rollbackInTx(tx, id, tenant);

      // 原凭证经反向凭证冲销（FIN-02）：成本凭证必冲，收入凭证仅财务确认后存在
      const costReversed = await postReversalVoucher(
        tx,
        { tenant_id: tenant, source_type: 'salesreturn_cost', source_id: id },
        { createdBy: ctx.admin._id, memo: `销售退货删除，冲销退货成本凭证 ${row.number || id}` }
      );
      scope.trackVoucher(costReversed);
      const revenueReversed = await postReversalVoucher(
        tx,
        { tenant_id: tenant, source_type: 'salesreturn_revenue', source_id: id },
        { createdBy: ctx.admin._id, memo: `销售退货删除，冲销退货收入凭证 ${row.number || id}` }
      );
      scope.trackVoucher(revenueReversed);

      const del = await tx.query(
        `UPDATE "salesreturns" SET "removed" = true, "updated" = now()
         WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2`,
        [id, tenant]
      );
      if ((del.rowCount ?? 0) === 0) throw Object.assign(new Error('未找到该销售退货单'), { status: 404 });

      return ok(null, '销售退货单已删除，库存与应收已同步回滚');
    });
  } catch (err: any) {
    return fail(err.message || '删除失败', err.status || 500);
  }
}
