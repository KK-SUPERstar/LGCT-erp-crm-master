/**
 * 租户运行时组合（由独立管理控制平面导出的只读快照驱动）。
 *
 * 控制平面（实验室阶段为 Python + 独立 SQLite）负责写入租户模块组合；
 * 真实 ERP 运行时只读取导出的 runtime-bundles.json，不直接打开管理库。
 *
 * 未配置/找不到快照时回退为「未启用租户裁剪」，保持既有账号与默认租户行为不变。
 */
import fs from 'node:fs';
import os from 'node:os';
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
  /** 控制面导出携带的各租户已发布版本/摘要（B-055 ACK 上报用） */
  release_versions?: Record<string, number>;
  release_checksums?: Record<string, string>;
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
  warehouse: 'inventory',
  reservation: 'inventory',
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

/** 接口模式（B-018）：控制平面拉取状态。 */
interface RemoteRuntimeState {
  doc: RuntimeBundleDocument | null;
  etag: string | null;
  fetchedAt: number;
  source: 'control-plane' | 'file';
}

let remote: RemoteRuntimeState | null = null;
let lastEtag: string | null = null;

/** 数据平面实例标识（控制面观测区分实例；默认主机名，可 env 覆盖）。 */
export function dataPlaneInstanceId(): string {
  const configured = String(process.env.ERP_INSTANCE_ID || process.env.ERP_HOSTNAME || '').trim();
  if (configured) return configured;
  try {
    return String(os.hostname() || '').trim() || 'erp-instance';
  } catch {
    return 'erp-instance';
  }
}

/** 当前 ERP 应用版本（ACK 上报 appVersion；可 env 覆盖，缺省 null）。 */
export function erpAppVersion(): string | null {
  const v = String(process.env.ERP_APP_VERSION || '').trim();
  return v || null;
}

/** 已上报 ACK 的租户版本指纹（避免 TTL 节流内重复上报；版本/摘要变化才重报）。 */
const lastAcked: Record<string, { version: number; checksum: string }> = {};

/**
 * B-055：向控制面上报运行包投递确认（POST /api/v1/runtime-bundles/ack）。
 * 确认当前实例实际加载的 tenantId/instanceId/version/checksum/appVersion，
 * 使控制面能看到期望版本与真实观测版本是否一致（runtime-observation）。
 * 上报失败仅记录日志，不阻断运行包加载（控制面不可用时降级本地缓存）。
 */
async function reportAckForDocument(baseUrl: string, doc: RuntimeBundleDocument): Promise<void> {
  const versions = doc.release_versions || {};
  const checksums = doc.release_checksums || {};
  const instanceId = dataPlaneInstanceId();
  const appVersion = erpAppVersion();
  const token = String(process.env.DATA_PLANE_TOKEN || '').trim();
  for (const [tenantId, version] of Object.entries(versions)) {
    const checksum = checksums[tenantId];
    if (!checksum) continue;
    const prev = lastAcked[tenantId];
    if (prev && prev.version === version && prev.checksum === checksum) continue; // 未变化不重报
    try {
      const res = await fetch(`${baseUrl}/api/v1/runtime-bundles/ack`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { 'x-data-plane-token': token } : {}),
        },
        body: JSON.stringify({ tenantId, instanceId, version, checksum, appVersion }),
        cache: 'no-store',
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`ACK HTTP ${res.status}`);
      lastAcked[tenantId] = { version, checksum };
      console.log(`[tenant-runtime] 运行包 ACK 已上报：租户 ${tenantId} v${version}（实例 ${instanceId}）`);
    } catch (err: any) {
      console.error(`[tenant-runtime] 运行包 ACK 上报失败（租户 ${tenantId}）：${err?.message || err}`);
    }
  }
}

