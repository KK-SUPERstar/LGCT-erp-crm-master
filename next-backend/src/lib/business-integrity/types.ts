/**
 * Business Integrity Kernel — 公共类型。
 *
 * 设计边界：
 *  - 管理控制平面可以定义流程/策略与容差，但不能关闭 core 不变量或绕过本内核。
 *  - 所有写事务通过 `runBusinessTransaction` 执行：事务内前置校验、提交前校验、审计留痕，
 *    任一校验失败则整笔事务回滚。
 */
import type { PoolClient } from 'pg';

export type InvariantStatus = 'enforced' | 'partial' | 'gap' | 'declared';
export type InvariantCategory = 'inventory' | 'finance' | 'procurement' | 'sales' | 'document' | 'manufacturing' | 'quality' | 'tenant' | 'idempotency' | 'workflow';

export interface InvariantDefinition {
  code: string;
  name: string;
  category: InvariantCategory;
  core: boolean;
  version: string;
  description: string;
  enforcementLayers: string[];
  scopeModules: string[];
  status: InvariantStatus;
  gapReason?: string;
}

export interface BusinessTxMeta {
  tenantId: string;
  actorId?: string | null;
  entity: string;
  action: string;
  idempotencyKey?: string | null;
  /** 同键异参判定摘要（sha256(body)；携带幂等键时必填） */
  requestHash?: string;
  /** 内部行级事务（如批量导入逐行提交）仅校验入口幂等策略，不逐行占用幂等键 */
  skipIdempotencyEnforcement?: boolean;
  requestId?: string | null;
  requestPath?: string | null;
}

export interface CommitCheck {
  code: string;
  label: string;
  run: (tx: PoolClient, scope: BusinessTxScope) => Promise<void>;
}

export interface BusinessTxScope {
  meta: BusinessTxMeta;
  productIds: Set<string>;
  voucherIds: Set<string>;
  checks: CommitCheck[];
  /** 记录本事务改动过的商品，提交前核对库存余额与流水一致 */
  trackProduct(productId: string | null | undefined): void;
  /** 记录本事务生成的会计凭证，提交前核对借贷平衡 */
  trackVoucher(voucherId: string | null | undefined): void;
  /** 注册事务提交前校验；失败将回滚整个业务事务 */
  registerCommitCheck(check: CommitCheck): void;
  /** 事务内一条业务执行证据（成功提交才保留） */
  recordExecution(invariantCode: string, detail?: Record<string, unknown>): Promise<void>;
}

export class BusinessIntegrityError extends Error {
  status: number;
  invariantCode?: string;
  detail?: Record<string, unknown>;

  constructor(message: string, opts: { status?: number; invariantCode?: string; detail?: Record<string, unknown> } = {}) {
    super(message);
    this.name = 'BusinessIntegrityError';
    this.status = opts.status ?? 400;
    this.invariantCode = opts.invariantCode;
    this.detail = opts.detail;
  }
}