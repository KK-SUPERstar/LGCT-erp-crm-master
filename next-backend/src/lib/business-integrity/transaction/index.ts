/**
 * 业务事务包装：所有接入 Business Integrity Kernel 的写操作走这里。
 *
 * 保证：
 *  1. 幂等统一走 main 的 023 平台层（idempotency_keys：PK tenant_id+key + request_hash 同键异参
 *     409 + 24h 重放窗口 + 陈旧占位接管），与业务事务同生共死；不另建 bi_idempotency_keys 双表。
 *  2. 业务回调内可登记提交前校验（库存余额=流水、凭证借贷平衡）。
 *  3. 提交前校验失败或任意业务失败 -> 回滚 + 写违规审计。
 *  4. 成功提交时把 {success,result,message} 缓存到幂等键，重复请求重放同一响应。
 */
import { NextResponse } from 'next/server';
import type { PoolClient } from 'pg';
import { withTransaction } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { ok } from '@/lib/http/response';
import { randomUUID } from 'node:crypto';
import type { Ctx } from '@/lib/http/crudHandler';
import { beginIdempotency, storeIdempotencyResponse } from '@/lib/platform/idempotency';
import {
  BusinessIntegrityError,
  type BusinessTxMeta,
  type BusinessTxScope,
  type CommitCheck,
} from '../types';
import { assertStockLedgerConsistent } from '../validators/inventory';
import { assertVoucherBalanced } from '../domain-invariants/finance';
import { assertSafeTenantId } from '../domain-invariants/tenant';
import { isIdempotencyRequired } from '../policies';
import { recordExecutionWithClient, recordViolation } from '../audit';

const IDEMPOTENCY_RE = /^[A-Za-z0-9_.:-]{8,128}$/;

export function extractIdempotencyKey(req: Request): string | null {
  const raw = req.headers.get('idempotency-key') || req.headers.get('x-idempotency-key');
  if (!raw) return null;
  const key = raw.trim();
  if (!IDEMPOTENCY_RE.test(key)) {
    throw new BusinessIntegrityError('幂等键格式无效（需 8~128 位字母数字/._:-）', { status: 400, invariantCode: 'CON-01' });
  }
  return key;
}

export function buildBusinessTxMeta(ctx: Ctx, override?: Partial<BusinessTxMeta>): BusinessTxMeta {
  const tenantId = assertSafeTenantId(resolveTenant(ctx.admin?.tenantId, ctx.req));
  return {
    tenantId,
    actorId: ctx.admin?._id || null,
    entity: ctx.entity,
    action: `${ctx.action}${ctx.id ? `:${ctx.id}` : ''}`,
    idempotencyKey: extractIdempotencyKey(ctx.req),
    requestId: ctx.req.headers.get('x-request-id') || randomUUID(),
    requestPath: `${new URL(ctx.req.url).pathname}${ctx.id ? `#${ctx.id}` : ''}`,
    ...override,
  };
}

/**
 * 入口级幂等策略校验（用于批量入库等逐行提交、不在行事务内占用幂等键的接口）。
 */
export async function assertRequestIdempotencyPolicy(ctx: Ctx): Promise<void> {
  const tenantId = assertSafeTenantId(resolveTenant(ctx.admin?.tenantId, ctx.req));
  if (extractIdempotencyKey(ctx.req)) return;
  if (!(await isIdempotencyRequired(tenantId, ctx.entity))) return;
  const err = new BusinessIntegrityError(
    `租户 ${tenantId} 已对 ${ctx.entity} 强制启用幂等保护，请提供 Idempotency-Key 请求头（8~128 位字母数字/._:-）`,
    { status: 400, invariantCode: 'CON-01', detail: { tenantId, entity: ctx.entity, action: `${ctx.action}${ctx.id ? `:${ctx.id}` : ''}` } },
  );
  await recordViolation({
    tenantId,
    invariantCode: 'CON-01',
    entity: ctx.entity,
    action: `${ctx.action}${ctx.id ? `:${ctx.id}` : ''}`,
    actorId: ctx.admin?._id || null,
    requestId: ctx.req.headers.get('x-request-id') || randomUUID(),
    message: err.message,
    detail: err.detail || {},
  });
  throw err;
}

export function createBusinessTxScope(meta: BusinessTxMeta, tx: PoolClient): BusinessTxScope {
  const scope: BusinessTxScope = {
    meta,
    productIds: new Set(),
    voucherIds: new Set(),
    checks: [],
    trackProduct(productId) {
      if (productId) scope.productIds.add(String(productId));
    },
    trackVoucher(voucherId) {
      if (voucherId) scope.voucherIds.add(String(voucherId));
    },
    registerCommitCheck(check: CommitCheck) {
      scope.checks.push(check);
    },
    async recordExecution(invariantCode, detail) {
      await recordExecutionWithClient(tx, {
        tenantId: meta.tenantId,
        invariantCode,
        entity: meta.entity,
        action: meta.action,
        actorId: meta.actorId,
        requestId: meta.requestId,
        status: 'pass',
        detail,
      });
    },
  };
  return scope;
}

