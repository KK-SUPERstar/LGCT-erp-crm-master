/**
 * 单据状态机（DOC-01）。
 * 保留业务状态集合，并显式定义允许的状态迁移；同状态操作（幂等重试）放行。
 * B-063：sale 增加 draft 起始态（main 的 CAP-GAP-024 草稿单口径）。
 */
import { BusinessIntegrityError } from '../types';

export type DocumentEntity = 'sale' | 'purchase' | 'invoice' | 'payment' | 'paymentout';

const TRANSITIONS: Record<DocumentEntity, Record<string, string[]>> = {
  sale: {
    draft: ['draft', 'confirmed', 'cancelled'],
    confirmed: ['confirmed', 'delivered', 'completed', 'cancelled'],
    delivered: ['delivered', 'completed', 'cancelled'],
    completed: ['completed', 'cancelled'],
    expired: ['expired', 'cancelled'],
    cancelled: ['cancelled'],
  },
  purchase: {
    pending: ['pending', 'approved', 'received', 'cancelled'],
    approved: ['approved', 'received', 'cancelled'],
    received: ['received', 'cancelled'],
    cancelled: ['cancelled'],
  },
  invoice: {
    draft: ['draft', 'pending', 'sent', 'cancelled', 'paid', 'overdue', 'refunded'],
    pending: ['pending', 'sent', 'paid', 'overdue', 'cancelled', 'refunded'],
    sent: ['sent', 'paid', 'overdue', 'cancelled', 'refunded'],
    overdue: ['overdue', 'paid', 'cancelled', 'refunded'],
    paid: ['paid', 'refunded'],
    refunded: ['refunded'],
    cancelled: ['cancelled'],
  },
  payment: {
    active: ['active', 'removed'],
    removed: ['removed'],
  },
  paymentout: {
    active: ['active', 'removed'],
    removed: ['removed'],
  },
};

export function assertDocumentTransition(entity: DocumentEntity, fromStatus: string | null | undefined, toStatus: string | null | undefined, context?: Record<string, unknown>): void {
  const from = String(fromStatus ?? '').trim() || (entity === 'payment' || entity === 'paymentout' ? 'active' : '');
  const to = String(toStatus ?? '').trim() || from;
  if (!from || !to) return;
  const allowed = TRANSITIONS[entity]?.[from];
  if (!allowed) {
    throw new BusinessIntegrityError(`单据状态流转非法（${entity}，DOC-01）：未知状态 ${from}`, {
      status: 400,
      invariantCode: 'DOC-01',
      detail: { entity, from, to, ...context },
    });
  }
  if (!allowed.includes(to)) {
    throw new BusinessIntegrityError(`单据状态流转非法（${entity}，DOC-01）：${from} → ${to} 不在允许路径内`, {
      status: 400,
      invariantCode: 'DOC-01',
      detail: { entity, from, to, ...context },
    });
  }
}

export function isKnownDocumentStatus(entity: DocumentEntity, status: string): boolean {
  return Boolean(TRANSITIONS[entity]?.[status]);
}
