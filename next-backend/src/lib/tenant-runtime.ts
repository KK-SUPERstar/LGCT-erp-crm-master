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
  tenantRemote.clear(); // B-059：租户级拉取状态一并重置，测试可从干净状态开始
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
 * B-059：配置租户级令牌映射时，ACK 用该租户自己的服务凭证（Authorization Bearer lgsts_…）；
 * 未配置映射时保持全局数据平面令牌（x-data-plane-token）。
 * 上报失败仅记录日志，不阻断运行包加载（控制面不可用时降级本地缓存）。
 */
async function reportAckForDocument(
  baseUrl: string,
  doc: RuntimeBundleDocument,
  tenantTokens?: Record<string, string> | null,
): Promise<void> {
  const versions = doc.release_versions || {};
  const checksums = doc.release_checksums || {};
  const instanceId = dataPlaneInstanceId();
  const appVersion = erpAppVersion();
  const globalToken = String(process.env.DATA_PLANE_TOKEN || '').trim();
  for (const [tenantId, version] of Object.entries(versions)) {
    const checksum = checksums[tenantId];
    if (!checksum) continue;
    const prev = lastAcked[tenantId];
    if (prev && prev.version === version && prev.checksum === checksum) continue; // 未变化不重报
    const tenantToken = tenantTokens?.[tenantId] || '';
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (tenantToken) headers.authorization = `Bearer ${tenantToken}`;
    else if (globalToken) headers['x-data-plane-token'] = globalToken;
    try {
      const res = await fetch(`${baseUrl}/api/v1/runtime-bundles/ack`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ tenantId, instanceId, version, checksum, appVersion }),
        cache: 'no-store',
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`ACK HTTP ${res.status}`);
      lastAcked[tenantId] = { version, checksum };
      console.log(`[tenant-runtime] 运行包 ACK 已上报：租户 ${tenantId} v${version}（实例 ${instanceId}${tenantToken ? '，租户级凭证' : ''}）`);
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

/** B-059：租户级数据平面服务凭证映射（LGCT_DATA_PLANE_TOKENS，JSON tenantId→lgsts_… 令牌）。 */
export function tenantDataPlaneTokens(): Record<string, string> | null {
  const raw = String(process.env.LGCT_DATA_PLANE_TOKENS || '').trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('必须是 JSON 对象');
    }
    const out: Record<string, string> = {};
    for (const [tenantId, token] of Object.entries(parsed as Record<string, unknown>)) {
      const id = String(tenantId || '').trim();
      const tok = String(token || '').trim();
      if (!id || !tok) throw new Error('租户或令牌为空');
      if (!/^lgcts_/.test(tok)) throw new Error(`租户 ${id} 的令牌必须是 lgsts_ 前缀的租户级服务凭证`);
      out[id] = tok;
    }
    return Object.keys(out).length ? out : null;
  } catch (err: any) {
    console.error('[tenant-runtime] LGCT_DATA_PLANE_TOKENS 解析失败，回退全局令牌：', err?.message || err);
    return null;
  }
}

/** B-059：每租户独立的拉取状态（文档/ETag/TTL），与全局单文档模式互不影响。 */
interface TenantRemoteState {
  doc: RuntimeBundleDocument;
  etag: string | null;
  fetchedAt: number;
}
const tenantRemote = new Map<string, TenantRemoteState>();

