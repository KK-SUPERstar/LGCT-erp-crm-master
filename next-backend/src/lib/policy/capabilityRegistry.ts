/**
 * 能力注册中心（Capability Registry）。
 *
 * 解决的问题：管理端要发布一个新业务能力，但 ERP 后端或前端还没有对应实现，
 * 一旦直接激活就会在租户侧出现「菜单点进去 404 / 页面拿不到数据」。
 *
 * 因此一个能力版本必须同时声明四类契约，并且通过服务端门禁才能发布/启用：
 *   backend      —— 依赖哪些已存在的 ERP API、需要哪些已应用的迁移
 *   frontend     —— 需要最低前端版本、需要前端已注册哪些组件
 *   permission   —— 走哪个模块权限、是否要求动作权限
 *   compatibility—— 最低兼容后端版本
 *
 * 门禁是真检查，不是字段填空：
 *   - API 路径按当前源码 `src/app/api` 实际路由清单核对（读不到清单即判失败，保守失败）
 *   - 权限模块/动作按 `@/lib/permissions` 的枚举核对
 *   - 前端版本与组件按前端上报的注册表核对
 *   - 迁移按业务库 `schema_migrations` 核对
 *
 * 管理数据存放于控制平面库（configPool），不写业务表，符合「控制平面不直接改业务数据」的边界。
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { configQuery, query } from '@/lib/db/pool';
import { MODULES, ACTIONS } from '@/lib/permissions';

export const BACKEND_VERSION = process.env.ERP_BACKEND_VERSION?.trim() || '5.0.0';

export type CapabilityKind = 'policy_pack' | 'page' | 'workflow' | 'integration';

export interface CapabilityContract {
  backend: {
    apiPaths: string[];
    requiresMigration?: string;
    notes?: string;
  };
  frontend: {
    minFrontendVersion: string;
    components: string[];
    pageSchemaKey?: string;
  };
  permission: {
    module: string;
    action?: string;
  };
  compatibility?: {
    minBackendVersion?: string;
    notes?: string;
  };
}

export interface GateCheck {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
}

const VERSION_RE = /^\d+\.\d+\.\d+$/;
const CODE_RE = /^[a-z][a-z0-9_.-]{2,127}$/;

/* ---------------- 版本比较 ---------------- */

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number(n) || 0);
  const pb = b.split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

/* ---------------- 路由清单（来自源码真实目录） ---------------- */

const API_ROOT = path.join(process.cwd(), 'src', 'app', 'api');

function walkRouteFiles(dir: string, out: string[]): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkRouteFiles(full, out);
    else if (entry.isFile() && /^route\.(ts|js)$/.test(entry.name)) out.push(full);
  }
}

/** 返回当前后端真实存在的 API 路由，如 `/api/server-admin/audit` */
export function knownApiPaths(): string[] {
  if (!fs.existsSync(API_ROOT)) return [];
  const files: string[] = [];
  walkRouteFiles(API_ROOT, files);
  return files
    .map((file) => {
      const rel = path.relative(API_ROOT, path.dirname(file)).split(path.sep).join('/');
      return `/api${rel ? `/${rel}` : ''}`;
    })
    .sort();
}

/**
 * 业务接口大多由 App Router 的 catch-all 路由 `/api/[...path]` 承接，
 * 因此「已注册」判定 = 路径精确存在，或落在某个 catch-all 路由的覆盖范围内。
 * 否则合法业务路径会被门禁误判为不存在。
 */
export function isApiPathKnown(target: string, known: string[]): boolean {
  const clean = target.trim().replace(/\/+$/, '');
  if (!clean.startsWith('/api')) return false;
  if (known.includes(clean)) return true;
  return known.some((route) => {
    const dynamic = route.match(/^(.+)\/\[(\.\.\.)?[^\]]+\]$/);
    if (!dynamic) return false;
    const prefix = dynamic[1];
    return clean === prefix || clean.startsWith(`${prefix}/`);
  });
}

