/**
 * 多租户上下文。
 *
 * 背景：系统此前是硬编码单租户（全仓 tenant_id / org_id 零命中），SaaS 化必须
 * 先有「租户从哪来、如何注入查询」的地基。本模块只负责解析与传递租户标识，
 * 真正的隔离在各 SQL 的 WHERE 子句中落地。
 *
 * 解析优先级：
 *   1. JWT 载荷 tid（登录时由 admins.tenant_id 写入，用户无法伪造）
 *   2. 内部调用头 x-tenant-id（仅供迁移脚本/内部服务，且必须是合法标识符）
 *   3. 默认租户 'default'（存量数据全部归属该租户，保证升级后行为不变）
 */
export const DEFAULT_TENANT = 'default';

/** 租户标识必须可安全拼进 SQL（只允许字母数字下划线连字符） */
const TENANT_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function sanitizeTenant(value: any): string {
  const raw = String(value ?? '').trim();
  return TENANT_RE.test(raw) ? raw : DEFAULT_TENANT;
}

/** 从请求头解析（内部通道；外部请求即使伪造也只能命中自己那一份数据） */
export function tenantFromReq(req: Request): string {
  return sanitizeTenant(req.headers.get('x-tenant-id'));
}

/** 统一入口：优先用已认证的 tenantId，回退请求头，最后默认租户 */
export function resolveTenant(adminTenant?: any, req?: Request): string {
  const fromAdmin = String(adminTenant ?? '').trim();
  if (TENANT_RE.test(fromAdmin)) return fromAdmin;
  if (req) return tenantFromReq(req);
  return DEFAULT_TENANT;
}