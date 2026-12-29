/**
 * 职责分离（Segregation of Duties，SoD）策略注册表（CAP-GAP-026 security.check_sod）。
 *
 * 统一「申请人 ≠ 审批人」冲突规则：各审核/审批服务不再各自散落判断，
 * 统一通过 checkSod() 强制。规则集中注册、可查询、可扩展。
 *
 * 口径：
 *  - 申请人与审批人为同一人时拒绝（403），防止自审自批；
 *  - owner 身兼数职（小企业场景）默认豁免，可在规则中关闭；
 *  - 未注册的动作不强制（向后兼容，新增审核动作按需注册）。
 */
export interface SodRule {
  /** 规则键（动作标识），如 'sale.priceAudit' */
  action: string;
  /** 中文说明（前端/审计展示） */
  label: string;
  /** 申请人来源描述 */
  applicant: string;
  /** 审批人来源描述 */
  approver: string;
  /** owner 角色是否豁免（身兼数职场景） */
  exemptOwner: boolean;
}

export const SOD_RULES: SodRule[] = [
  { action: 'sale.priceAudit', label: '销售价格审核', applicant: '销售单创建人', approver: '价格审核人', exemptOwner: true },
  { action: 'sale.receivable', label: '销售应收确认', applicant: '销售单创建人', approver: '应收确认人', exemptOwner: true },
  { action: 'sale.receipt', label: '销售回单确认', applicant: '销售单创建人', approver: '回单确认人', exemptOwner: true },
  { action: 'sale.returnFinance', label: '销售退货财务审核', applicant: '退货单创建人', approver: '财务审核人', exemptOwner: true },
  { action: 'purchase.audit', label: '采购审核', applicant: '采购单创建人', approver: '采购审核人', exemptOwner: true },
  { action: 'quote.review', label: '报价单审核', applicant: '报价单创建人', approver: '审核人', exemptOwner: true },
  { action: 'product.review', label: '商品审核', applicant: '商品创建人', approver: '审核人', exemptOwner: true },
  { action: 'supplierprice.review', label: '供应商价格审核', applicant: '价格记录创建人', approver: '审核人', exemptOwner: true },
  { action: 'approval.salePrice', label: '审批中心·销售价格审核', applicant: '销售单创建人', approver: '审批人', exemptOwner: true },
  { action: 'approval.saleReceivable', label: '审批中心·销售应收确认', applicant: '销售单创建人', approver: '审批人', exemptOwner: true },
  { action: 'approval.purchaseAudit', label: '审批中心·采购审核', applicant: '采购单创建人', approver: '审批人', exemptOwner: true },
  { action: 'approval.quoteReview', label: '审批中心·报价单审核', applicant: '报价单创建人', approver: '审批人', exemptOwner: true },
  { action: 'approval.saleReturn', label: '审批中心·销售退货财务审核', applicant: '退货单创建人', approver: '审批人', exemptOwner: true },
  { action: 'approval.productAudit', label: '审批中心·商品审核', applicant: '商品创建人', approver: '审批人', exemptOwner: true },
  { action: 'approval.supplierPrice', label: '审批中心·供应商价格审核', applicant: '价格记录创建人', approver: '审批人', exemptOwner: true },
];

/** SoD 违规异常（403）：申请人与审批人冲突。 */
export class SodViolation extends Error {
  status = 403;
  constructor(message: string) {
    super(message);
    this.name = 'SodViolation';
  }
}

/**
 * 统一 SoD 强制：审核/审批服务在写入审核状态前调用。
 * @param admin    当前操作人（ctx.admin）
 * @param action   规则键（SOD_RULES[].action）
 * @param applicantId 申请人（单据创建人）ID
 * @throws SodViolation 冲突时（403）
 */
export function checkSod(admin: any, action: string, applicantId: string | number | null | undefined): void {
  const rule = SOD_RULES.find((r) => r.action === action);
  if (!rule) return; // 未注册规则不强制（向后兼容）
  if (rule.exemptOwner && admin?.role === 'owner') return;
  if (applicantId != null && String(applicantId) === String(admin?._id)) {
    throw new SodViolation(`职责分离（${rule.label}）：${rule.approver}不能是申请人（${rule.applicant}），请由其他审核人处理`);
  }
}

/** 策略查询（审批中心页面/审计展示用）。 */
export function sodPolicy() {
  return SOD_RULES.map((r) => ({ ...r }));
}
