/**
 * 权限守卫：基于模块权限的接口访问控制。
 */
import { can, ENTITY_MODULE, moduleLabel } from '@/lib/permissions';
import { forbidden, unauthorized } from '@/lib/http/response';
import type { Admin } from '@/lib/auth';

export function requireRole(admin: Admin | null, ...roles: string[]) {
  if (!admin || !admin.role) return unauthorized();
  if (!roles.includes(admin.role)) {
    return forbidden(`当前角色（${admin.role}）没有权限执行该操作`);
  }
  return null;
}

export function requireModule(admin: Admin | null, module: string) {
  if (!admin) return unauthorized();
  if (!can(admin, module)) {
    return forbidden(`当前账号没有「${moduleLabel(module)}」权限，请联系管理员开通`);
  }
  return null;
}

export function requireEntityWrite(admin: Admin | null, entity: string) {
  const module = ENTITY_MODULE[entity] || 'settings';
  return requireModule(admin, module);
}

/** 读操作权限：实体有明确模块归属时校验，否则放行（如自定义查询/聚合接口） */
export function requireEntityRead(admin: Admin | null, entity: string, action: string = '') {
  // 财务视角的跨实体查询：应收台账归财务、应付台账归财务。
  // 这些 action 仍挂在 sale/purchase 实体下，但读取权限应以 finance 为准。
  const key = `${entity}/${action}`;
  if (key === 'sale/receivables' || key === 'purchase/payables') {
    return requireModule(admin, 'finance');
  }
  // 业务依赖读取：销售开单需要读商品目录（客户资料仍由客户模块控制），
  // 采购建单需要读商品目录。只开放读取，商品维护写操作仍单独控制。
  const dependencies: Record<string, string[]> = {
    product: ['product', 'sale', 'purchase', 'inventory'],
    // 销售中心：客户、商机、跟进记录与收银流水依赖销售/客户模块读取。
    client: ['customer', 'sale'],
    opportunity: ['customer', 'sale'],
    opportunitynote: ['customer', 'sale'],
    payment: ['finance', 'sale'],
    paymentmode: ['finance', 'sale'],
    // 财务审核需要读取待审报价/采购单与调价历史，销售/客户也要能看报价列表。
    quote: ['invoice', 'finance', 'customer', 'sale'],
    // 仓库管理包含采购入库单与销售出库单，库存岗位需要读取对应单据。
    purchase: ['purchase', 'finance', 'inventory'],
    sale: ['sale', 'finance', 'inventory'],
    pricechange: ['product', 'finance'],
  };
  const allowedModules = dependencies[entity];
  if (allowedModules) {
    if (!admin) return unauthorized();
    if (!allowedModules.some((module) => can(admin, module))) {
      return forbidden(`当前账号没有读取「${moduleLabel(ENTITY_MODULE[entity] || entity)}」数据的权限`);
    }
    return null;
  }
  const module = ENTITY_MODULE[entity];
  if (!module) return null;
  return requireModule(admin, module);
}
