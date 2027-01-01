/**
 * 库存不变量校验（INV-01 / INV-02）。
 * 提交前与周期对账共用同一 SQL 口径：流水 in 记正、out 记负，忽略已软删流水。
 */
import type { PoolClient } from 'pg';
import { BusinessIntegrityError } from '../types';

export interface StockLedgerMismatch {
  productId: string;
  name?: string;
  stock: number;
  ledger: number;
  difference: number;
}

export async function findStockLedgerMismatches(
  tx: PoolClient,
  tenantId: string,
  productIds?: string[],
): Promise<StockLedgerMismatch[]> {
  const params: any[] = [tenantId];
  let filter = '';
  if (productIds && productIds.length) {
    params.push(productIds);
    filter = ' AND p."_id" = ANY($2::varchar[])';
  }
  const res = await tx.query(
    `SELECT p."_id" AS "productId", p."name" AS "name",
            COALESCE(p."stock", 0)::numeric AS "stock",
            COALESCE(l."ledger", 0)::numeric AS "ledger"
       FROM "products" p
       LEFT JOIN LATERAL (
         SELECT SUM(CASE WHEN i."type" = 'in' THEN i."quantity" ELSE -i."quantity" END) AS "ledger"
           FROM "inventories" i
          WHERE i."product" = p."_id"
            AND i."tenant_id" = $1
            AND i."removed" = false
       ) l ON true
      WHERE p."tenant_id" = $1
        AND p."removed" = false${filter}`,
    params,
  );
  return res.rows
    .map((r: any) => {
      const stock = Number(r.stock) || 0;
      const ledger = Number(r.ledger) || 0;
      return { productId: String(r.productId), name: r.name, stock, ledger, difference: Number((stock - ledger).toFixed(6)) };
    })
    .filter((r: StockLedgerMismatch) => Math.abs(r.difference) > 0.0001);
}

export async function assertStockLedgerConsistent(
  tx: PoolClient,
  tenantId: string,
  productIds: string[],
): Promise<void> {
  if (!productIds.length) return;
  const mismatches = await findStockLedgerMismatches(tx, tenantId, productIds);
  if (mismatches.length) {
    throw new BusinessIntegrityError(
      `库存余额与库存流水不一致（INV-02）：${mismatches.map((m) => `${m.productId} 余额=${m.stock} 流水=${m.ledger}`).join('；')}`,
      { status: 409, invariantCode: 'INV-02', detail: { mismatches } },
    );
  }
}

export async function findNegativeStock(tx: PoolClient, tenantId: string) {
  const res = await tx.query(
    `SELECT "_id" AS "productId", "name", COALESCE("stock",0)::numeric AS "stock"
       FROM "products"
      WHERE "tenant_id" = $1 AND "removed" = false AND COALESCE("stock",0) < 0`,
    [tenantId],
  );
  return res.rows;
}