/** 拉取节流间隔（毫秒）；默认 60s，可用 LGCT_RUNTIME_TTL_MS 覆盖。 */
function runtimeTtlMs(): number {
  const raw = Number(process.env.LGCT_RUNTIME_TTL_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : 60_000;
}

function validateRuntimeDocument(doc: any, source: string): RuntimeBundleDocument {
  if (!doc || typeof doc !== 'object' || typeof doc.bundles !== 'object' || doc.bundles === null) {
    throw new Error(`${source} 返回的 runtime bundle 缺少 bundles 对象`);
  }
  for (const [tenantId, bundle] of Object.entries(doc.bundles)) {
    if (!bundle || typeof bundle !== 'object' || !Array.isArray((bundle as any).enabled_modules)) {
      throw new Error(`${source} 租户 ${tenantId} 的 runtime bundle 缺少 enabled_modules`);
    }
  }
  return doc as RuntimeBundleDocument;
}

/** 把当前文档落盘为本地缓存（控制平面不可用时的降级来源）。 */
function persistRuntimeDocument(doc: RuntimeBundleDocument) {
  const target = process.env.LGCT_RUNTIME_BUNDLE_FILE
    ? path.resolve(process.env.LGCT_RUNTIME_BUNDLE_FILE)
    : candidateBundlePaths()[0];
  if (!target) return;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8');
    fs.renameSync(tmp, target);
    cached = null; // 文件已更新，强制下次重读
  } catch (err: any) {
    console.error('[tenant-runtime] runtime bundle 缓存写盘失败：', err?.message || err);
  }
}

async function fetchFromControlPlane(baseUrl: string): Promise<RuntimeBundleDocument> {
  const headers: Record<string, string> = { accept: 'application/json' };
  const token = String(process.env.DATA_PLANE_TOKEN || '').trim();
  if (token) headers['x-data-plane-token'] = token;
  if (lastEtag) headers['if-none-match'] = lastEtag;
  const res = await fetch(`${baseUrl}/api/v1/runtime-bundles`, {
    headers,
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 304 && remote?.doc) return remote.doc;
  if (!res.ok) throw new Error(`控制平面返回 HTTP ${res.status}`);
  const doc = validateRuntimeDocument(await res.json(), '控制平面');
  lastEtag = res.headers.get('etag') || null;
  return doc;
}

/**
 * 加载 runtime bundle 文档（B-018 接口模式）：
 *   1) 配置了 LGCT_CONTROL_PLANE_URL：优先实时拉取（ETag 增量、TTL 节流）；
 *      拉取失败（控制平面不可用）降级到本地缓存文件，仍无则保持上一次有效快照；
 *   2) 未配置接口：走既有静态文件模式（存量行为不变）。
 * 幂等：TTL 内重复调用直接返回当前文档。
 */
export async function loadRuntimeBundles(): Promise<RuntimeBundleDocument | null> {
  const baseUrl = String(process.env.LGCT_CONTROL_PLANE_URL || '').trim().replace(/\/+$/, '');
  if (baseUrl) {
    if (remote?.doc && Date.now() - remote.fetchedAt < runtimeTtlMs()) {
      return remote.doc;
    }
    try {
      const doc = await fetchFromControlPlane(baseUrl);
      remote = { doc, etag: lastEtag, fetchedAt: Date.now(), source: 'control-plane' };
      persistRuntimeDocument(doc);
      // B-055：采用新文档后异步上报投递确认（失败不阻断加载）
      void reportAckForDocument(baseUrl, doc);
      return doc;
    } catch (err: any) {
      console.error('[tenant-runtime] 控制平面拉取失败，降级本地缓存：', err?.message || err);
      const fallback = readRuntimeDocument();
      if (fallback) {
        remote = { doc: fallback, etag: null, fetchedAt: remote?.fetchedAt ?? 0, source: 'file' };
        return fallback;
      }
      return remote?.doc || null;
    }
  }
  const doc = readRuntimeDocument();
  if (doc) remote = { doc, etag: null, fetchedAt: Date.now(), source: 'file' };
  return doc;
}

/** 当前文档来源：control-plane / file / none（诊断与自检用）。 */
export function getRuntimeSource(): string {
  return remote?.source ?? 'none';
}

/** 统一取文档：接口模式文档优先，其次静态文件。 */
function currentDocument(): RuntimeBundleDocument | null {
  if (remote?.doc) return remote.doc;
  return readRuntimeDocument();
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
  const doc = currentDocument();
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

/**
 * 租户可用性门禁（B-018）：status=disabled 的租户拒绝登录与业务 API。
 * 未命中快照（default 存量租户）保持兼容可用。
 */
export function isTenantUsable(tenantId?: string): boolean {
  if (!tenantId) return true;
  const bundle = getTenantRuntime(tenantId);
  if (!bundle) return true;
  return bundle.tenant?.status !== 'disabled';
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
