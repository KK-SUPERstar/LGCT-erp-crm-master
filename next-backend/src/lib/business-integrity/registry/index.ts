/**
 * 业务不变量注册中心（代码侧权威定义；数据库 bi_invariants 表保存镜像与版本，
 * 供独立管理控制平面读取、发布/校验，但 core 约束不可被策略关闭）。
 *
 * B-063/B-064 分阶段接线口径（如实标注，不伪造覆盖率）：
 *  - B-063 已内核实线：inventory（手工调整/批量导入）、sale（建单/作废/删除/审核/出库/应收三段）。
 *  - B-064 板块二已内核实线：payment（收款/冲销+凭证）、purchase（收货+凭证+执行证据）、
 *    purchasereturn（退货/撤销+凭证+冲销）、salesreturn（退货/财务确认/删除+成本收入凭证+冲销）、
 *    invoice（DOC-01 状态机）。
 *  - 仍为 partial：FIN-01（paymentout/expense/otherincome/invoice 凭证）、DOC-01（paymentout/quote）、
 *    CON-01（轻量财务单据与前端自动注入）、WF-01（销售流程模板 mandatory 动作），
 *    main 既有前置校验继续生效，不被本内核移除。
 */
import type { InvariantDefinition } from '../types';

export const INVARIANTS: InvariantDefinition[] = [
  {
    code: 'INV-01',
    name: '不允许超出策略规定的可用库存',
    category: 'inventory',
    core: true,
    version: '1.0.1',
    description: '库存扣减必须使用带 stock >= qty 条件的原子 UPDATE；数据库 CHECK (stock >= 0) NOT VALID 强制新写入；预留链路（reservation）在可预留库存行锁（FOR UPDATE）内按聚合可用量校验后写入，可用不足为业务拒绝不写违规。',
    enforcementLayers: ['db.constraint', 'precheck', 'atomic.conditional-update', 'commit-check', 'row-lock'],
    scopeModules: ['inventory', 'sale', 'salesreturn', 'purchasereturn', 'reservation'],
    status: 'enforced',
  },
  {
    code: 'INV-02',
    name: '库存余额与库存流水一致',
    category: 'inventory',
    core: true,
    version: '1.0.0',
    description: '每笔影响库存的事务在提交前核对 products.stock 与未删除 inventories 流水净额；周期对账发现历史差异。',
    enforcementLayers: ['commit-check', 'reconciliation'],
    scopeModules: ['inventory', 'sale'],
    status: 'enforced',
  },
  {
    code: 'FIN-01',
    name: '每张会计凭证借贷平衡',
    category: 'finance',
    core: true,
    version: '1.0.1',
    description: '过账服务在代码侧校验借贷总额相等且大于 0；PostgreSQL 触发器在过账时再次校验，不平衡拒绝提交。',
    enforcementLayers: ['service.check', 'db.trigger', 'reconciliation'],
    scopeModules: ['sale', 'purchase', 'payment', 'purchasereturn', 'salesreturn'],
    status: 'partial',
    gapReason: '总账凭证模型已上线：销售/采购收货/收付款/采购退货/销售退货链路实线（过账+冲销+触发器兜底+提交前核对+周期对账）；paymentout/expense/otherincome/invoice 的凭证接线在后续板块（main 既有财务统计不受影响）。',
  },
  {
    code: 'FIN-02',
    name: '已过账凭证不得直接修改',
    category: 'finance',
    core: true,
    version: '1.0.1',
    description: 'fin_vouchers/fin_voucher_lines 的 PostgreSQL 触发器禁止修改或删除 posted 凭证及其分录；冲销只能通过反向凭证。',
    enforcementLayers: ['db.trigger', 'reversal-voucher'],
    scopeModules: ['sale', 'purchase', 'payment', 'purchasereturn', 'salesreturn'],
    status: 'enforced',
  },
  {
    code: 'FIN-03',
    name: '已关闭会计期间禁止擅自记账',
    category: 'finance',
    core: true,
    version: '1.0.1',
    description: '过账前检查 fin_accounting_periods；数据库触发器在过账时再次拒绝已关闭期间。',
    enforcementLayers: ['service.check', 'db.trigger'],
    scopeModules: ['sale', 'purchase', 'payment', 'purchasereturn', 'salesreturn'],
    status: 'enforced',
  },
  {
    code: 'PUR-01',
    name: '收货数量不得突破允许的采购数量',
    category: 'procurement',
    core: true,
    version: '1.0.1',
    description: '采购收货前置校验数量合法且不超订单；采购退货按原采购数量减已退数量校验可退上限。',
    enforcementLayers: ['precheck', 'state-machine', 'row-lock'],
    scopeModules: ['purchase', 'purchasereturn'],
    status: 'enforced',
  },
  {
    code: 'SAL-01',
    name: '出库/退货数量不得突破允许的订单数量',
    category: 'sales',
    core: true,
    version: '1.0.0',
    description: '销售出库使用行锁 + 原子库存条件更新；销售退货按原单已售数量减已退数量校验可退上限。',
    enforcementLayers: ['precheck', 'atomic.conditional-update', 'row-lock'],
    scopeModules: ['sale', 'salesreturn'],
    status: 'enforced',
  },
  {
    code: 'DOC-01',
    name: '单据状态流转必须合法',
    category: 'document',
    core: true,
    version: '1.0.1',
    description: '统一状态机校验单据合法状态及迁移，非法流转拒绝并审计；销售作废/确认/出库互斥已强制。',
    enforcementLayers: ['state-machine', 'row-lock', 'audit'],
    scopeModules: ['sale', 'invoice'],
    status: 'partial',
    gapReason: 'sale/invoice 状态机经 assertDocumentTransition 接线（发票含 DOC-01 违规审计与执行证据）；purchase 为内联守卫+DOC-01 执行证据；salesreturn/purchasereturn/paymentout/quote 的统一状态机断言在后续板块。',
  },
  {
    code: 'MFG-01',
    name: '生产投入产出符合损耗与计量规则',
    category: 'manufacturing',
    core: true,
    version: '1.0.0',
    description: '预留：当前 ERP 尚无 BOM、生产工单、工序报工模块，不能在线执行该不变量。',
    enforcementLayers: ['contract.reserved'],
    scopeModules: ['manufacturing'],
    status: 'gap',
    gapReason: 'main 没有生产制造模块；不伪造执行结果。',
  },
  {
    code: 'QMS-01',
    name: '不合格物料不得违规进入可用库存',
    category: 'quality',
    core: true,
    version: '1.0.0',
    description: '预留：当前 ERP 尚无质检单、批次检验状态模型，不能在线执行该不变量。',
    enforcementLayers: ['contract.reserved'],
    scopeModules: ['quality'],
    status: 'gap',
    gapReason: 'main 没有质检/批次检验模块；不伪造执行结果。',
  },
  {
    code: 'TEN-01',
    name: '禁止跨租户访问业务数据',
    category: 'tenant',
    core: true,
    version: '1.0.1',
    description: '认证租户由 resolveTenant 解析并在写入/行锁/更新 SQL 中强制 tenant_id 条件；租户不一致按不存在处理。',
    enforcementLayers: ['authenticated-context', 'sql.tenant-predicate', 'row-lock', 'audit'],
    scopeModules: ['sale', 'purchase', 'inventory', 'invoice', 'payment', 'paymentout', 'salesreturn', 'purchasereturn', 'product', 'client', 'supplier', 'quote', 'pricing', 'supplierprice', 'reservation'],
    status: 'enforced',
  },
  {
    code: 'CON-01',
    name: '重复请求不得导致重复扣款或出库',
    category: 'idempotency',
    core: true,
    version: '1.0.2',
    description: '统一幂等存储 idempotency_keys（023 平台层，PK tenant_id+key + request_hash 同键异参 409 + 24h 重放窗口 + 陈旧占位接管）；业务事务接受 Idempotency-Key / X-Idempotency-Key，同键同参只执行一次并重放已提交响应。租户 CON-01 策略 config.requiredIn 指定实体后，缺少幂等键的请求在事务入口被拒绝。',
    enforcementLayers: ['idempotency-table', 'transactional-response-cache', 'unique-key', 'tenant-policy.requiredIn'],
    scopeModules: ['sale', 'inventory', 'payment', 'invoice', 'purchasereturn', 'salesreturn', 'purchase', 'reservation'],
    status: 'partial',
    gapReason: '幂等统一走 023 平台层（不另建 bi_idempotency_keys 双表）；sale/inventory/payment/invoice/purchasereturn/salesreturn/purchase/reservation 已在内核事务级接入并支持租户 requiredIn 强制；轻量财务单据与前端自动注入幂等键在后续板块。',
  },
  {
    code: 'WF-01',
    name: '不得绕过强制审批节点',
    category: 'workflow',
    core: true,
    version: '1.0.1',
    description: '采购收货必须已审核通过；未审批收货被拒绝。',
    enforcementLayers: ['workflow-guard', 'state-machine', 'row-lock'],
    scopeModules: ['purchase', 'sale'],
    status: 'partial',
    gapReason: '采购收货审核门禁已入内核（未审核拒绝+WF-01 违规审计+执行证据）；销售流程模板的 mandatory 动作运行期强制在后续板块。',
  },
];

export function getInvariant(code: string): InvariantDefinition | undefined {
  return INVARIANTS.find((x) => x.code === code);
}

export function assertKnownInvariant(code: string): InvariantDefinition {
  const found = getInvariant(code);
  if (!found) throw new Error(`未知业务不变量: ${code}`);
  return found;
}
