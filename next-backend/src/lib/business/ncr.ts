/**
 * 不合格品评审 NCR（CAP-GAP-018 quality.handle_ncr）：
 * NCR 单据 → 评审处置（让步接收 accept / 报废 reject / 退供应商 return / 库存冻结 freeze）。
 * - reject/return：库存扣减出库流水（return 同时计入供应商质量指标）
 * - freeze：创建硬预留冻结库存（复用 reservations）
 * - supplierStats：供应商质量指标（退货/报废次数与占比）
 *
 * 多租户：所有查询与写入带 tenant_id，租户来自 JWT（resolveTenant）。
 */
import type { NextResponse } from 'next/server';
import { query, queryOne, withTransaction } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { ok, fail } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { allocateNumber } from '@/lib/db/counter';
import { genId, round4 } from '@/lib/db/num';
import type { Ctx } from '@/lib/http/crudHandler';

/** NCR 创建：记录不合格批次（关联采购单/供应商/商品/批次）。 */
export async function create(ctx: Ctx): Promise<NextResponse> {
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const supplier = String(body.supplier || '');
  const product = String(body.product || '');
  const quantity = round4(Number(body.quantity) || 0);
  if (!supplier) return fail('请选择供应商', 400);
  if (!product) return fail('请选择商品', 400);
  if (!quantity || quantity <= 0) return fail('不合格数量必须大于 0', 400);

  // NCR 单号：NCR-00001 递增（基于历史最大序号）
  const last = await queryOne<any>(`SELECT "number" FROM "ncls" WHERE "tenant_id" = $1 ORDER BY "created" DESC LIMIT 1`, [tenant]);
  const seq = await allocateNumber('ncr', Number(String(last?.number || '0').split('-')[1]) || 0);
  const number = `NCR-${String(seq).padStart(5, '0')}`;
  const id = genId();
  try {
    return await withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO "ncls"
           ("_id","removed","tenant_id","number","purchase","supplier","product","batch","quantity","defectReason","disposition","status","date","createdBy","updated","created")
           VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8,$9,'pending','open',$10,$11,now(),now())`,
        [id, tenant, number, body.purchase || null, supplier, product, String(body.batch || ''), quantity, String(body.defectReason || ''), body.date ? new Date(body.date) : new Date(), ctx.admin._id]
      );
      const row = await tx.query(`SELECT * FROM "ncls" WHERE "_id" = $1`, [id]);
      return ok(row.rows[0], `NCR 已创建（${number}），待评审处置`);
    });
  } catch (err: any) {
    return fail(err.message || 'NCR 创建失败', err.status || 500);
  }
}

/** NCR 评审处置（ncl/review/:id）：accept 让步接收 / reject 报废扣库存 / return 退供应商扣库存 / freeze 冻结库存。 */
export async function review(ctx: Ctx): Promise<NextResponse> {
  const id = ctx.id!;
  const body = await json(ctx.req);
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const disposition = String(body.disposition || '');
  if (!['accept', 'reject', 'return', 'freeze'].includes(disposition)) {
    return fail('处置方式无效（accept/reject/return/freeze）', 400);
  }

  try {
    return await withTransaction(async (tx) => {
      const r = await tx.query(
        `SELECT * FROM "ncls" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [id, tenant]
      );
      const ncr = r.rows[0];
      if (!ncr) throw Object.assign(new Error('未找到该 NCR 或已处置'), { status: 404 });
      if (ncr.disposition !== 'pending') {
        throw Object.assign(new Error(`该 NCR 已处置为 ${ncr.disposition}，不能重复评审`), { status: 400 });
      }

      await tx.query(
        `UPDATE "ncls" SET "disposition" = $2, "status" = 'closed', "reviewNote" = $3, "reviewer" = $4, "reviewedAt" = now(), "updated" = now()
         WHERE "_id" = $1`,
        [id, disposition, String(body.reviewNote || ''), ctx.admin._id]
      );

      if (disposition === 'reject' || disposition === 'return') {
        // 报废/退供应商：库存扣减出库流水（退供应商同时计入供应商质量指标）
        await tx.query(
          `INSERT INTO "inventories"
             ("_id","removed","tenant_id","createdBy","product","type","quantity","warehouse","sourceType","sourceId","sourceNumber","unitCost","date","note","updated","created")
             VALUES ($1,false,$2,$3,$4,'out',$5,'default','ncr',$6,NULL,0,$7,$8,now(),now())`,
          [genId(), tenant, ctx.admin._id, ncr.product, ncr.quantity, id, ncr.date ? new Date(ncr.date) : new Date(),
            disposition === 'return' ? `NCR 退供应商出库：${ncr.number || id}` : `NCR 报废出库：${ncr.number || id}`]
        );
        // 账面库存同步扣减（B-063：条件扣减，不足直接拒绝；GREATEST 钳制会造成余额与流水漂移）
        const ncrUpd = await tx.query(
          `UPDATE "products" SET "stock" = COALESCE("stock",0) - $2, "updated" = now()
           WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $3 AND COALESCE("stock",0) >= $2`,
          [ncr.product, ncr.quantity, tenant]
        );
        if ((ncrUpd.rowCount ?? 0) === 0) {
          throw Object.assign(new Error(`商品库存不足，无法执行 NCR ${disposition}（当前库存不足以扣减 ${ncr.quantity}）`), { status: 400 });
        }
      }

      if (disposition === 'freeze') {
        // 库存冻结：硬预留占用（不可用），出库消耗或释放后解冻
        await tx.query(
          `INSERT INTO "reservations"
             ("_id","removed","tenant_id","product","warehouse","quantity","type","expiresAt","sourceType","sourceId","note","createdBy","updated","created")
             VALUES ($1,false,$2,$3,'default',$4,'hard',NULL,'ncr',$5,$6,$7,now(),now())`,
          [genId(), tenant, ncr.product, ncr.quantity, id, `NCR 库存冻结：${ncr.number || id}`, ctx.admin._id]
        );
      }

      const row = await tx.query(`SELECT * FROM "ncls" WHERE "_id" = $1`, [id]);
      const msg: Record<string, string> = {
        accept: '让步接收：NCR 已关闭，不影响库存',
        reject: `报废处置完成：已从库存扣减 ${ncr.quantity}`,
        return: `退供应商处置完成：已从库存扣减 ${ncr.quantity}，计入供应商质量指标`,
        freeze: `库存冻结完成：已用硬预留冻结 ${ncr.quantity}`,
      };
      return ok(row.rows[0], msg[disposition]);
    });
  } catch (err: any) {
    return fail(err.message || '评审失败', err.status || 500);
  }
}

