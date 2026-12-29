/**
 * 租户运行时组合（由独立管理控制平面导出的只读快照驱动）。
 *
 * 控制平面（实验室阶段为 Python + 独立 SQLite）负责写入租户模块组合；
 * 真实 ERP 运行时只读取导出的 runtime-bundles.json，不直接打开管理库。
 *
 * 未配置/找不到快照时回退为「未启用租户裁剪」，保持既有账号与默认租户行为不变。
 */
import fs from 'node:fs';
import path from 'node:path';

export interface TenantRuntimeBundle {
  tenant?: { tenant_id?: string; name?: string; industry?: string; status?: string };
  enabled_modules: string[];
  module_versions?: Record<string, string>;
  capabilities?: string[];
  process_versions?: Record<string, string>;
  strategy_versions?: Record<string, string>;
  frontend_routes?: string[];
  hidden_routes?: string[];
  jobs?: string[];
  source_files?: string[];
}

interface RuntimeBundleDocument {
  schema: string;
  generated_at?: string;
  source?: string;
  tenant_count?: number;
  bundles: Record<string, TenantRuntimeBundle>;
}

export interface TenantRuntimeSummary {
  tenantId: string;
  enforced: boolean;
  status?: string;
  enabledModules: string[] | null;
  hiddenRoutes: string[];
  frontendRoutes: string[];
  jobs: string[];
}

/**
 * 真实 ERP entity -> 实验室模块 ID。
 * 以 module-registry.json 的 source_files / owned_tables 归属为准。
 */
export const LAB_MODULE_BY_ENTITY: Record<string, string> = {
  client: 'master_data',
  supplier: 'master_data',

  product: 'inventory',
  inventory: 'inventory',
  pricechange: 'inventory',
  pricing: 'inventory',

  sale: 'sales',
  salesreturn: 'sales',
  quote: 'sales',
  opportunity: 'sales',
  opportunitynote: 'sales',

  purchase: 'procurement',
  purchasereturn: 'procurement',
  supplierprice: 'procurement',

  invoice: 'finance',
  payment: 'finance',
  paymentout: 'finance',
  expense: 'finance',
  otherincome: 'finance',
  taxes: 'finance',
  paymentmode: 'finance',
  settlement: 'finance',

  approval: 'approval',

  dashboard: 'platform',
  staff: 'platform',
  settings: 'platform',
};

/** 实验室模块 -> 真实 ERP 权限模块（MODULES）。 */
export const ERP_PERMISSION_MODULES_BY_LAB_MODULE: Record<string, string[]> = {
  platform: ['dashboard', 'settings', 'staff'],
  master_data: ['customer'],
  inventory: ['product', 'inventory'],
  sales: ['sale', 'invoice'],
  procurement: ['purchase'],
  finance: ['finance'],
  approval: [],
  quality: [],
};

let cached: { path: string; mtimeMs: number; doc: RuntimeBundleDocument | null } | null = null;

export function resetRuntimeBundleCache() {
  cached = null;
}

function candidateBundlePaths(): string[] {
  if (process.env.LGCT_RUNTIME_BUNDLE_FILE) {
    return [path.resolve(process.env.LGCT_RUNTIME_BUNDLE_FILE)];
  }
  // 本地双仓布局：I:\LGCT-erp-crm-master\next-backend 与 I:\lgct-blueprint-lab 并列
  return [
    path.resolve(process.cwd(), '../../lgct-blueprint-lab/registry/runtime-bundles.json'),
    path.resolve(process.cwd(), '../lgct-blueprint-lab/registry/runtime-bundles.json'),
  ];
}

function readRuntimeDocument(): RuntimeBundleDocument | null {
  for (const file of candidateBundlePaths()) {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(file);
      if (!stat.isFile()) continue;
    } catch {
      continue;
    }
    if (cached && cached.path === file && cached.mtimeMs === stat.mtimeMs) {
      return cached.doc;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || typeof parsed.bundles !== 'object' || parsed.bundles === null) {
        throw new Error('runtime bundle 缺少 bundles 对象');
      }
      for (const [tenantId, bundle] of Object.entries(parsed.bundles)) {
        if (!bundle || typeof bundle !== 'object' || !Array.isArray((bundle as any).enabled_modules)) {
          throw new Error(`租户 ${tenantId} 的 runtime bundle 缺少 enabled_modules`);
        }
      }
      cached = { path: file, mtimeMs: stat.mtimeMs, doc: parsed as RuntimeBundleDocument };
      return cached.doc;
    } catch (err: any) {
      console.error('[tenant-runtime] 读取 runtime bundle 失败：', err?.message || err);
      cached = { path: file, mtimeMs: stat.mtimeMs, doc: null };
      return null;
    }
  }
  return null;
}

