/**
 * 供应商发票与三单匹配（CAP-GAP-012 finance.match_bill）：
 * 采购订单（PO）→ 收货单（inventories 收货流水）→ 供应商发票（supplierinvoices）。
 * 按数量/单价容差匹配：全部通过 → 生成应付（paymentouts）；任一差异超容差 → 差异挂起（status=exception）。
 *
 * 多租户：所有查询与写入带 tenant_id，租户来自 JWT（resolveTenant）。
 */
import type { NextResponse } from 'next/server';
import { query, queryOne, execute, withTransaction } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { genId, round2, round4 } from '@/lib/db/num';
import { toCents, centsToNumber, mulCents, sumCents } from '@/lib/db/money';
import { resolveDocumentCurrency } from '@/lib/db/currency';
import type { Ctx } from '@/lib/http/crudHandler';

/** 供应商发票创建：关联采购单，明细 = 发票行（商品/数量/单价）。 */
export async function createInvoice(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const supplier = String(body.supplier || '');
  const purchase = String(body.purchase || '');
  const items = Array.isArray(body.items) ? body.items : [];
  if (!supplier) return fail('请选择供应商', 400);
  if (!purchase) return fail('请关联采购单', 400);
  if (!items.length) return fail('发票明细不能为空', 400);

  const purchaseRow = await queryOne<any>(
    `SELECT * FROM "purchases" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2`,
    [purchase, tenant]
  );
  if (!purchaseRow) return fail('未找到该采购单', 404);

  const totalAmountCents = sumCents(items.map((it: any) => mulCents(Number(it.quantity) || 0, toCents(Number(it.unitPrice) || 0))));
  const totalAmount = centsToNumber(totalAmountCents);
  const docCurrency = await resolveDocumentCurrency(body, tenant);
  const id = genId();

  try {
    return await withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO "supplierinvoices"
           ("_id","removed","tenant_id","supplier","purchase","number","items","totalAmount","currency","exchangeRate","status","date","createdBy","updated","created")
           VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10,$11,now(),now())`,
        [id, tenant, supplier, purchase, String(body.number || ''), JSON.stringify(items), totalAmount, docCurrency.currency, docCurrency.exchangeRate, body.date ? new Date(body.date) : new Date(), ctx.admin._id]
      );
      const row = await tx.query(`SELECT * FROM "supplierinvoices" WHERE "_id" = $1`, [id]);
      return ok(row.rows[0], '供应商发票已创建（待三单匹配）');
    });
  } catch (err: any) {
    return fail(err.message || '发票创建失败', err.status || 500);
  }
}

/** 收货数量（按采购单 + 商品聚合：inventories 收货流水）。 */
async function receivedQtyMap(purchaseId: string, tenant: string): Promise<Map<string, number>> {
  const rows = await query<any>(
    `SELECT "product", COALESCE(SUM("quantity"),0)::numeric(18,4) AS q
     FROM "inventories"
     WHERE "removed" = false AND "tenant_id" = $1 AND "sourceType" = 'purchase' AND "sourceId" = $2
     GROUP BY "product"`,
    [tenant, purchaseId]
  );
  const map = new Map<string, number>();
  for (const r of rows) map.set(String(r.product), round4(Number(r.q)));
  return map;
}

/** 三单匹配（supplierinvoice/match/:id）：按数量/单价容差判定，生成应付或差异挂起。 */
export async function match(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const qtyPct = Math.max(0, Number(body.qtyTolerancePct ?? 5) || 0);
  const pricePct = Math.max(0, Number(body.priceTolerancePct ?? 3) || 0);

  try {
    return await withTransaction(async (tx) => {
      const invRow = await tx.query(
        `SELECT * FROM "supplierinvoices" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const inv = invRow.rows[0];
      if (!inv) throw Object.assign(new Error('未找到该发票或已删除'), { status: 404 });
      if (inv.status !== 'pending') {
        throw Object.assign(new Error(`该发票已${inv.status === 'matched' ? '匹配通过并生成应付' : '差异挂起'}，无需重复匹配`), { status: 400 });
      }

      const poRow = await tx.query(
        `SELECT * FROM "purchases" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [inv.purchase, tenant]
      );
      const po = poRow.rows[0];
      if (!po) throw Object.assign(new Error('关联的采购单不存在'), { status: 404 });

      // 收货数量（事务内读取未提交收货流水）
      const recvRows = await tx.query(
        `SELECT "product", COALESCE(SUM("quantity"),0)::numeric(18,4) AS q
         FROM "inventories"
         WHERE "removed" = false AND "tenant_id" = $1 AND "sourceType" = 'purchase' AND "sourceId" = $2
         GROUP BY "product"`,
        [tenant, inv.purchase]
      );
      const recvMap = new Map<string, number>();
      for (const r of recvRows.rows) recvMap.set(String(r.product), round4(Number(r.q)));

      const details: any[] = [];
      let allMatched = true;
      for (const it of inv.items || []) {
        const product = String(it.product || '');
        const poItem = (po.items || []).find((x: any) => String(x.product) === product);
        const poQty = round4(Number(poItem?.quantity) || 0);
        const poPrice = Number(poItem?.costPrice) || 0;
        const invQty = round4(Number(it.quantity) || 0);
        const invPrice = Number(it.unitPrice) || 0;
        const recvQty = recvMap.get(product) ?? 0;

        const qtyDiff = round4(invQty - recvQty);
        const qtyTol = round4(poQty * qtyPct / 100);
        const priceDiff = round2(invPrice - poPrice);
        const priceTol = round2(Math.abs(poPrice) * pricePct / 100);
        const matched = Math.abs(qtyDiff) <= qtyTol + 0.0001 && Math.abs(priceDiff) <= priceTol + 0.005;
        if (!matched) allMatched = false;
        details.push({
          product,
          poQty,
          recvQty,
          invQty,
          poPrice,
          invPrice,
          qtyDiff,
          qtyTolerance: qtyTol,
          priceDiff,
          priceTolerance: priceTol,
          status: matched ? 'matched' : 'exception',
        });
      }

      if (allMatched) {
        // 匹配通过：生成应付（paymentouts）+ 采购单已付金额原子累加
        const paymentId = genId();
        const upd = await tx.query(
          `UPDATE "purchases" SET
             "paidAmount" = COALESCE("paidAmount",0) + $2,
             "payments" = COALESCE("payments",'[]'::jsonb) || to_jsonb($3::text),
             "updated" = now()
           WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $4 AND "status" = 'received'
             AND COALESCE("paidAmount",0) + $2 <= COALESCE("totalAmount",0) - COALESCE("returnedAmount",0) + 0.005`,
          [inv.purchase, inv.totalAmount, paymentId, tenant]
        );
        if ((upd.rowCount ?? 0) === 0) {
          throw Object.assign(new Error('匹配通过但应付超额（采购单已付金额已达上限），无法生成应付'), { status: 400 });
        }
        await tx.query(
          `INSERT INTO "paymentouts"
             ("_id","removed","tenant_id","createdBy","supplier","purchase","payToName","date","amount","method","currency","exchangeRate","ref","description","updated","created")
             VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now(),now())`,
          [paymentId, tenant, ctx.admin._id, inv.supplier, inv.purchase, '', inv.date ? new Date(inv.date) : new Date(), inv.totalAmount, '', inv.currency || 'CNY', inv.exchangeRate || 1, inv.number || `发票匹配:${id}`, `三单匹配通过生成的应付（发票 ${inv.number || id}）`]
        );
        const paid = round2(Number((await tx.query(`SELECT "paidAmount" FROM "purchases" WHERE "_id" = $1`, [inv.purchase])).rows[0]?.paidAmount));
        const payableBase = round2(Number(po.totalAmount) - Number(po.returnedAmount));
        const payableStatus = paid >= payableBase - 0.005 ? 'settled' : paid > 0 ? 'partial' : 'open';
        await tx.query(
          `UPDATE "purchases" SET "payableStatus" = $2 WHERE "_id" = $1 AND "tenant_id" = $3`,
          [inv.purchase, payableStatus, tenant]
        );
        await tx.query(
          `UPDATE "supplierinvoices" SET "status" = 'matched', "matchResult" = $2, "payableId" = $3, "updated" = now() WHERE "_id" = $1`,
          [id, JSON.stringify({ tolerance: { qtyPct, pricePct }, details }), paymentId]
        );
        const row = await tx.query(`SELECT * FROM "supplierinvoices" WHERE "_id" = $1`, [id]);
        return ok(row.rows[0], `三单匹配通过，已生成应付 ${inv.totalAmount} 元（付款单 ${paymentId}）`);
      }

      // 差异挂起：记录差异明细，不生成应付
      await tx.query(
        `UPDATE "supplierinvoices" SET "status" = 'exception', "matchResult" = $2, "updated" = now() WHERE "_id" = $1`,
        [id, JSON.stringify({ tolerance: { qtyPct, pricePct }, details })]
      );
      const row = await tx.query(`SELECT * FROM "supplierinvoices" WHERE "_id" = $1`, [id]);
      const exceptions = details.filter((d) => d.status === 'exception');
      return fail(`三单匹配发现 ${exceptions.length} 项差异超容差，已差异挂起（不生成应付）：${exceptions.map((d) => `${d.product} 数量差 ${d.qtyDiff}/容差 ${d.qtyTolerance}、单价差 ${d.priceDiff}/容差 ${d.priceTolerance}`).join('；')}`, 200, { invoice: row.rows[0] });
    });
  } catch (err: any) {
    return fail(err.message || '匹配失败', err.status || 500);
  }
}

/** 供应商发票列表（含供应商名与匹配状态）。 */
export async function list(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const rows = await query(
    `SELECT i.*, s."name" AS "supplierName", p."number" AS "purchaseNumber"
     FROM "supplierinvoices" i
     LEFT JOIN "suppliers" s ON s."_id" = i."supplier" AND s."tenant_id" = i."tenant_id"
     LEFT JOIN "purchases" p ON p."_id" = i."purchase" AND p."tenant_id" = i."tenant_id"
     WHERE i."removed" = false AND i."tenant_id" = $1
     ORDER BY i."date" DESC NULLS LAST, i."created" DESC`,
    [tenant]
  );
  return ok(rows, '供应商发票获取成功');
}