/* ---------------- 契约校验 ---------------- */

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'string' && v.trim());
}

export function validateContractShape(contract: unknown): string[] {
  const errors: string[] = [];
  const c = contract as Partial<CapabilityContract> | null;
  if (!c || typeof c !== 'object') return ['契约不是对象'];

  if (!c.backend || !isStringArray(c.backend.apiPaths)) {
    errors.push('backend.apiPaths 必须是非空字符串数组');
  }
  // 迁移版本形如 004_capability_registry，不是纯数字版本号
  if (c.backend?.requiresMigration && !/^[0-9]{3}_[a-z0-9_]+$/.test(String(c.backend.requiresMigration))) {
    errors.push('backend.requiresMigration 格式应为 004_xxx');
  }
  if (!c.frontend || !VERSION_RE.test(String(c.frontend.minFrontendVersion || ''))) {
    errors.push('frontend.minFrontendVersion 必须是 x.y.z');
  }
  if (!c.frontend || !isStringArray(c.frontend.components)) {
    errors.push('frontend.components 必须是非空字符串数组');
  }
  if (!c.permission || typeof c.permission.module !== 'string' || !c.permission.module) {
    errors.push('permission.module 必填');
  }
  if (c.compatibility?.minBackendVersion && !VERSION_RE.test(c.compatibility.minBackendVersion)) {
    errors.push('compatibility.minBackendVersion 必须是 x.y.z');
  }
  return errors;
}

/* ---------------- 门禁评估 ---------------- */

interface FrontendRegistryRow {
  app_version: string;
  components: string[];
  reported_at: string;
}

async function latestFrontendRegistry(): Promise<FrontendRegistryRow | null> {
  const rows = await configQuery<FrontendRegistryRow>(
    `SELECT "app_version", "components", "reported_at"
     FROM "cp_frontend_registries"
     ORDER BY "reported_at" DESC
     LIMIT 1`
  );
  const row = rows[0];
  if (!row) return null;
  return {
    app_version: row.app_version,
    components: Array.isArray(row.components) ? row.components : [],
    reported_at: row.reported_at,
  };
}

