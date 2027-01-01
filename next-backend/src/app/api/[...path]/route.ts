/**
 * 统一 API 分发入口：/api/[...path] -> entity/action
 *
 * 复刻旧 Express appApi.js 的 routerApp 行为：
 *   - 写操作要求拥有该实体所属模块权限，读操作登录即可
 *   - 通用 CRUD 走 crudHandler；有定制业务逻辑的走 customHandlers
 */
import { NextRequest, NextResponse } from 'next/server';
import { authenticate } from '@/lib/auth';
import { requireEntityWrite, requireEntityRead, requireModule } from '@/lib/auth/guard';
import { actionPermissionFor, can, canAction } from '@/lib/permissions';
import { unauthorized, notFound, serverError, forbidden, fail } from '@/lib/http/response';
import { csrfGuard } from '@/lib/http/csrf';
import { ENTITIES } from '@/lib/entities';
import {
  handleList,
  handleListAll,
  handleRead,
  handleCreate,
  handleUpdate,
  handleDelete,
  handleSearch,
  handleFilter,
  handleSummary,
  type Ctx,
} from '@/lib/http/crudHandler';
import { customHandlers } from '@/lib/business';
import {
  isEntityEnabledForTenant,
  isTenantUsable,
  labModuleForEntity,
  loadRuntimeBundles,
} from '@/lib/tenant-runtime';

export const dynamic = 'force-dynamic';

const READ_ACTIONS = new Set(['read', 'list', 'listAll', 'search', 'filter', 'summary']);
const WRITE_ACTIONS = new Set(['create', 'update', 'delete', 'bulkCreate', 'mail', 'convert', 'audit', 'review', 'receive', 'priceAudit', 'submitPrice', 'finance', 'delivery', 'settle', 'receipt', 'save', 'adjust']);

/** 动作级权限：审核类动作要求独立授予，不能仅凭模块权限执行 */
function requireAction(admin: any, entity: string, action: string) {
  const needed = actionPermissionFor(entity, action);
  if (!needed) return null;
  if (!canAction(admin, needed)) {
    return forbidden(`当前角色没有「审核」权限，该操作仅财务或经授权账号可执行`);
  }
  return null;
}

/** 开单依赖：销售单需要客户模块，采购单需要商品模块；避免只凭被依赖的只读权限越权建单 */
function requireCreateDependency(admin: any, entity: string, action: string) {
  if (action !== 'create') return null;
  if (entity === 'sale') return requireModule(admin, 'customer');
  if (entity === 'purchase') return requireModule(admin, 'product');
  return null;
}

/**
 * 财务审核写操作：财务角色默认只有 finance/sale，没有 product、purchase、invoice。
 * 这些端点只做审价/审核状态落库，不应按被审实体所属模块拦截，否则财务页面看得见却全部 403。
 * 写入仍要求 finance 模块；审核动作再由 requireAction 单独要求 approve。
 */
const FINANCE_AUDIT_WRITES = new Set([
  'sale/priceAudit',
  'salesreturn/finance',
  'quote/review',
  'product/review',
  'purchase/audit',
  'pricing/save',
  'pricing/adjust',
  'supplierprice/review',
]);

/**
 * 销售中心写入：报价与前台收银在 Web 销售导航下，由 sale/customer 模块承载。
 * 不能只按 invoice/finance 拦截，否则销售、客户岗位看得见却无法建报价或收银。
 */
const SALES_WRITES = new Set([
  'quote/create',
  'quote/update',
  'quote/delete',
  'payment/create',
  'payment/gateway/pay',
]);

/**
 * 仓库写入：库存岗位需要建采购入库单、确认收货并执行销售出库。
 * 审核仍由财务权限控制，仓库只承接执行环节。
 */
const WAREHOUSE_WRITES = new Set([
  'purchase/create',
  'purchase/receive',
  'purchase/place',
  'sale/delivery',
]);

