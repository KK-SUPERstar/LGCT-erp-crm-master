/**
 * 需求优先级库存分配（CAP-GAP-006 allocation.prioritize_demand）：
 * 销售单带需求优先级（sales.priority）与交期（dueDate）；
 * 库存分配时按优先级排序（priority DESC → dueDate ASC → created ASC），
 * 逐单分配并写分配决策记录（saleallocations：allocated/partial/skipped）供审计。
 *
 * 多租户：所有查询与写入带 tenant_id，租户来自 JWT（resolveTenant）。
 */
import type { NextResponse } from 'next/server';
import { query, queryOne, withTransaction } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { genId, round4 } from '@/lib/db/num';
import { availableQty } from './inventory';
import type { Ctx } from '@/lib/http/crudHandler';

/** 库存按需求优先级分配（sale/allocate，POST {product, warehouse, quantity}）。 */
export async function allocate(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const product = String(body.product || '');
  const warehouse = String(body.warehouse || 'default').trim() || 'default';
  const quantity = round4(Number(body.quantity) || 0);
  if (!product) return fail('请选择商品', 400);
  if (!quantity || quantity <= 0) return fail('分配数量必须大于 0', 400);

  try {
    return await withTransaction(async (tx) => {
      // 可用量口径：聚合可用（排除 QC 待检/拒收）− 活跃预留（硬+软），与 ATP 一致
      const txLike = { query: async (text: string, params?: any[]) => { const rows = await query(text, params); return { rows, rowCount: rows.length }; } } as any;
      const available = await availableQty(txLike, tenant, product, warehouse);
      const resRows = await txLike.query(
        `SELECT COALESCE(SUM("quantity"),0)::numeric(18,4) AS reserved FROM "reservations"
         WHERE "removed" = false AND "tenant_id" = $1 AND "product" = $2 AND "warehouse" = $3`,
        [tenant, product, warehouse]
      );
      const free = round4(available - (Number(resRows.rows[0]?.reserved) || 0));
      if (free <= 0) return fail(`库存不足，仓「${warehouse}」当前可分配 ${free}，需要 ${quantity}`, 400);

      // 待分配需求：未出库确认的销售单明细（按单聚合该商品需求数量）
      const demandRows = await tx.query(
        `SELECT s."_id", s."number", s."client", s."priority", s."dueDate", s."created",
                COALESCE(SUM((it ->> 'quantity')::numeric(18,4)),0) AS needed
         FROM "sales" s, jsonb_array_elements(s."items") AS it
         WHERE s."removed" = false AND s."tenant_id" = $1
           AND s."status" = 'confirmed' AND COALESCE(s."deliveryStatus",'pending') <> 'confirmed'
           AND it ->> 'product' = $2
         GROUP BY s."_id", s."number", s."client", s."priority", s."dueDate", s."created"
         ORDER BY s."priority" DESC, s."dueDate" ASC NULLS LAST, s."created" ASC`,
        [tenant, product]
      );

      const plan: any[] = [];
      let remaining = round4(Math.min(quantity, free));
      for (const d of demandRows.rows) {
        if (remaining <= 0) break;
        const needed = round4(Number(d.needed) || 0);
        if (needed <= 0) continue;
        const take = Math.min(needed, remaining);
        const decision = take >= needed - 0.0001 ? 'allocated' : take > 0 ? 'partial' : 'skipped';
        if (take > 0) {
          await tx.query(
            `INSERT INTO "saleallocations"
               ("_id","removed","tenant_id","sale","saleNumber","client","product","warehouse","quantity","priority","decision","dueDate","allocatedBy","allocatedAt","created")
               VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now(),now())`,
            [genId(), tenant, d._id, d.number, d.client, product, warehouse, take,
             Number(d.priority) || 0, decision, d.dueDate || null, ctx.admin._id]
          );
          remaining = round4(remaining - take);
        }
        plan.push({ sale: d._id, saleNumber: d.number, client: d.client, priority: Number(d.priority) || 0, dueDate: d.dueDate, needed, allocated: round4(take), decision });
      }
      return ok({ plan, requested: round4(quantity), allocatable: round4(Math.min(quantity, free)), remaining: round4(remaining) }, '需求优先级分配完成');
    });
  } catch (err: any) {
    return fail(err.message || '分配失败', err.status || 500);
  }
}

/** 分配决策记录列表（含销售单号/客户）。 */
export async function allocations(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const rows = await query(
    `SELECT a.*, c."name" AS "clientName"
     FROM "saleallocations" a
     LEFT JOIN "clients" c ON c."_id" = a."client" AND c."tenant_id" = a."tenant_id"
     WHERE a."removed" = false AND a."tenant_id" = $1
     ORDER BY a."allocatedAt" DESC
     LIMIT 100`,
    [tenant]
  );
  return ok(rows || [], '分配决策获取成功');
}