export async function evaluateGate(contract: CapabilityContract): Promise<GateCheck[]> {
  const checks: GateCheck[] = [];

  const shapeErrors = validateContractShape(contract);
  checks.push({
    key: 'contract',
    label: '契约完整性',
    passed: shapeErrors.length === 0,
    detail: shapeErrors.length ? shapeErrors.join('；') : '四类契约声明齐全',
  });

  // 1. 后端 API 是否真实存在
  const apiPaths = contract.backend?.apiPaths || [];
  const known = knownApiPaths();
  if (!known.length) {
    checks.push({
      key: 'api',
      label: '业务 API 可用',
      passed: false,
      detail: '无法读取后端路由清单（src/app/api 不存在），按保守策略判失败',
    });
  } else {
    const missing = apiPaths.filter((p) => !isApiPathKnown(p, known));
    checks.push({
      key: 'api',
      label: '业务 API 可用',
      passed: missing.length === 0 && apiPaths.length > 0,
      detail: missing.length ? `未注册路由：${missing.join(', ')}` : `已核对 ${apiPaths.length} 个路由`,
    });
  }

  // 2. 权限契约是否落在现有权限模型内
  const module = contract.permission?.module || '';
  const action = contract.permission?.action || '';
  const moduleOk = (MODULES as readonly string[]).includes(module);
  const actionOk = !action || (ACTIONS as readonly string[]).includes(action);
  checks.push({
    key: 'permission',
    label: '权限策略已注册',
    passed: moduleOk && actionOk,
    detail: moduleOk && actionOk
      ? `模块 ${module}${action ? ` / 动作 ${action}` : ''}`
      : `未知模块 ${module || '—'}${actionOk ? '' : ` 或未知动作 ${action}`}`,
  });

  // 3. 数据库迁移是否已应用
  const needMigration = contract.backend?.requiresMigration;
  if (needMigration) {
    let applied = false;
    try {
      const rows = await query<{ version: string }>(`SELECT "version" FROM "schema_migrations"`);
      applied = rows.some((r) => r.version === needMigration);
    } catch {
      applied = false;
    }
    checks.push({
      key: 'migration',
      label: '数据库结构兼容',
      passed: applied,
      detail: applied ? `迁移 ${needMigration} 已应用` : `迁移 ${needMigration} 尚未应用`,
    });
  } else {
    checks.push({
      key: 'migration',
      label: '数据库结构兼容',
      passed: true,
      detail: '该能力未声明迁移依赖',
    });
  }

  // 4. 前端版本
  const registry = await latestFrontendRegistry();
  const minFrontend = contract.frontend?.minFrontendVersion || '';
  if (!registry) {
    checks.push({
      key: 'frontend-version',
      label: '前端版本满足要求',
      passed: false,
      detail: '尚无前端注册记录，请由前端构建上报版本与组件清单',
    });
  } else {
    const ok = VERSION_RE.test(minFrontend) && compareVersions(registry.app_version, minFrontend) >= 0;
    checks.push({
      key: 'frontend-version',
      label: '前端版本满足要求',
      passed: ok,
      detail: ok
        ? `前端 ${registry.app_version} ≥ ${minFrontend}`
        : `前端 ${registry.app_version} 低于要求的 ${minFrontend}`,
    });
  }

  // 5. 前端组件是否已注册
  const needComponents = contract.frontend?.components || [];
  if (!registry) {
    checks.push({
      key: 'frontend-components',
      label: '前端组件已注册',
      passed: false,
      detail: '尚无前端注册记录',
    });
  } else {
    const missing = needComponents.filter((c) => !registry.components.includes(c));
    checks.push({
      key: 'frontend-components',
      label: '前端组件已注册',
      passed: missing.length === 0 && needComponents.length > 0,
      detail: missing.length ? `缺少组件：${missing.join(', ')}` : `${needComponents.length} 个组件已注册`,
    });
  }

  // 6. 后端版本
  const minBackend = contract.compatibility?.minBackendVersion || '0.0.0';
  const backendOk = VERSION_RE.test(minBackend) && compareVersions(BACKEND_VERSION, minBackend) >= 0;
  checks.push({
    key: 'backend-version',
    label: '后端版本满足要求',
    passed: backendOk,
    detail: backendOk
      ? `后端 ${BACKEND_VERSION} ≥ ${minBackend}`
      : `后端 ${BACKEND_VERSION} 低于要求的 ${minBackend}`,
  });

  return checks;
}

/* ---------------- 注册 / 发布 / 启用 ---------------- */

export interface DeclareInput {
  code: string;
  name: string;
  kind?: CapabilityKind;
  description?: string;
  version: string;
  contract: CapabilityContract;
  actor?: string | null;
}

