# 租户级业务流程驱动（Tenant-Driven Workflow）

> 原则：**共享业务执行引擎，不共享业务流程。**
> 同一份 ERP 源码，每个租户按自己的流程定义运行；平台只保证不能绕过的核心业务约束。

本文对应代码：

| 关注点 | 代码 |
| --- | --- |
| 原子能力目录 + 流程版本 + 租户绑定 | `next-backend/src/lib/policy/workflowRegistry.ts` |
| 三张表 + 内置动作种子 | `next-backend/db/migrate.js` → `005_workflow_orchestration` |
| 控制平面接口 | `/api/server-admin/actions`、`/workflows`、`/workflows/publish`、`/workflows/bind` |
| 控制台面板 | `next-backend/src/app/admin/page.tsx` → `WorkflowPanel` |
| 结构不变量 | `tests/architecture_invariants/{capability_completeness,policy_enforcement,backward_compatibility,api_contract}` |
| 集成链路 | `tests/integration/test_control_plane_workflows.py` |

## 一、分层：设计器 / 执行器 / 呈现终端

```
控制平面（业务设计器 + 运营中心）
  ├── 原子能力目录 cp_actions        —— 可编排的业务动作清单
  ├── 流程版本 cp_workflow_versions   —— 每个版本一份完整步骤定义 + 门禁快照
  └── 租户绑定 cp_workflow_bindings   —— 租户 → 固定版本（不自动迁移）
        ↓ 标准化查询（resolveTenantWorkflow）
ERP 后端（业务执行器）
  └── 按绑定的步骤顺序调用已登记动作，核心约束由执行器再校验一次
ERP 前端（业务呈现终端）
  └── 按步骤与状态渲染，不自行决定业务顺序
```

控制平面**只做设计**：它定义流程、评估门禁、绑定版本。它不执行采购、不写库存、不落账。

## 二、固定流程 → 原子能力

采购不再是「采购模块里写死的一条链路」，而是若干可编排动作：

| 原子能力 | 标识 | 类型 |
| --- | --- | --- |
| 创建采购申请 | `purchase.create_request` | command |
| 审核采购申请 | `purchase.approve` | decision |
| 检查供应商额度 | `supplier.check_credit` | guard |
| 创建采购订单 | `purchase.create_order` | command |
| 执行质量检查 | `quality.inspect` | command |
| 确认收货 | `inventory.receive` | command |
| 库存入账 | `inventory.post` | guard |
| 生成应付账款 | `finance.create_payable` | command |
| 创建销售订单 | `sale.create_order` | command |
| 销售审批 | `sale.approve` | decision |
| 客户信用校验 | `sale.check_credit` | guard |
| 生成应收账款 | `finance.create_receivable` | command |

这 12 条由迁移 `005` 播种，平台侧保证存在；租户流程只能引用这里登记过的动作。

## 三、核心约束（guardrails）：编排的自由边界

编排自由不等于可以破坏账实一致。`WORKFLOW_GUARDRAILS` 是硬编码的底线，不对外开放配置：

| 模块 | 必需动作 | 顺序约束 |
| --- | --- | --- |
| purchase | `inventory.receive`、`inventory.post`、`finance.create_payable` | receive → post → create_payable |
| sale | `inventory.post`、`finance.create_receivable` | post → create_receivable |

只放三类底线：**库存必须入账、账必须先落、顺序不能颠倒**。
「要不要审批、几级审批、要不要信用校验、要不要质检」全部留给租户——那是业务偏好，不是安全约束。

## 四、六项编排门禁

声明任何流程版本都会立即评估，结果落 `gate_result`：

| 门禁 | 含义 | 失败示例 |
| --- | --- | --- |
| `definition-shape` | 步骤 key 唯一、action 形如 `module.verb`、兼容版本号合规 | 两个步骤都叫 `approve` |
| `module-known` | 模块在 `MODULES` 内 | `module=warehouse` |
| `actions-registered` | 每个 step 的动作都在 `cp_actions` 里 | `purchase.do_magic` |
| `guardrails-present` | 必需动作齐全 | 零售流程漏了 `finance.create_payable` |
| `guardrail-order` | 顺序约束满足 | 先落应付再入账 |
| `permissions-registered` | 动作声明的权限模块/动作已注册 | 动作挂了不存在的权限码 |