function requireBusinessWrite(admin: any, entity: string, action: string) {
  if (FINANCE_AUDIT_WRITES.has(`${entity}/${action}`)) {
    return requireModule(admin, 'finance');
  }
  if (WAREHOUSE_WRITES.has(`${entity}/${action}`)) {
    if (
      can(admin, 'inventory') ||
      can(admin, 'purchase') ||
      can(admin, 'sale')
    ) {
      return null;
    }
    return forbidden('当前账号没有「仓库」「采购」或「销售」权限，无法执行该操作');
  }
  if (SALES_WRITES.has(`${entity}/${action}`)) {
    if (
      can(admin, 'sale') ||
      can(admin, 'finance') ||
      can(admin, 'invoice') ||
      can(admin, 'customer')
    ) {
      return null;
    }
    return forbidden('当前账号没有「销售」或「客户」权限，无法执行该操作');
  }
  return requireEntityWrite(admin, entity);
}

/**
 * 租户能力门禁：控制平面未给当前租户开通对应模块时，接口直接 403。
 * 即使 owner 拥有全部账号权限，也不能越过租户订阅/组合边界。
 */
function requireTenantModule(admin: any, entity: string) {
  if (isEntityEnabledForTenant(admin?.tenantId, entity)) return null;
  const labModule = labModuleForEntity(entity) || 'unknown';
  return forbidden(`当前租户未开通该业务模块（${labModule}），无法访问 ${entity}`);
}

/**
 * 租户可用性门禁（B-018）：status=disabled 的租户拒绝业务 API。
 * default 存量租户（未命中快照）保持兼容可用。
 */
async function requireTenantUsable(admin: any) {
  await loadRuntimeBundles();
  if (isTenantUsable(admin?.tenantId)) return null;
  return forbidden('租户已停用，相关业务接口不可用');
}