export async function declareCapabilityVersion(input: DeclareInput) {
  if (!CODE_RE.test(input.code)) {
    throw Object.assign(new Error('能力编码需为小写字母开头的 3–128 位 a-z0-9_.-'), { status: 400 });
  }
  if (!VERSION_RE.test(input.version)) {
    throw Object.assign(new Error('版本号必须是 x.y.z'), { status: 400 });
  }

  const gate = await evaluateGate(input.contract);
  const passed = gate.every((c) => c.passed);

  const existing = await configQuery<{ _id: string }>(
    `SELECT "_id" FROM "cp_capabilities" WHERE "code" = $1 LIMIT 1`,
    [input.code]
  );
  const capabilityId = existing[0]?._id || randomUUID();

  if (existing[0]) {
    await configQuery(
      `UPDATE "cp_capabilities"
       SET "name" = $2, "kind" = $3, "description" = $4, "updated_at" = now()
       WHERE "_id" = $1`,
      [capabilityId, input.name, input.kind || 'policy_pack', input.description || '']
    );
  } else {
    await configQuery(
      `INSERT INTO "cp_capabilities" ("_id","code","name","kind","description","status")
       VALUES ($1,$2,$3,$4,$5,'draft')`,
      [capabilityId, input.code, input.name, input.kind || 'policy_pack', input.description || '']
    );
  }

  const versionRows = await configQuery<{ _id: string; published_at: string | null }>(
    `SELECT "_id", "published_at" FROM "cp_capability_versions"
     WHERE "capability_id" = $1 AND "version" = $2 LIMIT 1`,
    [capabilityId, input.version]
  );

  let versionId = versionRows[0]?._id;
  if (versionId) {
    if (versionRows[0]?.published_at) {
      throw Object.assign(new Error('该版本已发布，不能原地修改；请声明新版本'), { status: 409 });
    }
    await configQuery(
      `UPDATE "cp_capability_versions"
       SET "contract" = $2::jsonb, "gate_passed" = $3, "gate_result" = $4::jsonb
       WHERE "_id" = $1`,
      [versionId, JSON.stringify(input.contract), passed, JSON.stringify(gate)]
    );
  } else {
    versionId = randomUUID();
    await configQuery(
      `INSERT INTO "cp_capability_versions"
       ("_id","capability_id","version","contract","gate_passed","gate_result","created_by")
       VALUES ($1,$2,$3,$4::jsonb,$5,$6::jsonb,$7)`,
      [
        versionId,
        capabilityId,
        input.version,
        JSON.stringify(input.contract),
        passed,
        JSON.stringify(gate),
        input.actor || null,
      ]
    );
  }

  return { capabilityId, versionId, gatePassed: passed, gate };
}

export async function publishCapabilityVersion(capabilityId: string, version: string, actor?: string | null) {
  const rows = await configQuery<{
    _id: string;
    gate_passed: boolean;
    gate_result: GateCheck[];
    published_at: string | null;
    contract: CapabilityContract;
  }>(
    `SELECT "_id","gate_passed","gate_result","published_at","contract"
     FROM "cp_capability_versions"
     WHERE "capability_id" = $1 AND "version" = $2 LIMIT 1`,
    [capabilityId, version]
  );
  const row = rows[0];
  if (!row) throw Object.assign(new Error('未找到该能力版本'), { status: 404 });
  if (row.published_at) return { versionId: row._id, alreadyPublished: true };

  // 发布时重算门禁：前端可能在此期间才上报注册信息
  const gate = await evaluateGate(row.contract);
  const passed = gate.every((c) => c.passed);
  await configQuery(
    `UPDATE "cp_capability_versions"
     SET "gate_passed" = $2, "gate_result" = $3::jsonb
     WHERE "_id" = $1`,
    [row._id, passed, JSON.stringify(gate)]
  );
  if (!passed) {
    const failed = gate.filter((c) => !c.passed).map((c) => `${c.label}（${c.detail}）`).join('；');
    throw Object.assign(new Error(`发布门禁未通过，未达标项：${failed}`), { status: 409, gate });
  }

  await configQuery(
    `UPDATE "cp_capability_versions" SET "published_at" = now() WHERE "_id" = $1`,
    [row._id]
  );
  await configQuery(
    `UPDATE "cp_capabilities" SET "status" = 'published', "updated_at" = now()
     WHERE "_id" = $1`,
    [capabilityId]
  );
  return { versionId: row._id, alreadyPublished: false, gate, actor };
}

