/**
 * 商品引用锁定协议（与 product.remove 的 FOR UPDATE 行锁互斥）：
 *
 * - 商品删除：`product.remove` 先 `SELECT ... FROM products WHERE _id=$1 AND tenant_id=$2 FOR UPDATE`，
 *   在同一事务内检查库存/单据/流水引用后软删。
 * - 引用商品的新建/改挂单据：必须在写入事务内先调用本函数对目标商品加 `FOR SHARE`，
 *   再校验 missing 为空，然后才写入引用行（单据/报价/价格记录等）。
 *
 * 这样若删除先拿到行锁，引用方会阻塞并在删除提交后发现商品已删除而拒绝写入；
 * 若引用方先拿 FOR SHARE，删除方会阻塞到引用事务提交，随后引用检查必然命中并拒绝删除。
 */
export interface ProductLockTx {
  query: (sql: string, params?: any[]) => Promise<{ rows: any[]; rowCount?: number | null }>;
}

export async function lockActiveProductsForReference(
  tx: ProductLockTx,
  tenant: string,
  productIds: Array<string | null | undefined>
): Promise<string[]> {
  const ids = Array.from(new Set(productIds.map((v) => String(v || '').trim()).filter(Boolean)));
  if (!ids.length) return [];
  const res = await tx.query(
    `SELECT "_id" FROM "products"
      WHERE "tenant_id" = $1 AND "_id" = ANY($2::text[]) AND "removed" = false
      FOR SHARE`,
    [tenant, ids]
  );
  const found = new Set(res.rows.map((r: any) => String(r._id)));
  return ids.filter((id) => !found.has(id));
}