export function getTenantRuntime(tenantId?: string): TenantRuntimeBundle | null {
  if (!tenantId) return null;
  const doc = readRuntimeDocument();
  return doc?.bundles?.[tenantId] || null;
}

export function getTenantRuntimeSummary(tenantId?: string): TenantRuntimeSummary {
  const id = tenantId || 'default';
  const bundle = getTenantRuntime(tenantId);
  if (!bundle) {
    return {
      tenantId: id,
      enforced: false,
      enabledModules: null,
      hiddenRoutes: [],
      frontendRoutes: [],
      jobs: [],
    };
  }
  return {
    tenantId: id,
    enforced: true,
    status: bundle.tenant?.status,
    enabledModules: bundle.enabled_modules,
    hiddenRoutes: bundle.hidden_routes || [],
    frontendRoutes: bundle.frontend_routes || [],
    jobs: bundle.jobs || [],
  };
}

/** 当前租户启用的实验室模块（未命中快照时返回 null，表示不裁剪）。 */
export function enabledLabModules(tenantId?: string): string[] | null {
  const bundle = getTenantRuntime(tenantId);
  return bundle ? bundle.enabled_modules : null;
}

export function labModuleForEntity(entity: string): string | null {
  return LAB_MODULE_BY_ENTITY[entity] || null;
}

export function isEntityEnabledForTenant(tenantId: string | undefined, entity: string): boolean {
  const enabled = enabledLabModules(tenantId);
  if (enabled === null) return true;
  const labModule = labModuleForEntity(entity);
  if (!labModule) return true;
  return enabled.includes(labModule);
}

/**
 * 账号权限模块 ∩ 租户已开通模块。
 * 控制平面里的 platform 始终被视为已启用，避免把登录/设置/员工页面裁掉。
 */
export function effectiveModulesForTenant(tenantId: string | undefined, modules: string[]): string[] {
  const enabled = enabledLabModules(tenantId);
  if (enabled === null) return modules;
  const labModules = new Set(enabled);
  labModules.add('platform');
  const allowed = new Set<string>();
  for (const labModule of labModules) {
    for (const permissionModule of ERP_PERMISSION_MODULES_BY_LAB_MODULE[labModule] || []) {
      allowed.add(permissionModule);
    }
  }
  return modules.filter((m) => allowed.has(m));
}

/** 后台任务 -> 其所属实验室模块（防止 bundle.jobs 与实际启用模块漂移）。 */
export const LAB_MODULE_BY_JOB: Record<string, string> = {
  'backup.scheduler': 'platform',
};

export function isJobEnabledForTenant(tenantId: string | undefined, jobId: string): boolean {
  const bundle = getTenantRuntime(tenantId);
  if (!bundle) return true;
  if (!Array.isArray(bundle.jobs) || !bundle.jobs.includes(jobId)) return false;
  const requiredModule = LAB_MODULE_BY_JOB[jobId];
  if (requiredModule && !bundle.enabled_modules.includes(requiredModule)) return false;
  return true;
}

/** 返回已开通某任务的租户 ID；快照不存在时返回 null（走既有全局调度）。 */
export function tenantsWithJob(jobId: string): string[] | null {
  const doc = readRuntimeDocument();
  if (!doc) return null;
  return Object.entries(doc.bundles)
    .filter(([, bundle]) => bundle.tenant?.status !== 'disabled')
    .filter(([, bundle]) => {
      if (!Array.isArray(bundle.jobs) || !bundle.jobs.includes(jobId)) return false;
      const requiredModule = LAB_MODULE_BY_JOB[jobId];
      return !requiredModule || bundle.enabled_modules.includes(requiredModule);
    })
    .map(([tenantId]) => tenantId);
}