export async function setActivation(input: {
  capabilityId: string;
  version: string;
  tenantId: string;
  enabled: boolean;
  actor?: string | null;
  note?: string;
}) {
  const tenantOk = /^[A-Za-z0-9_-]{1,64}$/.test(input.tenantId);
  if (!tenantOk) throw Object.assign(new Error('租户标识不合法'), { status: 400 });

  const rows = await configQuery<{ _id: string; gate_passed: boolean; published_at: string | null }>(
    `SELECT "_id","gate_passed","published_at" FROM "cp_capability_versions"
     WHERE "capability_id" = $1 AND "version" = $2 LIMIT 1`,
    [input.capabilityId, input.version]
  );
  const versionRow = rows[0];
  if (!versionRow) throw Object.assign(new Error('未找到该能力版本'), { status: 404 });
  if (!versionRow.published_at) {
    throw Object.assign(new Error('能力版本尚未发布，不能启用'), { status: 409 });
  }
  if (input.enabled && !versionRow.gate_passed) {
    throw Object.assign(new Error('能力版本未通过发布门禁，禁止激活'), { status: 409 });
  }

  const existing = await configQuery<{ _id: string }>(
    `SELECT "_id" FROM "cp_capability_activations"
     WHERE "capability_version_id" = $1 AND "tenant_id" = $2 LIMIT 1`,
    [versionRow._id, input.tenantId]
  );

  if (existing[0]) {
    await configQuery(
      `UPDATE "cp_capability_activations"
       SET "status" = $2, "activated_by" = $3, "activated_at" = now(), "note" = $4
       WHERE "_id" = $1`,
      [existing[0]._id, input.enabled ? 'active' : 'disabled', input.actor || null, input.note || null]
    );
  } else {
    await configQuery(
      `INSERT INTO "cp_capability_activations"
       ("_id","capability_version_id","tenant_id","status","activated_by","note")
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        randomUUID(),
        versionRow._id,
        input.tenantId,
        input.enabled ? 'active' : 'disabled',
        input.actor || null,
        input.note || null,
      ]
    );
  }
  return { versionId: versionRow._id, tenantId: input.tenantId, enabled: input.enabled };
}

export async function listCapabilities() {
  const capabilities = await configQuery<any>(
    `SELECT "_id","code","name","kind","description","status","created_at","updated_at"
     FROM "cp_capabilities" ORDER BY "updated_at" DESC LIMIT 200`
  );
  const versions = await configQuery<any>(
    `SELECT v."_id", v."capability_id", v."version", v."gate_passed", v."gate_result",
            v."published_at", v."created_at", v."contract"
     FROM "cp_capability_versions" v ORDER BY v."created_at" DESC LIMIT 500`
  );
  const activations = await configQuery<any>(
    `SELECT "_id","capability_version_id","tenant_id","status","activated_at"
     FROM "cp_capability_activations" ORDER BY "activated_at" DESC LIMIT 500`
  );
  const registry = await latestFrontendRegistry();
  const recent = await configQuery<any>(
    `SELECT "app_version","components","reporter","reported_at"
     FROM "cp_frontend_registries" ORDER BY "reported_at" DESC LIMIT 10`
  );
  return {
    backendVersion: BACKEND_VERSION,
    // 对前端/桌面暴露稳定的 camelCase 形状，避免调用方依赖库表列名
    frontend: registry
      ? { appVersion: registry.app_version, components: registry.components, reportedAt: registry.reported_at }
      : null,
    frontendRegistries: recent.map((r) => ({
      appVersion: r.app_version,
      components: Array.isArray(r.components) ? r.components : [],
      reporter: r.reporter,
      reportedAt: r.reported_at,
    })),
    items: capabilities.map((c) => {
      const own = versions.filter((v) => v.capability_id === c._id);
      return {
        id: c._id,
        code: c.code,
        name: c.name,
        kind: c.kind,
        description: c.description,
        status: c.status,
        createdAt: c.created_at,
        updatedAt: c.updated_at,
        versions: own.map((v) => ({
          id: v._id,
          version: v.version,
          gatePassed: v.gate_passed,
          gate: v.gate_result,
          contract: v.contract,
          published: !!v.published_at,
          publishedAt: v.published_at,
          createdAt: v.created_at,
          activations: activations
            .filter((a) => a.capability_version_id === v._id)
            .map((a) => ({
              id: a._id,
              tenantId: a.tenant_id,
              enabled: a.status === 'active',
              activatedAt: a.activated_at,
            })),
        })),
      };
    }),
  };
}
