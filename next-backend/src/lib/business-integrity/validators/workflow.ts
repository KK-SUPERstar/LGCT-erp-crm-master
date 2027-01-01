/**
 * 工作流强制节点守卫（WF-01）。
 * 与 policy/workflowRegistry 的 WORKFLOW_GUARDRAILS 共用语义：强制审批节点不得被绕过。
 */
import { BusinessIntegrityError } from '../types';

export function assertApprovalGate(opts: {
  entity: string;
  auditStatus?: string | null;
  requiredStatus?: string;
  action: string;
}): void {
  const required = opts.requiredStatus || 'approved';
  if ((opts.auditStatus || 'pending') !== required) {
    throw new BusinessIntegrityError(
      `${opts.entity} 尚未完成强制审核审批节点（要求 ${required}，当前 ${opts.auditStatus || 'pending'}），不能执行 ${opts.action}`,
      { status: 400, invariantCode: 'WF-01', detail: { ...opts, required } },
    );
  }
}