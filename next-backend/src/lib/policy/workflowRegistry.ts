/**
 * 租户级业务流程编排：原子能力目录 + 流程版本 + 门禁 + 租户绑定。
 *
 * 设计立场（与用户确认的架构一致）：
 *   - 共享的是「业务执行引擎」，不是某一套固定流程；
 *   - 流程 = 已登记原子动作的有序组合，组合必须遵守核心业务约束；
 *   - 每个租户各自绑定流程版本，平台升级不覆盖租户的自定义流程；
 *   - 门禁失败的业务流不允许发布、不允许绑定，但数据可以保存为草稿。
 *
 * 本模块只写控制平面库（cp_*），不触碰业务表。
 */
import { randomUUID } from 'node:crypto';
import { configQuery } from '@/lib/db/pool';
import { MODULES, ACTIONS } from '@/lib/permissions';
import { compareVersions } from '@/lib/policy/capabilityRegistry';

const TENANT_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ACTION_CODE_RE = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
const TEMPLATE_RE = /^[a-z][a-z0-9_.-]{1,63}$/;
const VERSION_RE = /^\d+\.\d+\.\d+$/;

const ACTION_KINDS = new Set(['command', 'decision', 'guard']);

/**
 * 核心业务约束（不可通过流程编排绕过）。
 *
 * mandatory：无论租户怎么改流程，这些动作必须出现——库存必须入账、账必须先落。
 * order：顺序约束，保证「先收货再入账」「先入账再生成应付/应收」。
 *
 * 注意：这里只放安全与账实一致的底线，业务偏好（要不要审批、几级审批、
 * 要不要信用校验）一律留给租户。
 */
export const WORKFLOW_GUARDRAILS: Record<
  string,
  { mandatory: string[]; order: Array<[string, string]> }
> = {
  purchase: {
    mandatory: ['inventory.receive', 'inventory.post', 'finance.create_payable'],
    order: [
      ['inventory.receive', 'inventory.post'],
      ['inventory.post', 'finance.create_payable'],
    ],
  },
  sale: {
    mandatory: ['inventory.post', 'finance.create_receivable'],
    order: [['inventory.post', 'finance.create_receivable']],
  },
};

export type WorkflowStep = {
  key: string;
  action: string;
  label?: string;
  branch?: string | null;
};

export type WorkflowDefinition = {
  steps: WorkflowStep[];
  statuses?: string[];
  triggers?: unknown[];
  compatibility?: { minBackendVersion?: string; minFrontendVersion?: string };
};

export type GateCheck = { key: string; label: string; passed: boolean; detail: string };

type ActionRow = {
  _id: string;
  code: string;
  name: string;
  module: string;
  kind: string;
  permission_module: string | null;
  permission_action: string | null;
};

function httpError(message: string, status: number, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}

export function validateDefinitionShape(definition: any): string[] {
  const errors: string[] = [];
  if (!definition || typeof definition !== 'object') return ['definition 必须是对象'];
  const steps = definition.steps;
  if (!Array.isArray(steps) || steps.length === 0) {
    errors.push('steps 必须是非空数组');
    return errors;
  }
  const keys = new Set<string>();
  steps.forEach((step: any, index: number) => {
    if (!step || typeof step !== 'object') {
      errors.push(`第 ${index + 1} 个步骤不是对象`);
      return;
    }
    if (typeof step.key !== 'string' || !step.key.trim()) errors.push(`第 ${index + 1} 个步骤缺少 key`);
    else if (keys.has(step.key)) errors.push(`步骤 key 重复：${step.key}`);
    else keys.add(step.key);
    if (typeof step.action !== 'string' || !ACTION_CODE_RE.test(step.action)) {
      errors.push(`第 ${index + 1} 个步骤 action 不合法：${step.action}`);
    }
  });
  const compatibility = definition.compatibility;
  if (compatibility) {
    for (const field of ['minBackendVersion', 'minFrontendVersion'] as const) {
      const value = compatibility[field];
      if (value !== undefined && !VERSION_RE.test(String(value))) {
        errors.push(`compatibility.${field} 必须是 x.y.z`);
      }
    }
  }
  return errors;
}

