/**
 * 供应商删除守卫：被采购/采购退货/付款/商品/报价引用时禁止删除，
 * 与客户删除守卫保持同一口径。
 */
import type { NextResponse } from 'next/server';
import { queryOne, execute } from '@/lib/db/pool';
import { ok, fail } from '@/lib/http/response';
import type { Ctx } from '@/lib/http/crudHandler';

const REFS: { table: string; label: string }[] = [
  { table: 'purchases', label: '采购单' },
  { table: 'purchasereturns', label: '采购退货单' },
  { table: 'paymentouts', label: '付款记录' },
  { table: 'products', label: '商品' },
  { table: 'supplierprices', label: '供应商报价' },
];

export async function remove(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const row = await queryOne<any>(`SELECT "_id" FROM "suppliers" WHERE "_id" = $1 AND "removed" = false`, [id]);
  if (!row) return fail('未找到该供应商', 404);

  const hits: string[] = [];
  for (const r of REFS) {
    const c = await queryOne<{ c: string }>(
      `SELECT COUNT(*) AS c FROM "${r.table}" WHERE "supplier" = $1 AND "removed" = false`,
      [id]
    );
    if (Number(c?.c) > 0) hits.push(r.label);
  }
  if (hits.length) return fail(`该供应商已有${hits.join('、')}，无法删除；如确需删除请先处理关联单据`, 400);

  await execute(`UPDATE "suppliers" SET "removed" = true, "updated" = now() WHERE "_id" = $1`, [id]);
  return ok(null, '供应商已删除');
}
