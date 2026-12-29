/**
 * 引用字段补名称：把 row.client / row.supplier / row.product 这类 ID 字段
 * 批量换成 { _id, name, [label] } 对象，前端可直接读 row.client.name。
 *
 * 通用 CRUD（crudHandler）与业务端点（sale/purchase 等自定义 handler）共用此工具。
 */
import { query } from '@/lib/db/pool';

export interface RefSpec {
  table: string;
  label: string;
}

/**
 * @param rows   待处理的数据行（原地修改）
 * @param refs   字段名 -> 关联表与名称列
 * @param tenant 当前租户；传入后关联查询只读取同租户记录（多租户业务端点必须传）
 */
export async function hydrateRefs(
  rows: any[],
  refs: Record<string, RefSpec> | undefined,
  tenant?: string
): Promise<any[]> {
  if (!refs || !rows.length) return rows;

  for (const [field, ref] of Object.entries(refs)) {
    // 收集本页出现过的 ID（只处理字符串 ID；已是对象的跳过）
    const ids = Array.from(
      new Set(
        rows
          .map((r) => r[field])
          .filter((v) => typeof v === 'string' && v.length > 0)
      )
    ) as string[];
    if (!ids.length) continue;

    const placeholders = ids.map((_, i) => `$${i + 1}`).join(', ');
    const params: any[] = [...ids];
    let tenantFilter = '';
    if (tenant) {
      params.push(tenant);
      tenantFilter = ` AND "tenant_id" = $${params.length}`;
    }
    const found = await query<any>(
      `SELECT "_id", "${ref.label}" AS "label" FROM "${ref.table}" WHERE "_id" IN (${placeholders})${tenantFilter}`,
      params
    );
    const map = new Map<string, any>();
    for (const f of found) map.set(f._id, f.label);

    for (const row of rows) {
      const id = row[field];
      if (typeof id !== 'string' || !map.has(id)) continue;
      const labelVal = map.get(id);
      // 同时挂 name 与原始 label，兼容 row.client.name / row.sale.number 等写法
      row[field] = { _id: id, name: labelVal, [ref.label]: labelVal };
    }
  }

  return rows;
}