/** NCR 列表（含供应商名/商品名）。 */
export async function list(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const rows = await query(
    `SELECT n.*, s."name" AS "supplierName", p."name" AS "productName"
     FROM "ncls" n
     LEFT JOIN "suppliers" s ON s."_id" = n."supplier" AND s."tenant_id" = n."tenant_id"
     LEFT JOIN "products" p ON p."_id" = n."product" AND p."tenant_id" = n."tenant_id"
     WHERE n."removed" = false AND n."tenant_id" = $1
     ORDER BY n."date" DESC NULLS LAST, n."created" DESC`,
    [tenant]
  );
  return ok(rows, 'NCR 获取成功');
}

/** 供应商质量指标（CAP-GAP-018）：退货/报废次数与占 NCR 总数比例。 */
export async function supplierStats(ctx: Ctx): Promise<NextResponse> {
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const rows = await query(
    `SELECT s."_id" AS "supplierId", s."name" AS "supplierName",
            COUNT(n."_id")::int AS "totalNcr",
            COUNT(*) FILTER (WHERE n."disposition" IN ('reject','return'))::int AS "defectNcr",
            ROUND(
              COUNT(*) FILTER (WHERE n."disposition" IN ('reject','return'))::numeric /
              NULLIF(COUNT(*), 0) * 100, 2
            ) AS "defectRatePct"
     FROM "suppliers" s
     LEFT JOIN "ncls" n ON n."supplier" = s."_id" AND n."removed" = false AND n."tenant_id" = s."tenant_id"
     WHERE s."removed" = false AND s."tenant_id" = $1
     GROUP BY s."_id", s."name"
     HAVING COUNT(n."_id") > 0
     ORDER BY "defectNcr" DESC`,
    [tenant]
  );
  return ok(rows, '供应商质量指标获取成功');
}