async function runCommitChecks(tx: PoolClient, scope: BusinessTxScope): Promise<void> {
  // 核心内置检查：与业务是否显式登记无关，只要跟踪了受影响对象就会在提交前核验
  if (scope.productIds.size) {
    await assertStockLedgerConsistent(tx, scope.meta.tenantId, [...scope.productIds]);
  }
  if (scope.voucherIds.size) {
    await assertVoucherBalanced(tx, [...scope.voucherIds]);
  }
  for (const check of scope.checks) {
    try {
      await check.run(tx, scope);
    } catch (err: any) {
      if (err instanceof BusinessIntegrityError) throw err;
      throw new BusinessIntegrityError(`${check.label}失败：${err?.message || '未知错误'}`, {
        status: 409,
        invariantCode: check.code,
      });
    }
  }
  // 提交成功前写入执行范围证据
  await recordExecutionWithClient(tx, {
    tenantId: scope.meta.tenantId,
    invariantCode: 'TEN-01',
    entity: scope.meta.entity,
    action: scope.meta.action,
    actorId: scope.meta.actorId,
    requestId: scope.meta.requestId,
    status: 'pass',
    message: '租户作用域 SQL 与业务事务提交前校验通过',
  });
  if (scope.productIds.size) {
    await recordExecutionWithClient(tx, {
      tenantId: scope.meta.tenantId,
      invariantCode: 'INV-02',
      entity: scope.meta.entity,
      action: scope.meta.action,
      actorId: scope.meta.actorId,
      requestId: scope.meta.requestId,
      status: 'pass',
      detail: { productIds: [...scope.productIds] },
    });
  }
  if (scope.voucherIds.size) {
    await recordExecutionWithClient(tx, {
      tenantId: scope.meta.tenantId,
      invariantCode: 'FIN-01',
      entity: scope.meta.entity,
      action: scope.meta.action,
      actorId: scope.meta.actorId,
      requestId: scope.meta.requestId,
      status: 'pass',
      detail: { voucherIds: [...scope.voucherIds] },
    });
  }
}

export async function runBusinessTransaction<T>(
  meta: BusinessTxMeta,
  fn: (tx: PoolClient, scope: BusinessTxScope) => Promise<T>,
): Promise<T> {
  try {
    if (
      !meta.idempotencyKey &&
      !meta.skipIdempotencyEnforcement &&
      (await isIdempotencyRequired(meta.tenantId, meta.entity))
    ) {
      throw new BusinessIntegrityError(
        `租户 ${meta.tenantId} 已对 ${meta.entity} 强制启用幂等保护，请提供 Idempotency-Key 请求头（8~128 位字母数字/._:-）`,
        {
          status: 400,
          invariantCode: 'CON-01',
          detail: { tenantId: meta.tenantId, entity: meta.entity, action: meta.action },
        },
      );
    }
    if (meta.idempotencyKey && meta.requestHash === undefined) {
      // 同键异参判定必须能算请求摘要；支持幂等的端点必须把解析后的 body 传进来
      throw new BusinessIntegrityError('携带幂等键的请求缺少 requestHash（需把请求体传入业务事务元数据）', {
        status: 400,
        invariantCode: 'CON-01',
      });
    }
    return await withTransaction(async (tx) => {
      const scope = createBusinessTxScope(meta, tx);
      if (meta.idempotencyKey) {
        const begin = await beginIdempotency({
          tenant: meta.tenantId,
          key: meta.idempotencyKey as string,
          requestHash: meta.requestHash as string,
          tx,
        });
        if (begin.replay) {
          const stored = begin.response || { success: true, result: null, message: '' };
          const res = ok(stored.result, stored.message || '幂等重放');
          res.headers.set('idempotent-replayed', 'true');
          return res as unknown as T;
        }
        if (begin.conflict) {
          throw new BusinessIntegrityError('幂等键与请求参数不匹配', {
            status: 409,
            invariantCode: 'CON-01',
            detail: { code: 'IDEMPOTENCY_CONFLICT' },
          });
        }
      }

      const response = await fn(tx, scope);
      await runCommitChecks(tx, scope);

      // 只有业务成功响应才缓存重放；业务拒绝（success:false）不缓存，重试重新执行校验
      if (meta.idempotencyKey && response instanceof NextResponse) {
        const body = await response.clone().json().catch(() => null) as any;
        if (body && body.success !== false) {
          await storeIdempotencyResponse({
            tenant: meta.tenantId,
            key: meta.idempotencyKey as string,
            response: { success: true, result: body.result ?? null, message: body.message || '' },
            tx,
          });
        }
      }
      return response;
    });
  } catch (err: any) {
    const code = err instanceof BusinessIntegrityError ? err.invariantCode : mapDbConstraintToInvariant(err?.code, err?.constraint);
    if (code) {
      await recordViolation({
        tenantId: meta.tenantId,
        invariantCode: code,
        entity: meta.entity,
        action: meta.action,
        actorId: meta.actorId,
        requestId: meta.requestId,
        message: err?.message || '业务不变量校验失败',
        detail: { ...(err?.detail || {}), dbCode: err?.code || null, constraint: err?.constraint || null },
      });
    }
    throw err;
  }
}

function mapDbConstraintToInvariant(dbCode?: string, constraint?: string): string | null {
  if (dbCode === '23514') {
    if (constraint?.includes('stock')) return 'INV-01';
    if (constraint?.includes('paid_within') || constraint?.includes('invoices') || constraint?.includes('payments')) return 'FIN-01';
    return 'INV-01';
  }
  if (dbCode === '23503') return 'DOC-01';
  return null;
}