export async function listActions() {
  return configQuery<ActionRow>(
    `SELECT "_id","code","name","module","kind","permission_module","permission_action","description"
     FROM "cp_actions" ORDER BY "module", "code"`
  );
}

export async function declareAction(input: {
  code: string;
  name: string;
  module: string;
  kind?: string;
  entryApi?: string;
  permissionModule?: string | null;
  permissionAction?: string | null;
  description?: string;
}) {
  const code = String(input.code || '').trim();
  const name = String(input.name || '').trim();
  const module = String(input.module || '').trim();
  const kind = String(input.kind || 'command').trim();

  if (!ACTION_CODE_RE.test(code)) throw httpError('动作标识格式应为 module.verb', 400);
  if (!name) throw httpError('动作名称不能为空', 400);
  if (!(MODULES as readonly string[]).includes(module)) throw httpError(`未知业务模块：${module}`, 400);
  if (!ACTION_KINDS.has(kind)) throw httpError(`未知动作类型：${kind}`, 400);

  const permissionModule = input.permissionModule ? String(input.permissionModule) : null;
  const permissionAction = input.permissionAction ? String(input.permissionAction) : null;
  if (permissionModule && !(MODULES as readonly string[]).includes(permissionModule)) {
    throw httpError(`动作声明的权限模块未注册：${permissionModule}`, 400);
  }
  if (permissionAction && !(ACTIONS as readonly string[]).includes(permissionAction)) {
    throw httpError(`动作声明的权限动作未注册：${permissionAction}`, 400);
  }

  const existing = await configQuery<{ _id: string }>(
    `SELECT "_id" FROM "cp_actions" WHERE "code" = $1 LIMIT 1`,
    [code]
  );
  if (existing[0]) throw httpError('动作已登记，如需变更请新增动作标识', 409);

  const id = randomUUID();
  await configQuery(
    `INSERT INTO "cp_actions"
       ("_id","code","name","module","kind","entry_api","permission_module","permission_action","description")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      id,
      code,
      name,
      module,
      kind,
      String(input.entryApi || ''),
      permissionModule,
      permissionAction,
      String(input.description || ''),
    ]
  );
  return { actionId: id, code };
}

export async function evaluateWorkflowGate(
  module: string,
  definition: WorkflowDefinition
): Promise<GateCheck[]> {
  const checks: GateCheck[] = [];

  const shapeErrors = validateDefinitionShape(definition);
  checks.push({
    key: 'definition-shape',
    label: '流程定义完整',
    passed: shapeErrors.length === 0,
    detail: shapeErrors.length ? shapeErrors.join('；') : `${definition.steps.length} 个步骤`,
  });

  checks.push({
    key: 'module-known',
    label: '业务模块已注册',
    passed: (MODULES as readonly string[]).includes(module),
    detail: module,
  });

  const actions = await listActions();
  const byCode = new Map(actions.map((a) => [a.code, a]));
  const used = Array.isArray(definition.steps) ? definition.steps.map((s) => s.action) : [];
  const unknown = used.filter((code) => !byCode.has(code));
  checks.push({
    key: 'actions-registered',
    label: '原子能力已登记',
    passed: unknown.length === 0,
    detail: unknown.length ? `未登记动作：${unknown.join('、')}` : `${new Set(used).size} 个动作`,
  });

  const guardrail = WORKFLOW_GUARDRAILS[module];
  const missing = guardrail ? guardrail.mandatory.filter((code) => !used.includes(code)) : [];
  checks.push({
    key: 'guardrails-present',
    label: '核心约束动作齐备',
    passed: !guardrail || missing.length === 0,
    detail: guardrail
      ? missing.length
        ? `缺少必需动作：${missing.join('、')}`
        : `必需动作齐备（${guardrail.mandatory.join('、')}）`
      : '该模块未定义核心约束',
  });

  const orderViolations: string[] = [];
  if (guardrail) {
    for (const [before, after] of guardrail.order) {
      const i = used.indexOf(before);
      const j = used.indexOf(after);
      if (i === -1 || j === -1) continue;
      if (i > j) orderViolations.push(`${before} 必须在 ${after} 之前`);
    }
  }
  checks.push({
    key: 'guardrail-order',
    label: '核心约束顺序正确',
    passed: orderViolations.length === 0,
    detail: orderViolations.length ? orderViolations.join('；') : '顺序符合约束',
  });

  const permissionProblems: string[] = [];
  for (const code of new Set(used)) {
    const action = byCode.get(code);
    if (!action) continue;
    if (action.permission_module && !(MODULES as readonly string[]).includes(action.permission_module)) {
      permissionProblems.push(`${code} 的权限模块 ${action.permission_module} 未注册`);
    }
    if (action.permission_action && !(ACTIONS as readonly string[]).includes(action.permission_action)) {
      permissionProblems.push(`${code} 的权限动作 ${action.permission_action} 未注册`);
    }
  }
  checks.push({
    key: 'permissions-registered',
    label: '动作权限已注册',
    passed: permissionProblems.length === 0,
    detail: permissionProblems.length ? permissionProblems.join('；') : '动作权限声明可用',
  });

  return checks;
}

export async function declareWorkflowVersion(input: {
  templateCode: string;
  module: string;
  version: string;
  definition: WorkflowDefinition;
  actor?: string | null;
}) {
  const templateCode = String(input.templateCode || '').trim();
  const module = String(input.module || '').trim();
  const version = String(input.version || '').trim();

  if (!TEMPLATE_RE.test(templateCode)) throw httpError('流程模板标识不合法', 400);
  if (!(MODULES as readonly string[]).includes(module)) throw httpError(`未知业务模块：${module}`, 400);
  if (!VERSION_RE.test(version)) throw httpError('流程版本必须是 x.y.z', 400);

  const existing = await configQuery<{ _id: string; published_at: string | null }>(
    `SELECT "_id","published_at" FROM "cp_workflow_versions"
     WHERE "template_code" = $1 AND "version" = $2 LIMIT 1`,
    [templateCode, version]
  );
  if (existing[0]?.published_at) {
    throw httpError('该流程版本已发布，不能原地修改；请声明新版本', 409);
  }

  const gate = await evaluateWorkflowGate(module, input.definition);
  const passed = gate.every((check) => check.passed);
  const gateJson = JSON.stringify(gate);
  const definitionJson = JSON.stringify(input.definition);

  if (existing[0]) {
    await configQuery(
      `UPDATE "cp_workflow_versions"
       SET "definition" = $2::jsonb, "gate_passed" = $3, "gate_result" = $4::jsonb
       WHERE "_id" = $1`,
      [existing[0]._id, definitionJson, passed, gateJson]
    );
    return { versionId: existing[0]._id, gatePassed: passed, gate };
  }

  const id = randomUUID();
  await configQuery(
    `INSERT INTO "cp_workflow_versions"
       ("_id","template_code","module","version","definition","gate_passed","gate_result","created_by")
     VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8)`,
    [id, templateCode, module, version, definitionJson, passed, gateJson, input.actor || null]
  );
  return { versionId: id, gatePassed: passed, gate };
}

export async function publishWorkflowVersion(
  templateCode: string,
  version: string,
  actor?: string | null
) {
  const rows = await configQuery<{
    _id: string;
    module: string;
    definition: WorkflowDefinition;
    published_at: string | null;
  }>(
    `SELECT "_id","module","definition","published_at" FROM "cp_workflow_versions"
     WHERE "template_code" = $1 AND "version" = $2 LIMIT 1`,
    [templateCode, version]
  );
  const row = rows[0];
  if (!row) throw httpError('未找到该流程版本', 404);
  if (row.published_at) return { versionId: row._id, alreadyPublished: true };

  // 发布现场重算：草稿期间登记的动作/权限可能已经变化
  const gate = await evaluateWorkflowGate(row.module, row.definition);
  const failed = gate.filter((check) => !check.passed);
  await configQuery(
    `UPDATE "cp_workflow_versions" SET "gate_passed" = $2, "gate_result" = $3::jsonb WHERE "_id" = $1`,
    [row._id, failed.length === 0, JSON.stringify(gate)]
  );
  if (failed.length) {
    throw httpError(
      `发布门禁未通过，未达标项：${failed.map((c) => `${c.label}（${c.detail}）`).join('；')}`,
      409,
      { gate }
    );
  }

  await configQuery(
    `UPDATE "cp_workflow_versions" SET "published_at" = now() WHERE "_id" = $1`,
    [row._id]
  );
  return { versionId: row._id, alreadyPublished: false, actor: actor || null, gate };
}

export async function bindWorkflow(input: {
  templateCode: string;
  version: string;
  tenantId: string;
  actor?: string | null;
  note?: string;
}) {
  const tenantId = String(input.tenantId || '').trim();
  if (!TENANT_RE.test(tenantId)) throw httpError('租户标识不合法', 400);

  const rows = await configQuery<{ _id: string; published_at: string | null; gate_passed: boolean }>(
    `SELECT "_id","published_at","gate_passed" FROM "cp_workflow_versions"
     WHERE "template_code" = $1 AND "version" = $2 LIMIT 1`,
    [String(input.templateCode || ''), String(input.version || '')]
  );
  const row = rows[0];
  if (!row) throw httpError('未找到该流程版本', 404);
  if (!row.published_at) throw httpError('流程版本尚未发布，不能绑定', 409);
  if (!row.gate_passed) throw httpError('流程版本未通过门禁，禁止绑定', 409);

  await configQuery(
    `INSERT INTO "cp_workflow_bindings"
       ("_id","template_code","workflow_version_id","tenant_id","status","bound_by","note")
     VALUES ($1,$2,$3,$4,'active',$5,$6)
     ON CONFLICT ("template_code","tenant_id") DO UPDATE
       SET "workflow_version_id" = EXCLUDED."workflow_version_id",
           "status" = 'active',
           "bound_by" = EXCLUDED."bound_by",
           "bound_at" = now(),
           "note" = EXCLUDED."note"`,
    [
      randomUUID(),
      String(input.templateCode || ''),
      row._id,
      tenantId,
      input.actor || null,
      input.note || null,
    ]
  );
  return { templateCode: input.templateCode, tenantId, versionId: row._id, version: input.version };
}

export async function listWorkflows() {
  const versions = await configQuery<any>(
    `SELECT "_id","template_code","module","version","definition","gate_passed","gate_result",
            "published_at","created_by","created_at"
     FROM "cp_workflow_versions" ORDER BY "template_code", "created_at" DESC LIMIT 200`
  );
  const bindings = await configQuery<any>(
    `SELECT "_id","template_code","workflow_version_id","tenant_id","status","bound_at","note"
     FROM "cp_workflow_bindings" ORDER BY "bound_at" DESC LIMIT 500`
  );
  const byTemplate = new Map<string, any[]>();
  for (const binding of bindings) {
    const list = byTemplate.get(binding.template_code) || [];
    list.push(binding);
    byTemplate.set(binding.template_code, list);
  }
  const templates = new Map<string, any>();
  for (const row of versions) {
    if (!templates.has(row.template_code)) {
      templates.set(row.template_code, {
        templateCode: row.template_code,
        module: row.module,
        versions: [],
        bindings: [],
      });
    }
    templates.get(row.template_code).versions.push({
      id: row._id,
      version: row.version,
      gatePassed: row.gate_passed,
      gate: row.gate_result,
      published: !!row.published_at,
      publishedAt: row.published_at,
      createdAt: row.created_at,
      createdBy: row.created_by,
      stepCount: Array.isArray(row.definition?.steps) ? row.definition.steps.length : 0,
    });
  }
  for (const [code, list] of byTemplate) {
    const template = templates.get(code);
    if (!template) continue;
    template.bindings = list.map((b) => ({
      tenantId: b.tenant_id,
      versionId: b.workflow_version_id,
      status: b.status,
      boundAt: b.bound_at,
      note: b.note,
    }));
  }
  return {
    guardrails: WORKFLOW_GUARDRAILS,
    templates: [...templates.values()],
  };
}

/** ERP 运行时查询入口：返回某租户在某模板上生效的流程定义 */
export async function resolveTenantWorkflow(templateCode: string, tenantId: string) {
  const rows = await configQuery<any>(
    `SELECT v."version", v."definition", b."bound_at"
     FROM "cp_workflow_bindings" b
     JOIN "cp_workflow_versions" v ON v."_id" = b."workflow_version_id"
     WHERE b."template_code" = $1 AND b."tenant_id" = $2 AND b."status" = 'active'
     LIMIT 1`,
    [templateCode, tenantId]
  );
  return rows[0] || null;
}

export { compareVersions };