async function dispatch(ctx: Ctx): Promise<NextResponse> {
  const { entity, action } = ctx;

  // 1. 定制业务逻辑优先
  const custom = customHandlers(entity, action);
  if (custom) {
    return custom(ctx);
  }

  // 2. 通用 CRUD
  switch (action) {
    case 'list':
      return handleList(ctx);
    case 'listAll':
      return handleListAll(ctx);
    case 'read':
      return handleRead(ctx);
    case 'create':
      return handleCreate(ctx);
    case 'update':
      return handleUpdate(ctx);
    case 'delete':
      return handleDelete(ctx);
    case 'search':
      return handleSearch(ctx);
    case 'filter':
      return handleFilter(ctx);
    case 'summary':
      return handleSummary(ctx);
    default:
      return notFound(`未知操作 ${entity}/${action}`);
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const [entity, action = 'list', id] = path;

  const meta = ENTITIES[entity];
  const hasCustom = Boolean(customHandlers(entity, action));
  if (!meta && !hasCustom) return notFound(`未知实体 ${entity}`);

  try {
    // 认证移入 try：DB 故障时 authenticate 抛出经错误映射统一返回 503（P2-02）
    const admin = await authenticate(req);
    if (!admin) return unauthorized();
    const ctx: Ctx = { req, admin, entity, action, id, meta };
    const usable = await requireTenantUsable(admin);
    if (usable) return usable;
    // 租户组合门禁优先于账号权限：未开通模块整块拒绝
    const tenantGuard = requireTenantModule(admin, entity);
    if (tenantGuard) return tenantGuard;
    // 读操作：实体有模块归属时校验模块权限，防止手输 URL / 直接调接口越权读取
    const readGuard = requireEntityRead(admin, entity, action);
    if (readGuard) return readGuard;
    // 写操作走权限校验（GET 里的 convert 是写操作特例）
    if (action === 'convert' || WRITE_ACTIONS.has(action)) {
      const guard = requireBusinessWrite(admin, entity, action);
      if (guard) return guard;
    }
    const actionGuard = requireAction(admin, entity, action);
    if (actionGuard) return actionGuard;
    return await dispatch(ctx);
  } catch (err: any) {
    console.error(`[api] GET /${entity}/${action}`, err);
    // 4xx 业务异常保留可读文案；5xx 一律脱敏，避免把表名/连接串片段回给前端
    const status = Number(err?.status) || 500;
    if (status < 500) return fail(err?.message || '请求失败', status);
    // 503 是 pool.mapDbError 映射的固定文案（P2-02），内容安全可透传；其余 5xx 一律脱敏
    if (status === 503) return fail('数据库暂不可用，请稍后重试', 503);
    return serverError();
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const [entity, action = 'create', id] = path;

  const csrf = csrfGuard(req);
  if (csrf) return csrf;

  const meta = ENTITIES[entity];
  const hasCustom = Boolean(customHandlers(entity, action));
  if (!meta && !hasCustom) return notFound(`未知实体 ${entity}`);

  try {
    // 认证移入 try：DB 故障时 authenticate 抛出经错误映射统一返回 503（P2-02）
    const admin = await authenticate(req);
    if (!admin) return unauthorized();
    const ctx: Ctx = { req, admin, entity, action, id, meta };
    const usable = await requireTenantUsable(admin);
    if (usable) return usable;
    const tenantGuard = requireTenantModule(admin, entity);
    if (tenantGuard) return tenantGuard;
    const guard = requireBusinessWrite(admin, entity, action);
    if (guard) return guard;
    const dependencyGuard = requireCreateDependency(admin, entity, action);
    if (dependencyGuard) return dependencyGuard;
    const actionGuard = requireAction(admin, entity, action);
    if (actionGuard) return actionGuard;
    return await dispatch(ctx);
  } catch (err: any) {
    console.error(`[api] POST /${entity}/${action}`, err);
    const status = Number(err?.status) || 500;
    if (status < 500) return fail(err?.message || '请求失败', status);
    // 503 是 pool.mapDbError 映射的固定文案（P2-02），内容安全可透传；其余 5xx 一律脱敏
    if (status === 503) return fail('数据库暂不可用，请稍后重试', 503);
    return serverError();
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const [entity, action = 'update', ...rest] = path;
  const id = rest[0];
  const subPath = rest[1]; // 如 receivable/123/settle 里的 'settle'

  const csrf = csrfGuard(req);
  if (csrf) return csrf;

  const meta = ENTITIES[entity];
  const hasCustom = Boolean(customHandlers(entity, action));
  if (!meta && !hasCustom) return notFound(`未知实体 ${entity}`);

  try {
    // 认证移入 try：DB 故障时 authenticate 抛出经错误映射统一返回 503（P2-02）
    const admin = await authenticate(req);
    if (!admin) return unauthorized();
    const ctx: Ctx = { req, admin, entity, action, id, subPath, meta };
    const usable = await requireTenantUsable(admin);
    if (usable) return usable;
    const tenantGuard = requireTenantModule(admin, entity);
    if (tenantGuard) return tenantGuard;
    const guard = requireBusinessWrite(admin, entity, action);
    if (guard) return guard;
    const actionGuard = requireAction(admin, entity, action);
    if (actionGuard) return actionGuard;
    return await dispatch(ctx);
  } catch (err: any) {
    console.error(`[api] PATCH /${entity}/${action}`, err);
    const status = Number(err?.status) || 500;
    if (status < 500) return fail(err?.message || '请求失败', status);
    // 503 是 pool.mapDbError 映射的固定文案（P2-02），内容安全可透传；其余 5xx 一律脱敏
    if (status === 503) return fail('数据库暂不可用，请稍后重试', 503);
    return serverError();
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const [entity, action = 'delete', id] = path;

  const csrf = csrfGuard(req);
  if (csrf) return csrf;

  const meta = ENTITIES[entity];
  const hasCustom = Boolean(customHandlers(entity, action));
  if (!meta && !hasCustom) return notFound(`未知实体 ${entity}`);

  try {
    // 认证移入 try：DB 故障时 authenticate 抛出经错误映射统一返回 503（P2-02）
    const admin = await authenticate(req);
    if (!admin) return unauthorized();
    const ctx: Ctx = { req, admin, entity, action, id, meta };
    const usable = await requireTenantUsable(admin);
    if (usable) return usable;
    const tenantGuard = requireTenantModule(admin, entity);
    if (tenantGuard) return tenantGuard;
    const guard = requireBusinessWrite(admin, entity, action);
    if (guard) return guard;
    const actionGuard = requireAction(admin, entity, action);
    if (actionGuard) return actionGuard;
    return await dispatch(ctx);
  } catch (err: any) {
    console.error(`[api] DELETE /${entity}/${action}`, err);
    const status = Number(err?.status) || 500;
    if (status < 500) return fail(err?.message || '请求失败', status);
    // 503 是 pool.mapDbError 映射的固定文案（P2-02），内容安全可透传；其余 5xx 一律脱敏
    if (status === 503) return fail('数据库暂不可用，请稍后重试', 503);
    return serverError();
  }
}