失败流程**可以保存为草稿**（对应「设计中的流程」），但：

- 不能发布（`409`，文案列出未达标项）；
- 已发布再改定义（`409`，必须声明新版本）；
- 未发布版本不能绑定租户（`409`）。

发布时**现场重算门禁**，不信任声明时的结论——草稿期间动作目录或权限模型可能已经变化。

## 五、租户流程升级：钉版本，不追新

```
purchase.manufacturing
├── v1.0.0（已发布）→ 租户 A 绑定
└── v2.0.0（已发布）→ 无租户绑定
```

- 绑定表唯一键是 `(template_code, tenant_id)`，**一个租户在同一模板下只有一条生效绑定**；
- 平台发布新版本**不会**改动任何既有绑定（代码层不变量：`publishWorkflowVersion` 不许出现 `cp_workflow_bindings`）；
- 迁移到新版本必须显式 `POST /workflows/bind`；
- 于是「平台引入新采购策略」= 发布新版本 + 按租户逐个灰度，而不是全局覆盖。

对应三种不同企业的实际形态（集成测试里逐条验证）：

| 租户 | 流程 | 差异 |
| --- | --- | --- |
| 制造企业 A | 申请 → 部门审批 → 财务审批 → 额度校验 → 下单 → 质检 → 收货 → 入账 → 应付（9 步） | 双级审批 + 质检 |
| 贸易企业 B | 销售订单 → 采购需求 → 经理审批 → 下单 → 收货 → 入账 → 应付 | 由销售驱动 |
| 零售企业 C | 预警 → 自动下单 → 自动收货 → 入账 → 应付（5 步） | 无人工审批，全自动 |

三者共用同一套动作与执行器，只有流程定义不同。

## 六、运行时如何取用

ERP 后端不读控制平面的库表做业务判断，只读**一条解析结果**：

```ts
const flow = await resolveTenantWorkflow('purchase.manufacturing', tenantId);
// flow.version ∈ {1.0.0, 2.0.0}，flow.definition.steps 是有序步骤
```

设计要点（与用户确认的接入原则一致）：

1. **未绑定 → 走原有合法业务行为**，但不得绕过租户隔离与权限校验；
2. **关键安全策略拿不到（控制平面离线）时拒绝该操作**，而不是降级放行；
3. 解析结果可缓存，但缓存失效后必须重新解析，避免流程漂移；
4. 执行器对 guardrails **再校验一次**：控制平面被绕过或数据被直接改库时，执行器仍是最后一道闸。

## 七、当前边界（明确未做）

以下能力属于后续切片，现在**没有**实现，不要在交付说明里暗示已具备：

- **流程运行时执行器**：`resolveTenantWorkflow` 已提供解析，但 ERP 业务代码尚未按步骤驱动执行（采购/销售链路仍走原有硬编码逻辑）。
- **条件分支与触发规则**：`definition.branch`、`statuses`、`triggers` 是预留字段，未参与门禁，也未被执行器消费。
- **在途实例的受控迁移**：新版本只对新单据生效这一语义依赖执行器落地，当前无实例级版本快照。
- **BPMN / DMN 引擎**：未引入 Flowable、Camunda 等；当前编排是自有的「有序步骤 + 核心约束」最小实现，够用且可控，等真实复杂度需要并行网关/补偿事务时再评估。
- **ECA 规则引擎、可视化流程设计器**：未做，接口目前是 JSON 契约。

## 八、为什么先做这一层

ERP 的差异化 80% 来自「同一件事在不同企业顺序不同」，而不是「功能不同」。
把顺序抽出来变成数据，才能做到「一套系统服务不同类型企业」；把顺序留在代码里，就永远是接一个客户改一次源码。
这一层落地后，后续的 SDUI 页面编排、策略包、审计追溯都只是往同一套 `模板 + 版本 + 绑定` 上加维度。
