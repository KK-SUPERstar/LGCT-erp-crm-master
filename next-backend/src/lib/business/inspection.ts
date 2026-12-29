/**
 * 来料检验 IQC（CAP-GAP-019 quality.inspect）：
 * 检验单（关联采购单/商品/批次）+ 检验项目 + 状态机（pending → passed/failed/conditionally_accepted）。
 * 采购收货入 QC 待检库存（inventories.qcStatus=pending，不计入可用）；
 * 判定 passed/conditionally_accepted → 转可用（qcStatus=passed）；failed → 拒收（qcStatus=failed）。
 *
 * 多租户：所有查询与写入带 tenant_id，租户来自 JWT（resolveTenant）。
 */
import type { NextResponse } from 'next/server';
import { query, queryOne, withTransaction } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { genId, round4 } from '@/lib/db/num';
import type { Ctx } from '@/lib/http/crudHandler';

/** 创建来料检验单（inspection/create）。 */
export async function create(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const purchase = String(body.purchase || '');
  const product = String(body.product || '');
  const quantity = round4(Number(body.quantity) || 0);
  if (!purchase) return fail('请关联采购单', 400);
  if (!product) return fail('请选择商品', 400);
  if (!quantity || quantity <= 0) return fail('检验数量必须大于 0', 400);
  const po = await queryOne<any>(
    `SELECT * FROM "purchases" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1`,
    [purchase, tenant]
  );
  if (!po) return fail('未找到该采购单', 404);

  const id = genId();
  try {
    return await withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO "inspections"
           ("_id","removed","tenant_id","purchase","supplier","product","batch","quantity","items","status","date","createdBy","updated","created")
           VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,'pending',$9,$10,now(),now())`,
        [id, tenant, purchase, po.supplier || null, product, String(body.batch || ''), quantity, JSON.stringify(Array.isArray(body.items) ? body.items : []), body.date ? new Date(body.date) : new Date(), ctx.admin._id]
      );
      const row = await tx.query(`SELECT * FROM "inspections" WHERE "_id" = $1`, [id]);
      return ok(row.rows[0], '来料检验单已创建（待检库存中），待检验判定');
    });
  } catch (err: any) {
    return fail(err.message || '检验单创建失败', err.status || 500);
  }
}

/** 检验判定（inspection/judge/:id）：passed/conditionally_accepted 转可用，failed 拒收。 */
export async function judge(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const conclusion = String(body.conclusion || '');
  if (!['passed', 'failed', 'conditionally_accepted'].includes(conclusion)) {
    return fail('判定结论无效（passed/failed/conditionally_accepted）', 400);
  }

  try {
    return await withTransaction(async (tx) => {
      const r = await tx.query(
        `SELECT * FROM "inspections" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const insp = r.rows[0];
      if (!insp) throw Object.assign(new Error('未找到该检验单或已判定'), { status: 404 });
      if (insp.status !== 'pending') {
        throw Object.assign(new Error(`该检验单已判定为 ${insp.status}，不能重复判定`), { status: 400 });
      }

      // 质检状态机：pending → passed / failed / conditionally_accepted
      // 待检库存转可用（passed/conditionally_accepted）或拒收（failed）
      const qcStatus = conclusion === 'failed' ? 'failed' : 'passed';
      await tx.query(
        `UPDATE "inventories" SET "qcStatus" = $2, "updated" = now()
         WHERE "removed" = false AND "tenant_id" = $1 AND "sourceType" = 'purchase' AND "sourceId" = $3 AND "product" = $4 AND "qcStatus" = 'pending'`,
        [tenant, qcStatus, insp.purchase, insp.product]
      );
      await tx.query(
        `UPDATE "inspections" SET "status" = $2, "conclusion" = $3, "inspector" = $4, "inspectedAt" = now(), "updated" = now()
         WHERE "_id" = $1`,
        [id, conclusion, String(body.conclusionNote || ''), ctx.admin._id]
      );
      const row = await tx.query(`SELECT * FROM "inspections" WHERE "_id" = $1`, [id]);
      const msg: Record<string, string> = {
        passed: '检验通过：待检库存已转可用',
        failed: '检验不合格：库存已拒收（不可用），可登记 NCR 处置',
        conditionally_accepted: '让步接收：待检库存已转可用（特批）',
      };
      return ok(row.rows[0], msg[conclusion]);
    });
  } catch (err: any) {
    return fail(err.message || '判定失败', err.status || 500);
  }
}

/** 检验单列表（含采购单号/供应商/商品名）。 */
export async function list(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const rows = await query(
    `SELECT i.*, p."number" AS "purchaseNumber", s."name" AS "supplierName", pr."name" AS "productName"
     FROM "inspections" i
     LEFT JOIN "purchases" p ON p."_id" = i."purchase" AND p."tenant_id" = i."tenant_id"
     LEFT JOIN "suppliers" s ON s."_id" = i."supplier" AND s."tenant_id" = i."tenant_id"
     LEFT JOIN "products" pr ON pr."_id" = i."product" AND pr."tenant_id" = i."tenant_id"
     WHERE i."removed" = false AND i."tenant_id" = $1
     ORDER BY i."date" DESC NULLS LAST, i."created" DESC`,
    [tenant]
  );
  return ok(rows, '检验单获取成功');
}
