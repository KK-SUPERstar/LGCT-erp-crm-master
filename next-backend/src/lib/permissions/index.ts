/**
 * 权限模型：后端唯一权限来源（与旧 backend/src/utils/permissions.js 对齐）。
 *
 * 相比旧版，ENTITY_MODULE 补齐了 salesreturn 与 pricechange，
 * 修复「界面看得到、接口却 403」的断点。
 */

export const MODULES = [
  'dashboard', 'customer', 'invoice', 'sale', 'finance', 'product', 'inventory', 'purchase', 'settings', 'staff',
] as const;

export type Module = (typeof MODULES)[number];

/** 动作级权限：与模块权限正交。审核类动作不随模块自动获得，必须显式授予或由默认角色拥有。 */
export const ACTIONS = ['approve'] as const;
export type Action = (typeof ACTIONS)[number];

/** 动作权限的默认角色（owner 由 isOwner 统一放行，不在此列） */
export const ROLE_ACTION_DEFAULT: Record<string, string[]> = {
  finance: ['approve'],
};

/** 哪些 entity/action 组合属于审核类动作（后端强制，前端按钮按此收敛） */
export const ACTION_GUARDS: Record<string, string> = {
  'sale/priceAudit': 'approve',
  'salesreturn/finance': 'approve',
  'quote/review': 'approve',
  'product/review': 'approve',
  'purchase/audit': 'approve',
  'pricing/adjust': 'approve',
  'pricing/save': 'approve',
  'supplierprice/review': 'approve',
};

export function actionPermissionFor(entity: string, action: string): string | null {
  return ACTION_GUARDS[`${entity}/${action}`] || null;
}

export const ROLE_DEFAULT: Record<string, string[]> = {
  finance: ['dashboard', 'finance', 'sale'],
  warehouse: ['dashboard', 'product', 'inventory', 'purchase'],
  business: ['dashboard', 'customer', 'invoice', 'sale'],
};

export const ENTITY_MODULE: Record<string, string> = {
  dashboard: 'dashboard',
  finance: 'finance',
  sale: 'sale',
  salesreturn: 'sale', // 修复：销售退货归销售模块，而非 fallback 到 settings
  client: 'customer',
  invoice: 'invoice',
  quote: 'invoice',

  purchase: 'purchase',
  purchasereturn: 'purchase',
  supplier: 'purchase',
  supplierprice: 'purchase',

  product: 'product',
  pricechange: 'product', // 修复：调价归商品模块
  inventory: 'inventory',

  payment: 'finance',
  paymentout: 'finance',
  expense: 'finance',
  otherincome: 'finance',
  taxes: 'finance',
  paymentmode: 'finance',

  // 商机看板归客户经营；跟进记录随商机一起授权
  opportunity: 'customer',
  opportunitynote: 'customer',
  // 审批中心归财务职能：此前挂 dashboard，导致 custom 权限账号（如 [finance, approve, sale]）
  // 缺 dashboard 模块时审批中心完全不可用（即便已授予 approve 动作权限）。decide 的 approve 动作校验仍独立生效。
  approval: 'finance',
};

export const GRANTABLE_MODULES = MODULES.filter((m) => m !== 'settings' && m !== 'staff');

export function normalizePermissions(list: any): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const key = String(raw ?? '').trim();
    // 模块权限与动作权限都保留（approve 是动作，不属于模块）
    if ((GRANTABLE_MODULES.includes(key as any) || (ACTIONS as readonly string[]).includes(key)) && !seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

export function isCustomMode(admin: any): boolean {
  if (!admin) return false;
  // 三态明确：custom=自定义，all=全部可授权模块，role=按角色默认
  if (admin.permissionMode === 'custom') return true;
  if (admin.permissionMode === 'all') return false;
  if (admin.permissionMode === 'role') return false;
  return Array.isArray(admin.permissions) && admin.permissions.length > 0;
}

export function isOwner(admin: any): boolean {
  return Boolean(admin) && admin.role === 'owner';
}

export function resolvePermissions(admin: any): string[] {
  if (!admin) return [];
  if (isOwner(admin)) return MODULES.slice();
  // all：全部可授权模块（排除 settings/staff 这类管理模块）
  if (admin.permissionMode === 'all') return GRANTABLE_MODULES.slice();
  if (isCustomMode(admin)) return normalizePermissions(admin.permissions);
  return ROLE_DEFAULT[admin.role] || [];
}

export function can(admin: any, module: string): boolean {
  if (!admin) return false;
  if (isOwner(admin)) return true;
  return resolvePermissions(admin).includes(module);
}

/** 当前账号被授予的动作权限（含角色默认） */
export function resolveActions(admin: any): string[] {
  if (!admin) return [];
  if (isOwner(admin)) return ACTIONS.slice();
  const base = ROLE_ACTION_DEFAULT[admin.role] || [];
  const granted = Array.isArray(admin.permissions)
    ? admin.permissions.filter((p: any) => (ACTIONS as readonly string[]).includes(String(p)))
    : [];
  return Array.from(new Set([...base, ...granted])) as string[];
}

/** 判断账号是否拥有某个动作权限。owner 放行；finance 默认有 approve；custom 模式需显式授予。 */
export function canAction(admin: any, action: string): boolean {
  if (!admin) return false;
  if (isOwner(admin)) return true;
  return resolveActions(admin).includes(action);
}

export const MODULE_LABELS: Record<string, string> = {
  dashboard: '销售大盘',
  customer: '客户',
  invoice: '发票',
  sale: '销售单',
  finance: '财务',
  product: '商品',
  inventory: '库存',
  purchase: '采购',
  settings: '设置',
  staff: '员工',
};

export function moduleLabel(module: string): string {
  return MODULE_LABELS[module] || module;
}