async function fetchScopedForTenant(baseUrl: string, tenantId: string, token: string): Promise<RuntimeBundleDocument> {
  const headers: Record<string, string> = { accept: 'application/json', authorization: `Bearer ${token}` };
  const prev = tenantRemote.get(tenantId);
  if (prev?.etag) headers['if-none-match'] = prev.etag;
  const res = await fetch(`${baseUrl}/api/v1/runtime-bundles`, {
    headers,
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 304 && prev?.doc) {
    // B-061（L2）：304 命中同样刷新 TTL，避免每个周期都多打一次带 if-none-match 的往返
    tenantRemote.set(tenantId, { doc: prev.doc, etag: prev.etag, fetchedAt: Date.now() });
    return prev.doc;
  }
  if (!res.ok) throw new Error(`控制平面返回 HTTP ${res.status}`);
  const doc = validateRuntimeDocument(await res.json(), `控制平面(租户 ${tenantId})`);
  // B-059/B-061（L1）fail-closed：租户级凭证被承诺只包含本租户数据；bundles 与
  // release_versions/release_checksums 任一键越界都拒绝采用（控制面违约证据，不落缓存不 ACK）
  for (const key of Object.keys(doc.bundles)) {
    if (key !== tenantId) {
      throw new Error(`控制面为租户 ${tenantId} 返回了他人租户 ${key} 的运行包，拒绝采用`);
    }
  }
  for (const field of ['release_versions', 'release_checksums'] as const) {
    for (const key of Object.keys(doc[field] || {})) {
      if (key !== tenantId) {
        throw new Error(`控制面为租户 ${tenantId} 的 ${field} 夹带他人租户 ${key}，拒绝采用`);
      }
    }
  }
  tenantRemote.set(tenantId, { doc, etag: res.headers.get('etag') || null, fetchedAt: Date.now() });
  return doc;
}

function mergedPerTenantDocument(): RuntimeBundleDocument {
  const bundles: Record<string, TenantRuntimeBundle> = {};
  const versions: Record<string, number> = {};
  const checksums: Record<string, string> = {};
  for (const [, st] of tenantRemote) {
    Object.assign(bundles, st.doc.bundles);
    Object.assign(versions, st.doc.release_versions || {});
    Object.assign(checksums, st.doc.release_checksums || {});
  }
  return {
    schema: 'lgct.runtime-bundles/v1',
    generated_at: new Date().toISOString(),
    source: 'control-plane',
    tenant_count: Object.keys(bundles).length,
    release_versions: versions,
    release_checksums: checksums,
    bundles,
  };
}

/**
 * B-059 租户级模式：配置 LGCT_DATA_PLANE_TOKENS 后，每个租户用各自的服务凭证独立拉取
 * （A-023 契约：租户级凭证只返回本租户 bundle），ETag/304 与 TTL 按租户独立；
 * 某租户拉取失败保持其上一次有效文档（降级不破坏其他租户）；ACK 用该租户自己的令牌上报。
 * 未配置映射时保持 B-018/B-055 全局令牌行为完全不变。
 */
async function loadPerTenantRuntimeBundles(baseUrl: string, tokens: Record<string, string>): Promise<RuntimeBundleDocument | null> {
  const ttl = runtimeTtlMs();
  const jobs: Promise<void>[] = [];
  for (const [tenantId, token] of Object.entries(tokens)) {
    const st = tenantRemote.get(tenantId);
    if (st && Date.now() - st.fetchedAt < ttl) continue;
    jobs.push((async () => {
      try {
        const doc = await fetchScopedForTenant(baseUrl, tenantId, token);
        // B-055/B-059：采用新文档后异步上报投递确认（用该租户自己的令牌；失败不阻断）
        void reportAckForDocument(baseUrl, doc, tokens);
      } catch (err: any) {
        console.error(`[tenant-runtime] 租户 ${tenantId} 运行包拉取失败，保持降级状态：`, err?.message || err);
      }
    })());
  }
  // B-061（L3）：无新拉取时直接返回现有合并文档，避免每次调用的序列化+写盘放大
  if (!jobs.length) {
    if (remote?.doc) return remote.doc;
    const merged = mergedPerTenantDocument();
    if (Object.keys(merged.bundles).length) return merged;
    return readRuntimeDocument() || null;
  }
  await Promise.allSettled(jobs);
  const merged = mergedPerTenantDocument();
  if (Object.keys(merged.bundles).length) {
    persistRuntimeDocument(merged);
    remote = { doc: merged, etag: null, fetchedAt: Date.now(), source: 'control-plane' };
    return merged;
  }
  const fallback = readRuntimeDocument();
  if (fallback) {
    remote = { doc: fallback, etag: null, fetchedAt: remote?.fetchedAt ?? 0, source: 'file' };
    return fallback;
  }
  return remote?.doc || null;
}

/**
 * 加载 runtime bundle 文档（B-018 接口模式）：
 *   1) 配置了 LGCT_CONTROL_PLANE_URL：优先实时拉取（ETag 增量、TTL 节流）；
 *      拉取失败（控制平面不可用）降级到本地缓存文件，仍无则保持上一次有效快照；
 *      B-059：同时配置 LGCT_DATA_PLANE_TOKENS 时进入租户级模式（每租户各自令牌拉取与 ACK）；
 *   2) 未配置接口：走既有静态文件模式（存量行为不变）。
 * 幂等：TTL 内重复调用直接返回当前文档。
 */
export async function loadRuntimeBundles(): Promise<RuntimeBundleDocument | null> {
  const baseUrl = String(process.env.LGCT_CONTROL_PLANE_URL || '').trim().replace(/\/+$/, '');
  if (baseUrl) {
    const tokens = tenantDataPlaneTokens();
    if (tokens) return loadPerTenantRuntimeBundles(baseUrl, tokens);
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
