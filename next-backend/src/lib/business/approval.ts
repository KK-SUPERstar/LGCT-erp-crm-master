/**
 * 审批中心：把散在各业务表里的「待审 / 已审」单据统一成一条待办流。
 * 不新增审批表，直接读来源单据的审核状态字段，保证审批结果与业务单据始终一致。
 *
 *   GET  /api/approval/list?tab=todo|mine|done
 *   POST /api/approval/decide   { kind, id, action: 'approve'|'reject', note }
 */
import type { NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/db/pool';
import { ok, fail, forbidden } from '@/lib/http/response';
import { json } from '@/lib/http/req';
import { canAction } from '@/lib/permissions';
import { resolveTenant } from '@/lib/db/tenant';
import { applyApprovedPrice } from './supplierprice';
import { rollbackInTx } from './salesreturn';
import { recalcSettlement } from './settlement';
import type { Ctx } from '@/lib/http/crudHandler';

type Kind =
  | 'salePrice'
  | 'saleReceivable'
  | 'purchaseAudit'
  | 'quoteReview'
  | 'saleReturn'
  | 'productAudit'
  | 'supplierPrice';

interface Source {
  kind: Kind;
  label: string;
  table: string;
  /** 单号字段（无单号的实体留空） */
  numberField?: string;
  /** 自定义「对象」表达式（覆盖 numberField） */
  numberExpr?: string;
  /** 待办条件 */
  pendingSql: string;
  /** 已办条件 */
  doneSql: string;
  /** 状态字段名（用于取当前状态展示） */
  stateField: string;
  partyJoin: string;
  partyField: string;
  /** 金额表达式，默认取 totalAmount */
  amountExpr?: string;
  actionLabel: string;
}

const SOURCES: Source[] = [
  {
    kind: 'salePrice',
    label: '销售单价格审核',
    table: 'sales',
    numberField: 'number',
    pendingSql: `"priceAuditStatus" = 'pending'`,
    doneSql: `"priceAuditStatus" IN ('approved', 'rejected')`,
    stateField: 'priceAuditStatus',
    partyJoin: `LEFT JOIN "clients" p ON p."_id" = t."client" AND p."tenant_id" = t."tenant_id"`,
    partyField: 'name',
    actionLabel: '价格审核',
  },
  {
    kind: 'saleReceivable',
    label: '应收确认',
    table: 'sales',
    numberField: 'number',
    pendingSql: `"receivableStatus" = 'pending'`,
    doneSql: `"receivableStatus" IN ('confirmed', 'rejected')`,
    stateField: 'receivableStatus',
    partyJoin: `LEFT JOIN "clients" p ON p."_id" = t."client" AND p."tenant_id" = t."tenant_id"`,
    partyField: 'name',
    actionLabel: '应收确认',
  },
  {
    kind: 'purchaseAudit',
    label: '采购单审核',
    table: 'purchases',
    numberField: 'number',
    pendingSql: `"auditStatus" = 'pending'`,
    doneSql: `"auditStatus" IN ('approved', 'rejected')`,
    stateField: 'auditStatus',
    partyJoin: `LEFT JOIN "suppliers" p ON p."_id" = t."supplier" AND p."tenant_id" = t."tenant_id"`,
    partyField: 'name',
    actionLabel: '采购审核',
  },
  {
    kind: 'quoteReview',
    label: '报价单审核',
    table: 'quotes',
    numberField: 'number',
    pendingSql: `"status" = 'pending'`,
    doneSql: `"status" IN ('approved', 'rejected')`,
    stateField: 'status',
    partyJoin: `LEFT JOIN "clients" p ON p."_id" = t."client" AND p."tenant_id" = t."tenant_id"`,
    partyField: 'name',
    actionLabel: '报价审核',
  },
  {
    kind: 'saleReturn',
    label: '销售退货确认',
    table: 'salesreturns',
    numberField: 'number',
    pendingSql: `COALESCE("financeStatus", 'pending') = 'pending'`,
    doneSql: `"financeStatus" IN ('confirmed', 'rejected')`,
    stateField: 'financeStatus',
    partyJoin: `LEFT JOIN "clients" p ON p."_id" = t."client" AND p."tenant_id" = t."tenant_id"`,
    partyField: 'name',
    actionLabel: '退货确认',
  },
  {
    kind: 'productAudit',
    label: '商品审核',
    table: 'products',
    numberExpr: `t."name"`,
    pendingSql: `t."auditStatus" = 'pending'`,
    doneSql: `t."auditStatus" IN ('approved', 'rejected')`,
    stateField: 'auditStatus',
    partyJoin: `LEFT JOIN "clients" p ON false`,
    partyField: 'name',
    amountExpr: `COALESCE(NULLIF(t."pendingRetailPrice", 0), t."retailPrice", 0)`,
    actionLabel: '商品审核',
  },
  {
    kind: 'supplierPrice',
    label: '供应商报价审核',
    table: 'supplierprices',
    numberExpr: `COALESCE((SELECT pr."name" FROM "products" pr WHERE pr."_id" = t."product" AND pr."tenant_id" = t."tenant_id"), '—')`,
    pendingSql: `t."auditStatus" = 'pending'`,
    doneSql: `t."auditStatus" IN ('approved', 'rejected')`,
    stateField: 'auditStatus',
    partyJoin: `LEFT JOIN "suppliers" p ON p."_id" = t."supplier" AND p."tenant_id" = t."tenant_id"`,
    partyField: 'name',
    amountExpr: `COALESCE(t."costPrice", 0)`,
    actionLabel: '报价审核',
  },
];

/** 单表查询：统一成审批条目结构 */
async function fetchSource(src: Source, tab: 'todo' | 'mine' | 'done', adminId: string, tenant: string) {
  const cond =
    tab === 'todo' ? src.pendingSql : tab === 'done' ? src.doneSql : `${src.pendingSql} AND t."createdBy" = $2`;
  const params = tab === 'mine' ? [tenant, adminId] : [tenant];
  const rows = await query(
    `SELECT t."_id" AS id,
            '${src.kind}' AS kind,
            '${src.label}' AS label,
            '${src.actionLabel}' AS stage,
            ${src.numberExpr ?? `t."${src.numberField}"::text`} AS number,
            COALESCE(p."${src.partyField}", '—') AS party,
            ${src.amountExpr ?? 'COALESCE(t."totalAmount", 0)'} AS amount,
            t."${src.stateField}" AS state,
            t."createdBy" AS "createdBy",
            COALESCE(a."name", '—') AS "submittedBy",
            t."created" AS "submittedAt",
            t."updated" AS "updatedAt"
     FROM "${src.table}" t
     ${src.partyJoin}
     LEFT JOIN "admins" a ON a."_id" = t."createdBy" AND a."tenant_id" = t."tenant_id"
     WHERE t."removed" = false AND t."tenant_id" = $1 AND ${cond}
     ORDER BY t."created" DESC
     LIMIT 200`,
    params
  );
  return rows.map((r: any) => ({
    ...r,
    amount: Number(r.amount || 0),
    state: r.state || 'pending',
  }));
}

export async function list(ctx: Ctx): Promise<NextResponse> {
  const tabParam = ctx.req.nextUrl.searchParams.get('tab');
  const tab: 'todo' | 'mine' | 'done' = tabParam === 'mine' ? 'mine' : tabParam === 'done' ? 'done' : 'todo';
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const results = await Promise.all(SOURCES.map((s) => fetchSource(s, tab, ctx.admin._id, tenant)));
  const items = results.flat().sort((a, b) => {
    const at = a.submittedAt ? new Date(a.submittedAt).getTime() : 0;
    const bt = b.submittedAt ? new Date(b.submittedAt).getTime() : 0;
    // 待办按「越早提交越靠前」，让积压单据先浮出来；已办仍按最近处理优先
    return tab === 'todo' ? at - bt : bt - at;
  });

  const counts = await Promise.all(
    SOURCES.map(async (s) => {
      const r = await query(
        `SELECT COUNT(*)::int AS c FROM "${s.table}" t
         WHERE t."removed" = false AND t."tenant_id" = $1 AND ${s.pendingSql}`,
        [tenant]
      );
      return Number(r[0]?.c || 0);
    })
  );

  return ok(items, 'ok', {
    pagination: { count: items.length, page: 1, size: 200 },
    summary: { pending: counts.reduce((a, b) => a + b, 0), tab },
  });
}

const DECIDE_SQL: Record<Kind, { table: string; sql: string; field: string }> = {
  salePrice: {
    table: 'sales',
    field: 'priceAuditStatus',
    sql: `UPDATE "sales" SET "priceAuditStatus" = $2, "priceAuditBy" = $3, "priceAuditAt" = now(),
          "priceAuditNote" = $4, "updated" = now() WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $5`,
  },
  saleReceivable: {
    table: 'sales',
    field: 'receivableStatus',
    sql: `UPDATE "sales" SET "receivableStatus" = $2, "receivableConfirmedBy" = $3, "receivableConfirmedAt" = now(),
          "receivableNote" = $4, "updated" = now() WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $5`,
  },
  purchaseAudit: {
    table: 'purchases',
    field: 'auditStatus',
    sql: `UPDATE "purchases" SET "auditStatus" = $2, "reviewedBy" = $3, "reviewedAt" = now(),
          "reviewNote" = $4, "updated" = now() WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $5`,
  },
  quoteReview: {
    table: 'quotes',
    field: 'status',
    sql: `UPDATE "quotes" SET "status" = $2, "reviewedBy" = $3, "reviewedAt" = now(),
          "reviewNote" = $4, "updated" = now() WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $5`,
  },
  saleReturn: {
    table: 'salesreturns',
    field: 'financeStatus',
    sql: `UPDATE "salesreturns" SET "financeStatus" = $2, "financeBy" = $3, "financeAt" = now(),
          "financeNote" = $4, "updated" = now() WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $5`,
  },
  productAudit: {
    table: 'products',
    field: 'auditStatus',
    sql: `UPDATE "products" SET "auditStatus" = $2, "reviewedBy" = $3, "reviewedAt" = now(),
          "reviewNote" = $4, "updated" = now() WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $5`,
  },
  supplierPrice: {
    table: 'supplierprices',
    field: 'auditStatus',
    sql: `UPDATE "supplierprices" SET "auditStatus" = $2, "reviewedBy" = $3, "reviewedAt" = now(),
          "reviewNote" = $4, "updated" = now() WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $5`,
  },
};

export async function decide(ctx: Ctx): Promise<NextResponse> {
  if (!canAction(ctx.admin, 'approve')) {
    return forbidden('当前角色没有「审核」权限，该操作仅财务或经授权账号可执行');
  }
  const tenant = resolveTenant(ctx.admin?.tenantId, ctx.req);
  const body = await json(ctx.req);
  const kind = String(body?.kind || '') as Kind;
  const target = DECIDE_SQL[kind];
  if (!target) return fail('未知的单据类型');
  if (!body?.id) return fail('缺少单据编号');
  const action = body?.action === 'reject' ? 'reject' : 'approve';
  if (action === 'reject' && !String(body?.note || '').trim()) {
    return fail('驳回必须填写原因');
  }

  // 口径：审批状态值沿用各业务表既有枚举
  const statusMap: Record<Kind, { approve: string; reject: string }> = {
    salePrice: { approve: 'approved', reject: 'rejected' },
    saleReceivable: { approve: 'confirmed', reject: 'rejected' },
    purchaseAudit: { approve: 'approved', reject: 'rejected' },
    quoteReview: { approve: 'approved', reject: 'rejected' },
    saleReturn: { approve: 'confirmed', reject: 'rejected' },
    productAudit: { approve: 'approved', reject: 'rejected' },
    supplierPrice: { approve: 'approved', reject: 'rejected' },
  };
  const status = statusMap[kind][action];

  try {
    return await withTransaction(async (tx) => {
      // 行锁 + 读取当前状态：所有联动写在同一事务内，任一失败整体回滚
      const cur = await tx.query(
        `SELECT "${target.field}" AS state, "createdBy" AS "createdBy"
         FROM "${target.table}" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2 LIMIT 1 FOR UPDATE`,
        [body.id, tenant]
      );
      const row = cur.rows[0];
      if (!row) throw Object.assign(new Error('未找到该单据'), { status: 404 });

      const currentState = String(row.state || 'pending');
      // 幂等：同动作重复提交直接返回，不重复执行业务（避免重复冲减应收等）
      if (currentState === status) {
        return ok({ id: body.id, kind, state: status }, '该单据已处理，无需重复操作');
      }
      // 终态判断：通过/驳回两种结果都属终态，任何方向的反向变更一律拒绝。
      // （此前只判断 rejected，导致 confirmed → reject 这类反向操作被放行）
      const terminalStates: string[] = [statusMap[kind].approve, statusMap[kind].reject];
      if (terminalStates.includes(currentState)) {
        throw Object.assign(
          new Error(`该单据当前状态为「${currentState}」，不能再${action === 'approve' ? '通过' : '驳回'}`),
          { status: 400 }
        );
      }
      // 自审隔离：与 sale/priceAudit、purchase/audit 保持一致（owner 例外）
      if (ctx.admin.role !== 'owner' && row.createdBy && String(row.createdBy) === String(ctx.admin._id)) {
        throw Object.assign(new Error('不能审批自己创建的单据，请由其他审核人处理'), { status: 403 });
      }

      // 写审核状态
      await tx.query(target.sql, [body.id, status, ctx.admin._id, String(body?.note || '').trim() || null, tenant]);

      // 采购单驳回：单据同时作废（审核未通过不会收货，作废避免留悬单）
      if (kind === 'purchaseAudit' && action === 'reject') {
        await tx.query(
          `UPDATE "purchases" SET "status" = 'cancelled', "updated" = now()
           WHERE "_id" = $1 AND "tenant_id" = $2 AND "status" = 'pending'`,
          [body.id, tenant]
        );
      }

      // 退货：status 与财务态同步；驳回回滚库存 / 确认冲减原销售单应收
      if (kind === 'saleReturn') {
        await tx.query(
          `UPDATE "salesreturns" SET "status" = $2::varchar WHERE "_id" = $1 AND "tenant_id" = $3`,
          [body.id, status, tenant]
        );
        if (action === 'reject') {
          // 与 salesreturn/finance 同口径、同事务原子：回滚失败则整体回滚，不留「驳回但库存未回滚」
          await rollbackInTx(tx, String(body.id), tenant);
        } else {
          const ret = (
            await tx.query(
              `SELECT "sale", "totalAmount" FROM "salesreturns"
               WHERE "_id" = $1 AND "tenant_id" = $2 LIMIT 1`,
              [body.id, tenant]
            )
          ).rows[0];
          if (ret?.sale) {
            await tx.query(
              `UPDATE "sales" SET "returnDeducted" = COALESCE("returnDeducted",0) + $2, "updated" = now()
               WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $3`,
              [ret.sale, Number(ret.totalAmount || 0), tenant]
            );
            const sale = (
              await tx.query(
                `SELECT "totalAmount", "paidAmount", "returnDeducted" FROM "sales"
                 WHERE "_id" = $1 AND "tenant_id" = $2`,
                [ret.sale, tenant]
              )
            ).rows[0];
            if (sale) {
              const paid = Number(sale.paidAmount || 0);
              const base = Number(sale.totalAmount || 0) - Number(sale.returnDeducted || 0);
              const paymentStatus = base <= 0 ? 'paid' : paid >= base - 0.005 ? 'paid' : paid > 0 ? 'partially' : 'unpaid';
              await tx.query(
                `UPDATE "sales" SET "paymentStatus" = $2 WHERE "_id" = $1 AND "tenant_id" = $3`,
                [ret.sale, paymentStatus, tenant]
              );
              // 退货冲减后重算核销额（事务内），负数流水自动补写，防止「应收已减、核销未退」
              await recalcSettlement(
                tx,
                ret.sale,
                {
                  operatorId: ctx.admin._id,
                  note: '销售退货确认，冲减应收回退核销',
                },
                tenant
              );
            }
          }
        }
      }

      // 商品审核通过：待审价落成正式价并清空待审价（与 product/review 同口径）
      if (kind === 'productAudit' && action === 'approve') {
        await tx.query(
          `UPDATE "products" SET
             "costPrice" = CASE WHEN COALESCE("pendingCostPrice",0) > 0 THEN "pendingCostPrice" ELSE "costPrice" END,
             "retailPrice" = CASE WHEN COALESCE("pendingRetailPrice",0) > 0 THEN "pendingRetailPrice" ELSE "retailPrice" END,
             "pendingCostPrice" = 0, "pendingRetailPrice" = 0,
             "updated" = now()
           WHERE "_id" = $1 AND "tenant_id" = $2`,
          [body.id, tenant]
        );
      }

      // 供应商报价通过：落成商品成本价并写调价历史（同事务）
      if (kind === 'supplierPrice' && action === 'approve') {
        await applyApprovedPrice(String(body.id), ctx.admin._id, tx, tenant);
      }

      return ok({ id: body.id, kind, state: status }, action === 'approve' ? '已通过审批' : '已驳回');
    });
  } catch (err: any) {
    return fail(err.message || '操作失败', err.status || 500);
  }
}
