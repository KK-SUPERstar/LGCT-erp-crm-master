/**
 * 付款单业务逻辑（原生 pg + 事务 + 原子防超付）。
 */
import { NextResponse } from 'next/server';
import { execute, withTransaction } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { resolveDocumentCurrency } from '@/lib/db/currency';
import { genId, round2 } from '@/lib/db/num';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import type { Ctx } from '@/lib/http/crudHandler';

export async function create(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const amount = round2(body.amount);
  const purchaseId = body.purchase;
  const supplierId = body.supplier;
  const payToName = String(body.payToName || '').trim();

  if (!amount || amount <= 0) return fail('付款金额必须大于 0');
  if (!purchaseId && !supplierId && !payToName) return fail('请选择供应商（或关联采购单）');

  const date = body.date || new Date();

  try {
    return await withTransaction(async (tx) => {
      if (purchaseId) {
        const purchase = await tx.query(
          `SELECT * FROM "purchases" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
          [purchaseId, tenant]
        );
        const p = purchase.rows[0];
        if (!p) throw Object.assign(new Error('未找到该采购单'), { status: 404 });
        if (p.status === 'pending') throw Object.assign(new Error('该采购单尚未入库，请等仓库确认到货后再付款'), { status: 400 });
        if (p.status === 'cancelled') throw Object.assign(new Error('已作废的采购单不能付款'), { status: 400 });

        const outstanding = round2(Number(p.totalAmount) - Number(p.returnedAmount) - Number(p.paidAmount));
        if (amount > outstanding + 0.005) {
          throw Object.assign(new Error(`本单最多可付款 ${outstanding} 元`), { status: 400 });
        }

        const supplier = supplierId || (p.supplier && p.supplier._id) || p.supplier || null;
        const supplierName = (p.supplier && p.supplier.name) || '';
        const paymentId = genId();
        const docCurrency = await resolveDocumentCurrency(body, tenant);

        await tx.query(
          `INSERT INTO "paymentouts"
           ("_id","removed","tenant_id","createdBy","supplier","purchase","payToName","date","amount","method","currency","exchangeRate","ref","description","updated","created")
           VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now(),now())`,
          [paymentId, tenant, ctx.admin._id, supplier, purchaseId, payToName || supplierName, date, amount, body.method || '', docCurrency.currency, docCurrency.exchangeRate, body.ref || '', body.description || '']
        );

        // 原子防超付
        const upd = await tx.query(
          `UPDATE "purchases" SET
             "paidAmount" = COALESCE("paidAmount",0) + $2,
             "payments" = COALESCE("payments",'[]'::jsonb) || to_jsonb($3::text),
             "updated" = now()
           WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $4 AND "status" = 'received'
             AND COALESCE("paidAmount",0) + $2 <= COALESCE("totalAmount",0) - COALESCE("returnedAmount",0) + 0.005`,
          [purchaseId, amount, paymentId, tenant]
        );
        if ((upd.rowCount ?? 0) === 0) {
          await tx.query(
            `DELETE FROM "paymentouts" WHERE "_id" = $1 AND "tenant_id" = $2`,
            [paymentId, tenant]
          );
          throw Object.assign(new Error('付款失败：该单可能已被其他付款记录占用，请刷新后重试'), { status: 400 });
        }

        const p2 = (await tx.query(
          `SELECT * FROM "purchases" WHERE "_id" = $1 AND "tenant_id" = $2`,
          [purchaseId, tenant]
        )).rows[0];
        const paid = round2(Number(p2.paidAmount));
        const payableBase = round2(Number(p2.totalAmount) - Number(p2.returnedAmount));
        const payableStatus = paid >= payableBase - 0.005 ? 'settled' : paid > 0 ? 'partial' : 'open';
        await tx.query(
          `UPDATE "purchases" SET "payableStatus" = $2, "paidBy" = $3, "paidAt" = now()
           WHERE "_id" = $1 AND "tenant_id" = $4`,
          [purchaseId, payableStatus, ctx.admin._id, tenant]
        );

        const payment = (await tx.query(
          `SELECT * FROM "paymentouts" WHERE "_id" = $1 AND "tenant_id" = $2`,
          [paymentId, tenant]
        )).rows[0];
        return ok({ ...payment, payableStatus }, payableStatus === 'settled' ? `付款成功：采购单 #${p.number} 已付清` : `付款成功：采购单 #${p.number} 仍待付 ${round2(payableBase - paid)} 元`);
      }

      // 零散付款
      const paymentId = genId();
      const docCurrency = await resolveDocumentCurrency(body, tenant);
      await tx.query(
        `INSERT INTO "paymentouts"
         ("_id","removed","tenant_id","createdBy","supplier","purchase","payToName","date","amount","method","currency","exchangeRate","ref","description","updated","created")
         VALUES ($1,false,$2,$3,$4,NULL,$5,$6,$7,$8,$9,$10,$11,$12,now(),now())`,
        [paymentId, tenant, ctx.admin._id, supplierId || null, payToName, date, amount, body.method || '', docCurrency.currency, docCurrency.exchangeRate, body.ref || '', body.description || '']
      );
      const payment = (await tx.query(
        `SELECT * FROM "paymentouts" WHERE "_id" = $1 AND "tenant_id" = $2`,
        [paymentId, tenant]
      )).rows[0];
      return ok(payment, '付款登记成功');
    });
  } catch (err: any) {
    return fail(err.message || '付款失败', err.status || 500);
  }
}

/**
 * 付款冲销（软删）：必须同步回冲采购单 paidAmount / payableStatus 与 payments 列表，
 * 否则删掉付款记录后采购单仍显示已付，造成应付账实不符（与收款冲销对称）。
 */
export async function remove(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  try {
    return await withTransaction(async (tx) => {
      const r = await tx.query(
        `SELECT * FROM "paymentouts" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const pay = r.rows[0];
      if (!pay) return fail('未找到该付款记录', 404);

      const amount = round2(Number(pay.amount) || 0);
      const purchaseId = pay.purchase && typeof pay.purchase === 'string' ? pay.purchase : pay.purchase?._id;

      if (purchaseId) {
        const p = await tx.query(
          `SELECT * FROM "purchases" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
          [purchaseId, tenant]
        );
        const purchase = p.rows[0];
        if (!purchase) return fail('关联采购单不存在或已删除', 404);

        const newPaid = round2(Math.max(0, Number(purchase.paidAmount) - amount));
        const payableBase = round2(Number(purchase.totalAmount) - Number(purchase.returnedAmount));
        const payableStatus = newPaid >= payableBase - 0.005 ? 'settled' : newPaid > 0 ? 'partial' : 'open';
        await tx.query(
          `UPDATE "purchases" SET "paidAmount" = $2, "payableStatus" = $3,
             "payments" = COALESCE("payments",'[]'::jsonb) - $4::text, "updated" = now()
           WHERE "_id" = $1 AND "tenant_id" = $5`,
          [purchaseId, newPaid, payableStatus, id, tenant]
        );
      }

      await tx.query(
        `UPDATE "paymentouts" SET "removed" = true, "updated" = now() WHERE "_id" = $1 AND "tenant_id" = $2`,
        [id, tenant]
      );
      return ok(null, '付款已冲销，已同步回冲采购单应付');
    });
  } catch (err: any) {
    return fail(err.message || '付款冲销失败', err.status || 500);
  }
}
