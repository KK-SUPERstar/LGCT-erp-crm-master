# 能力注册中心与发布门禁（Capability Registry）

> 对应架构规范第 1 条：**每一个新增业务能力，必须同时具备后端执行契约、前端呈现契约、权限契约及版本兼容声明，才能正式向租户发布。**

本文描述 `feature/policy-adapter-foundation` 分支上落地的能力注册中心：它解决的是「管理控制平面独立升级、ERP 前后端独立升级时，后端能力与前端能力不同步」这一类结构性风险。

## 1. 定位

能力注册中心属于**管理控制平面（Control Plane）**，只存配置与门禁结果，不写业务表：

- 控制平面：声明能力 → 评估门禁 → 发布版本 → 授权到租户
- ERP 业务后端：执行能力，按发布结果与租户授权决定是否对外开放
- ERP 前端 / 桌面端：上报自身版本与已注册组件，参与门禁判定

## 2. 数据模型（迁移 `004_capability_registry`）

| 表 | 作用 | 关键约束 |
| --- | --- | --- |
| `cp_capabilities` | 能力主档（code / name / kind / status） | `code` 唯一 |
| `cp_capability_versions` | 版本与契约快照、门禁结果 | `(capability_id, version)` 唯一；已发布版本不允许原地改契约 |
| `cp_frontend_registries` | 前端构建产物上报（版本 + 组件清单） | 按 `reported_at` 取最新一条参与判定 |
| `cp_capability_activations` | 能力版本 × 租户 的启用状态 | `(capability_version_id, tenant_id)` 唯一 |

四张表走控制平面连接池（`configQuery`），与业务库连接池物理隔离，后续可整体迁到独立实例。

## 3. 能力契约（四类声明）

```jsonc
{
  "backend":       { "apiPaths": ["/api/approval/list"], "requiresMigration": "002_tenant_isolation" },
  "frontend":      { "minFrontendVersion": "1.0.0", "components": ["cap.approval.dynamic-table"], "pageSchemaKey": "approval.center" },
  "permission":    { "module": "finance", "action": "approve" },
  "compatibility": { "minBackendVersion": "5.0.0" }
}
```

- `backend.apiPaths`：业务 API 路径；由 App Router 的 `/api/[...path]` 承接的路径按前缀匹配，避免把合法业务接口误判为不存在
- `backend.requiresMigration`：该能力依赖的业务库迁移，格式 `NNN_name`
- `frontend.components`：能力渲染所需的已注册组件标识；前端须在构建时上报
- `permission`：必须命中 `src/lib/permissions` 中已注册的模块与动作
- `compatibility.minBackendVersion`：能力可运行的最低后端版本

## 4. 发布门禁（七项，全通过才可发布）

| key | 判据 | 失败即拒绝 |
| --- | --- | --- |
| `contract` | 四类契约声明齐全、格式合法 | 409 |
| `api` | 声明的业务 API 在当前后端真实存在 | 409 |
| `permission` | 模块 / 动作已在权限模型中注册 | 409 |
| `migration` | 依赖的业务库迁移已应用（查 `schema_migrations`） | 409 |
| `frontend-version` | 最新前端上报版本 ≥ `minFrontendVersion` | 409 |
| `frontend-components` | 前端上报组件清单覆盖 `components` | 409 |
| `backend-version` | 当前后端版本 ≥ `minBackendVersion` | 409 |

门禁 fail-closed：读不到路由清单、读不到前端上报、读不到迁移记录，均判失败而不是放行。

## 5. 生命周期

```
声明（草稿，立即评估门禁）
  → 修正契约 / 前端补齐上报
  → 发布（发布时重算门禁，未过则 409）
  → 按租户启用（要求已发布且门禁通过，租户标识 ^[A-Za-z0-9_-]{1,64}$）
```

- 门禁未过的能力版本可以存在，但**不可发布、不可启用**，即「后端部署了，但不向租户开放」
- 已发布版本的契约冻结；要改契约必须发新版本，避免影响在途审批实例与已启用租户
- 激活记录携带 `activated_by` / `activated_at` / `note`，不支持绕过门禁的直接写库

## 6. 接口

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/server-admin/capabilities` | 能力 + 版本 + 门禁结果 + 租户启停 + 前端版本（camelCase） |
| `POST /api/server-admin/capabilities` | 声明能力版本并立即评估门禁 |
| `POST /api/server-admin/capabilities/publish` | 发布版本（重算门禁） |
| `POST /api/server-admin/capabilities/activate` | 租户级启用 / 停用 |
| `GET|POST /api/server-admin/frontend-registry` | 读取 / 上报前端版本与组件清单 |

全部接口复用 `requireServerAdmin`（仅接受 `scope=server-admin` 的 Bearer JWT），并写入运维审计：`ops.capability.declare` / `ops.capability.publish` / `ops.capability.activate` / `ops.frontend.registry`，成功与失败分别记录。

## 7. 与 SDUI 的关系

能力注册中心是 SDUI 的**准入层**，不是渲染引擎本身：

- 后端新增普通页面 → 声明能力，引用已注册的动态组件（动态列表 / 动态表单 / 动态审批 / 动态详情），前端渲染引擎按 Schema 组装，不需要重新开发前端
- 后端新增特殊交互组件 → 该组件未注册时门禁不通过，能力不上线，现有业务继续运行
- 静态核心页面与动态扩展页面并存；不把原 ERP 前端整体重写为低代码系统

## 8. 已知边界（当前切片未覆盖）

- 桌面端（Flutter）尚未接入上报，其能力依赖暂时只能通过前端 Web 上报占位
- `knownApiPaths()` 依赖运行目录存在 `src/app/api`；纯 standalone 打包部署时该检查 fail-closed，需要在部署说明中显式声明
- 组件注册目前是「清单声明」，尚未校验组件是否真的被前端 bundle 引用
- 门禁结果只记录不缓存，发布与启用都会实时重算
