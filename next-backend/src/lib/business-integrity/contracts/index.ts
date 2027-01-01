/**
 * 管理控制平面接入契约（稳定 JSON 结构，供 NestJS 控制平面读取/编排）。
 * 生产管理后端只能读取注册表、配置租户策略/容差、触发对账、查看违规；
 * 不得关闭 core 不变量，也不得直接写 ERP 业务表。
 */
export interface IntegrityRegistryContract {
  version: string;
  generatedBy: 'erp-business-integrity-kernel';
  invariants: Array<{
    code: string;
    name: string;
    category: string;
    core: true;
    version: string;
    status: 'enforced' | 'partial' | 'gap' | 'declared';
    enforcementLayers: string[];
    scopeModules: string[];
    gapReason?: string;
  }>;
}

export interface IntegrityApiContract {
  basePath: '/api/server-admin/integrity';
  auth: 'server-admin session (ERP server admin) or X-Control-Plane-Token service token (integrity scope only)';
  endpoints: {
    'GET /api/server-admin/integrity': '读取注册表、覆盖率、违规审计、对账记录、迁移问题';
    'POST /api/server-admin/integrity {action:"reconcile", tenantId, checks?}': '触发租户账实一致性检查';
    'POST /api/server-admin/integrity {action:"set_policy", tenantId, invariantCode, enabled, config}': '设置租户策略/容差；core 不变量 enabled=false 返回 403';
    'GET /api/server-admin/integrity?view=registry|coverage|policies|violations|reconciliations|versions|migration_issues': '按视图读取（overview 为默认）';
  };
  managementPlaneBoundaries: {
    canDisableCoreInvariants: false;
    canWriteBusinessTables: false;
    canDefineWorkflowPolicies: true;
    canConfigureTolerances: true;
    canTriggerReconciliation: true;
    idempotencyHeader: 'Idempotency-Key';
    mustNotTreatSqliteOrJsonSnapshotAsAuthoritative: true;
  };
}

export const INTEGRITY_API_CONTRACT: IntegrityApiContract = {
  basePath: '/api/server-admin/integrity',
  auth: 'server-admin session (ERP server admin) or X-Control-Plane-Token service token (integrity scope only)',
  endpoints: {
    'GET /api/server-admin/integrity': '读取注册表、覆盖率、违规审计、对账记录、迁移问题',
    'POST /api/server-admin/integrity {action:"reconcile", tenantId, checks?}': '触发租户账实一致性检查',
    'POST /api/server-admin/integrity {action:"set_policy", tenantId, invariantCode, enabled, config}': '设置租户策略/容差；core 不变量 enabled=false 返回 403',
    'GET /api/server-admin/integrity?view=registry|coverage|policies|violations|reconciliations|versions|migration_issues': '按视图读取（overview 为默认）',
  },
  managementPlaneBoundaries: {
    canDisableCoreInvariants: false,
    canWriteBusinessTables: false,
    canDefineWorkflowPolicies: true,
    canConfigureTolerances: true,
    canTriggerReconciliation: true,
    idempotencyHeader: 'Idempotency-Key',
    mustNotTreatSqliteOrJsonSnapshotAsAuthoritative: true,
  },
};