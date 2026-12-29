/**
 * 贷项凭证（CAP-GAP-020 returns.credit_note）：
 * 销售退货财务确认（confirmed）时按原销售行项目精确反冲：
 *   - 收入：行金额取负（quantity × price × -1）
 *   - 销项税：按行收入 × 税率（settings.tax_rate，缺省 0）取负
 *   - 成本：quantity × costPrice 取负
 * 贷项凭证独立留存（creditnotes），供财务冲销与审计。
 *
 * 多租户：所有查询与写入带 tenant_id，租户来自 JWT（resolveTenant）。
 */
import type { NextResponse } from 'next/server';
import { query, queryOne, withTransaction } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { genId, round2, round4 } from '@/lib/db/num';
import { toCents, centsToNumber, mulCents } from '@/lib/db/money';
import { allocateNumber } from '@/lib/db/counter';
import type { Ctx } from '@/lib/http/crudHandler';

/** 读取税率设置（settings.tax_rate，全局配置缺省 0）。 */
async function readTaxRate(): Promise<number> {
  const row = await queryOne<any>(
    `SELECT "settingValue" FROM "settings" WHERE "settingKey" = 'tax_rate' LIMIT 1`
  );
  const raw = Number(row?.settingValue);
  return Number.isFinite(raw) ? raw : 0;
}

/** 贷项凭证生成（事务内调用）：按退货行项目精确反冲收入/税/成本。 */
export async function generateInTx(tx: any, tenant: string, returnRow: any, adminId: string): Promise<string> {
  const taxRate = await readTaxRate();
  const items = (returnRow.items || []).map((it: any) => {
    const qty = Number(it.quantity) || 0;
    const price = Number(it.price) || 0;
    const costPrice = Number(it.costPrice) || 0;
    const revenueCents = mulCents(qty, toCents(price));          // 正数收入（分）
    const taxCents = Math.round(revenueCents * taxRate / 100);   // 销项税（分）
    const costCents = mulCents(qty, toCents(costPrice));         // 成本（分）
    return {
      product: it.product,
      barcode: it.barcode || '',
      name: it.name || '',
      quantity: round4(qty),
      unitPrice: round4(price),
      amount: centsToNumber(revenueCents) * -1,                 // 反冲收入（负）
      taxRate: round2(taxRate),
      taxAmount: centsToNumber(taxCents) * -1,                   // 反冲销项税（负）
      costAmount: centsToNumber(costCents) * -1,                 // 反冲成本（负）
    };
  });
  const totalAmount = round2(items.reduce((s: number, i: any) => s + Number(i.amount), 0));
  const taxAmount = round2(items.reduce((s: number, i: any) => s + Number(i.taxAmount), 0));
  const costAmount = round2(items.reduce((s: number, i: any) => s + Number(i.costAmount), 0));

  const last = await tx.query(
    `SELECT "number" FROM "creditnotes" WHERE "tenant_id" = $1 ORDER BY "created" DESC LIMIT 1`,
    [tenant]
  );
  const seq = allocateNumber('creditNote', Number(String(last.rows[0]?.number || '0').split('-')[1]) || 0);
  const number = `CN-${String(seq).padStart(5, '0')}`;
  const id = genId();
  await tx.query(
    `INSERT INTO "creditnotes"
       ("_id","removed","tenant_id","number","sale","return","client","items","totalAmount","taxAmount","costAmount","status","date","createdBy","updated","created")
       VALUES ($1,false,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,'issued',$11,$12,now(),now())`,
    [id, tenant, number, returnRow.sale || null, returnRow._id, returnRow.client || null, JSON.stringify(items), totalAmount, taxAmount, costAmount, returnRow.date ? new Date(returnRow.date) : new Date(), adminId]
  );
  return id;
}

/** 贷项凭证列表（含销售单号/客户/退货单号）。 */
export async function list(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const rows = await query(
    `SELECT c.*, s."number" AS "saleNumber", r."number" AS "returnNumber", cl."name" AS "clientName"
     FROM "creditnotes" c
     LEFT JOIN "sales" s ON s."_id" = c."sale" AND s."tenant_id" = c."tenant_id"
     LEFT JOIN "salesreturns" r ON r."_id" = c."return" AND r."tenant_id" = c."tenant_id"
     LEFT JOIN "clients" cl ON cl."_id" = c."client" AND cl."tenant_id" = c."tenant_id"
     WHERE c."removed" = false AND c."tenant_id" = $1
     ORDER BY c."date" DESC NULLS LAST, c."created" DESC`,
    [tenant]
  );
  return ok(rows, '贷项凭证获取成功');
}

/** 贷项凭证作废（creditnote/void/:id）。 */
export async function voidNote(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  try {
    return await withTransaction(async (tx) => {
      const r = await tx.query(
        `UPDATE "creditnotes" SET "status" = 'void', "updated" = now()
         WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 AND "status" = 'issued'`,
        [id, tenant]
      );
      if ((r.rowCount ?? 0) === 0) throw Object.assign(new Error('未找到该贷项凭证或已作废'), { status: 404 });
      const row = await tx.query(`SELECT * FROM "creditnotes" WHERE "_id" = $1`, [id]);
      return ok(row.rows[0], '贷项凭证已作废');
    });
  } catch (err: any) {
    return fail(err.message || '作废失败', err.status || 500);
  }
}
