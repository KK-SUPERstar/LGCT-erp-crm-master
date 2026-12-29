/**
 * 应收/核销口径统一模块。
 *
 * 背景：核销额（settledAmount）历史上只按「已收款」封顶，未考虑退货冲减；
 * 退货确认、收款删除后也没有回退核销额，导致「应收已为 0 却仍核销 10 元」这类错账。
 *
 * 统一规则（所有入口共用）：
 *   应收总额 due        = 单据金额 totalAmount - 退货冲减 returnDeducted
 *   核销上限 settleLimit = min(due, 已收款 paidAmount)
 *   已核销 settledAmount 不得超过 settleLimit
 *   状态 settlementStatus = settled | partial | open
 */
import { genId, round2 } from '@/lib/db/num';
import { query } from '@/lib/db/pool';
import { DEFAULT_TENANT } from '@/lib/db/tenant';

export interface SettlementMeta {
  operatorId?: string;
  note?: string;
  /**
   * 允许在核销上限回升时把核销额恢复到上限。
   * 仅用于「冲减类操作的反向回退」（如删除已确认的销售退货单）：
   * 这类场景下 paidAmount 未变，之前因上限下降被下调的核销额应随之恢复。
   */
  restore?: boolean;
}

export interface SaleAmounts {
  totalAmount: any;
  paidAmount: any;
  returnDeducted: any;
  settledAmount: any;
}

/** 纯函数：根据单据金额推导应收/核销口径，供接口与回退逻辑复用 */
export function deriveReceivable(sale: SaleAmounts) {
  const totalAmount = round2(Number(sale.totalAmount) || 0);
  const paidAmount = round2(Number(sale.paidAmount) || 0);
  const returnDeducted = round2(Number(sale.returnDeducted) || 0);
  const rawSettled = round2(Number(sale.settledAmount) || 0);
  const totalDue = round2(totalAmount - returnDeducted);
  const outstanding = round2(Math.max(0, totalDue - paidAmount));
  const settleLimit = round2(Math.min(Math.max(0, totalDue), Math.max(0, paidAmount)));
  const settledAmount = round2(Math.min(rawSettled, settleLimit));
  const settleable = round2(Math.max(0, settleLimit - settledAmount));
  const settlementStatus: 'settled' | 'partial' | 'open' =
    totalDue <= 0.005
      ? 'settled'
      : settledAmount >= totalDue - 0.005
        ? 'settled'
        : settledAmount > 0
          ? 'partial'
          : 'open';
  return { totalAmount, paidAmount, returnDeducted, totalDue, outstanding, settleLimit, settledAmount, settleable, settlementStatus };
}

/**
 * 把销售单的核销额与状态校正到合法区间（退货确认、收款删除、核销后调用）。
 * 当核销额被下调（退货冲减应收 / 收款冲销导致 settleLimit 下降）时，自动补一条负数流水，
 * 保证 receivablesettlements 合计始终等于 settledAmount，消除台账漂移。
 */
export async function recalcSettlement(
  db: { query: (sql: string, params?: any[]) => Promise<any> },
  saleId: string,
  meta?: SettlementMeta,
  tenant: string = DEFAULT_TENANT
) {
  const res = await db.query(
    `SELECT "totalAmount","paidAmount","returnDeducted","settledAmount"
     FROM "sales" WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $2`,
    [saleId, tenant]
  );
  const row: SaleAmounts | undefined = Array.isArray(res) ? res[0] : res?.rows?.[0];
  if (!row) return null;
  const oldSettled = round2(Number(row.settledAmount) || 0);
  const d = deriveReceivable(row);
  // restore：冲减被反向回退（上限回升）时，把核销额恢复到上限 min(应收, 已收款)
  const target = meta?.restore ? round2(Math.max(d.settledAmount, d.settleLimit)) : d.settledAmount;
  const settlementStatus: 'settled' | 'partial' | 'open' =
    d.totalDue <= 0.005
      ? 'settled'
      : target >= d.totalDue - 0.005
        ? 'settled'
        : target > 0
          ? 'partial'
          : 'open';
  if (target !== oldSettled) {
    await db.query(
      `UPDATE "sales" SET "settledAmount" = $2, "settlementStatus" = $3, "updated" = now()
       WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $4`,
      [saleId, target, settlementStatus, tenant]
    );
  } else {
    await db.query(
      `UPDATE "sales" SET "settlementStatus" = $2, "updated" = now()
       WHERE "_id" = $1 AND "removed" = false AND "tenant_id" = $3`,
      [saleId, settlementStatus, tenant]
    );
  }
  // 核销额变动留痕：下调补负数流水（退货冲减/收款冲销），回升补正数流水（冲减反向回退），
  // 保证 receivablesettlements 合计始终等于 settledAmount，台账可对账。
  const delta = round2(target - oldSettled);
  if (Math.abs(delta) > 0.005) {
    await db.query(
      `INSERT INTO "receivablesettlements"
       ("_id","removed","tenant_id","createdBy","sale","amount","note","date","updated","created")
       VALUES ($1,false,$2,$3,$4,$5,$6,now(),now(),now())`,
      [genId(), tenant, meta?.operatorId || null, saleId, delta, meta?.note || (delta < 0 ? '应收调整，核销额回退' : '应收调整，核销额恢复')]
    );
  }
  return { ...d, settledAmount: target, settlementStatus };
}

/** 单次查询版本（非事务场景），与 recalcSettlement 同口径并自动补流水 */
export async function recalcSettlementById(saleId: string, meta?: SettlementMeta, tenant: string = DEFAULT_TENANT) {
  return recalcSettlement({ query }, saleId, meta, tenant);
}
