# Business Integrity Kernel（业务不变量注册中心）

> 分支：`feature/policy-adapter-foundation`
> 范围：ERP 业务执行平面（Next.js API + TypeScript + PostgreSQL 原生 SQL），不替代独立 NestJS 管理控制平面。
> 日期：2026-12-28

> **B-063 落地差异说明（2027-01-01，移植本文档时如实标注，原文保留不改）**：
> ① 迁移编号：本文 §3 的 006–012 是分支编号体系；main 已按 `db/migrate.js` 体系重排为 **024_business_integrity**（006+008+011+012 合并、007 由 main 003 覆盖不再需要）、**025_tenant_scoped_document_numbers**、**026_tenant_scoped_product_barcode**，并配 `scripts/rollback-0{24,25,26}-*.js`。
> ② 幂等：main **不建** `bi_idempotency_keys`，幂等统一复用 023 平台层 `idempotency_keys`（同键异参 409、24h 重放、陈旧占位接管），CON-01 语义等价（B-063 后已变更）。
> ③ 接线范围：本文 §4 的 23 个端点是分支全量口径；B-063 一期只实线 **sale 全路径与 inventory（create/bulkCreate）**，采购/收付款/发票/退货/审批的接线为后续板块（B-064），注册表对 partial 项如实标注 gapReason。
> ④ 覆盖率：本文 §5 的 `enforced=10/partial=2/gap=2` 是分支口径；B-063 一期实况为 **enforced=4 / partial=7 / gap=2**（INV-01/INV-02/SAL-01/TEN-01 enforced），管理 API 返回相同覆盖率，不隐藏缺口。
> ⑤ 验证：main 另有 node 端到端床位 `next-backend/scripts/e2e-business-integrity.mjs`（41 断言）；本文 §6 的 pytest 证据对应 L-2 移植的 `tests/test_business_integrity.py`。

## 1. 目标与边界

本模块在现有 ERP 后端内建立可复用的 **Business Integrity Kernel**，把「数据库基础约束 + 业务前置校验 + 事务提交前校验 + 跨模块事务 + 并发原子条件更新 + 幂等重放 + 状态机 + 账实对账 + 违规审计 + 管理平面接入契约」收敛为一套统一能力。

明确边界：

- 保留现有技术栈：Next.js API + TypeScript + PostgreSQL 原生 SQL，不引入 ORM，不推倒重写现有 ERP。
- 管理后端（NestJS + 独立 PostgreSQL）只能**读取注册表/触发对账/配置租户策略**，不能关闭 core 不变量，不能直接写 ERP 业务表。
- Python + SQLite/DuckDB 继续只做研究、蓝图与仿真，不作为生产控制平面权威数据源。
- 承袭「研发端大而全，租户使用端小而精」：行业/流程策略可由控制平面编排，但所有行业策略都必须通过同一套核心不变量。

## 2. 源码结构

```text
next-backend/src/lib/business-integrity/
├── index.ts                         # 统一导出
├── types.ts                         # BusinessIntegrityError / 事务作用域 / 契约类型
├── registry/index.ts                # 13 条不变量代码侧权威定义
├── transaction/index.ts             # runBusinessTransaction：幂等、提交前校验、回滚、审计
├── audit/index.ts                   # bi_execution_log / bi_audit_violations 写入
├── reconciliation.ts                # 周期账实一致性检查
├── policies.ts                      # 租户策略/容差（core 不可关闭）
├── management.ts                    # 管理查询：overview/registry/versions
├── contracts/index.ts               # NestJS 控制平面接入契约
├── domain-invariants/
│   ├── finance.ts                   # 复式总账过账、反冲、FIN-01/02/03
│   ├── document.ts                  # DOC-01 单据状态机
│   └── tenant.ts                    # TEN-01 租户 ID 安全校验
└── validators/
    ├── inventory.ts                 # INV-01/INV-02 提交前与对账共用校验
    ├── quantities.ts                # SAL-01 退货数量校验
    └── workflow.ts                  # WF-01 审批门禁
```

管理接入 API：`next-backend/src/app/api/server-admin/integrity/route.ts`。

## 3. 数据库迁移

迁移脚本：`next-backend/db/migrate.js`。

| 版本 | 内容 |
| --- | --- |
| `006_business_integrity` | 新增 `bi_invariants` / `bi_invariant_versions` / `bi_tenant_policies` / `bi_execution_log` / `bi_audit_violations` / `bi_idempotency_keys` / `bi_reconciliation_runs` / `bi_migration_issues` / `bi_outbox_events`；新增最小复式总账 `fin_accounting_periods` / `fin_vouchers` / `fin_voucher_lines` 与触发器（借贷平衡、已过账不可改删、关账期间禁止过账、core 策略不可关闭）；以 `NOT VALID` 添加业务表 CHECK 约束并扫描历史脏数据。 |
| `007_receivablesettlements_tenant` | 为 `receivablesettlements` 增加 `tenant_id`，从 `sales.tenant_id` 回填历史核销流水；无法回填的孤立核销记录写入 `bi_migration_issues`，不修改或删除历史数据。 |
| `008_business_integrity_metadata_sync` | 将本次已真实接线的模块范围同步到 `bi_invariants.scope_modules` 与 `enforcement_layers`。 |
| `009_tenant_scoped_document_numbers` | 销售/采购单号唯一索引改为 `(tenant_id, number)`，支持租户独立单号序列。 |
| `010_tenant_scoped_product_barcode` | 商品条码唯一索引改为 `(tenant_id, barcode)`，允许不同租户使用相同条码；同步 TEN-01 已接线主数据/报价模块范围。 |
| `011_pricing_supplierquote_tenant_scope` | 将定价调整与供应商报价纳入 TEN-01 注册范围；无表结构变更。 |
| `012_finance_settlement_approval_tenant_scope` | 将财务统计、核销与审批查询纳入 TEN-01 注册范围；无表结构变更。 |

### 历史脏数据处理原则

- 所有业务 CHECK 约束使用 `ADD CONSTRAINT ... NOT VALID`：迁移不会因历史脏数据失败，不会修改历史数据；新写入/更新立即受约束限制。
- 脏数据只检测并写入 `bi_migration_issues`，提供修复提示；修复后再人工执行 `VALIDATE CONSTRAINT`。
- 已验证：在仅迁移至 `005_workflow_orchestration` 的脏数据库上，预置负库存、账实不符、非正数量库存流水、超收销售单、缺租户核销与孤立核销后执行 006/007/008：
  - 历史库存值 `-3 / 7 / 2`、历史销售已收 `150 / 20` 均未被修改；
  - `bi_migration_issues` 记录 `products.negative_stock=1`、`products.stock_vs_ledger=3`、`inventories.nonpositive_quantity=1`、`sales.overpaid=1`、`receivablesettlements.missing_tenant=1`；
  - 合法历史核销单回填 `tenant_id='default'`，孤立核销单保持 `NULL` 并等待人工确认；
  - 新写入负库存/超收/负数量流水被 DB 约束拒绝，合法更新仍可执行。

## 4. 已接入业务接口清单

| 接口 | 方法 | 内核能力 |
| --- | --- | --- |
| `/api/inventory/create` | POST | 事务内核、INV-01 原子条件扣减、INV-02 提交前核对、TEN-01、幂等、违规审计 |
| `/api/inventory/bulkCreate` | POST | 逐行事务内核；逐行 INV-01/INV-02/TEN-01；批量整体幂等未覆盖（按行执行） |
| `/api/sale/create` | POST | 事务内核、库存原子扣减、SAL-01、DOC-01、TEN-01、幂等、销售收入/成本/应收凭证 |
| `/api/sale/delete/:id` | DELETE | 事务内核、DOC-01、库存回补、TEN-01、销售凭证反冲 |
| `/api/sale/priceAudit/:id` | POST | 事务内核、DOC-01、TEN-01 |
| `/api/sale/delivery/:id` | PATCH | 事务内核、DOC-01、TEN-01 |
| `/api/sale/receivable/:id`（含 `settle` / `receipt`） | PATCH | 事务内核、行锁、SAL-01、DOC-01、TEN-01、核销流水补 `tenant_id` |
| `/api/purchase/create` | POST | 事务内核、DOC-01、TEN-01、幂等 |
| `/api/purchase/delete/:id` | DELETE | 事务内核、DOC-01、TEN-01 |
| `/api/purchase/audit/:id` | POST | 事务内核、DOC-01、TEN-01 |
| `/api/purchase/receive/:id` | POST | 事务内核、WF-01 强制审核门禁、PUR-01、DOC-01、INV-02、TEN-01、采购/应付凭证 |
| `/api/payment/create` | POST | 事务内核、应收行锁、DOC-01、SAL-01、TEN-01、幂等、收款凭证、核销流水租户字段 |
| `/api/payment/delete/:id` | DELETE | 事务内核、DOC-01、TEN-01、收款凭证反冲 |
| `/api/paymentout/create` | POST | 事务内核、应付行锁、DOC-01、PUR-01、TEN-01、幂等、付款凭证 |
| `/api/paymentout/delete/:id` | DELETE | 事务内核、DOC-01、TEN-01、付款凭证反冲 |
| `/api/invoice/create` | POST | 事务内核、DOC-01、TEN-01、幂等、应收/收入凭证 |
| `/api/invoice/update/:id` | PATCH | 事务内核、DOC-01、TEN-01 |
| `/api/salesreturn/create` | POST | 事务内核、SAL-01 可退数量上限、库存回补、TEN-01、幂等、成本冲回凭证 |
| `/api/salesreturn/finance/:id` | PATCH | 事务内核、财务确认/驳回、应收与核销重算、收入/应收凭证或成本凭证反冲、DOC-01 |
| `/api/salesreturn/delete/:id` | DELETE | 事务内核、库存/应收回滚、成本/收入凭证反冲、DOC-01 |
| `/api/purchasereturn/create` | POST | 事务内核、PUR-01 可退数量上限、库存扣减、TEN-01、幂等、采购退货凭证 |
| `/api/approval/decide` | POST | 事务内核、行锁、DOC-01、TEN-01、幂等；`saleReturn` 与 `/salesreturn/finance` 共用同一事务逻辑 |
| `/api/server-admin/integrity` | GET / POST | 注册表、覆盖率、版本、违规审计、对账记录、迁移问题、租户策略；`reconcile` / `set_policy` |

同时补齐的相关读取接口租户过滤：`purchase` 的 `payables/replenish/ledger/analytics/detail`、`purchasereturn` 的 `list/eligible`、通用 CRUD 的 `handleSearch/handleSummary`；`receivablesettlements` 写入统一带 `tenant_id`。

## 5. 不变量覆盖矩阵

| 编号 | 约束 | 状态 | 真实执行层 | 真实接线/证据 |
| --- | --- | --- | --- | --- |
| INV-01 | 不允许超出策略规定的可用库存 | enforced | DB CHECK、前置校验、原子条件 UPDATE、提交前校验 | 库存/销售/采购/退货；`test_concurrent_sales_do_not_oversell`、`test_db_constraints_and_ledger_triggers` |
| INV-02 | 库存余额与库存流水一致 | enforced | 事务提交前校验、周期对账 | 所有库存影响事务；`test_commit_check_rolls_back_stock_ledger_mismatch`、`test_reconciliation_detects_dirty_stock_and_saves_run` |
| FIN-01 | 每张会计凭证借贷平衡 | enforced | 服务校验、DB 触发器、对账 | 销售/采购/收付款/发票/销售退货/采购退货；`test_db_constraints_and_ledger_triggers`、`test_sales_return_bounds_and_vouchers`、`test_purchase_return_bounds_and_voucher` |
| FIN-02 | 已过账凭证不得直接修改 | enforced | DB 触发器、反向凭证冲销 | `test_db_constraints_and_ledger_triggers`、`test_sales_return_bounds_and_vouchers` |
| FIN-03 | 已关闭会计期间禁止擅自记账 | enforced | 服务检查、DB 触发器 | `test_closed_period_rolls_back_sale_and_records_violation` |
| PUR-01 | 采购收货/退货数量不得突破允许范围 | enforced | 前置校验、状态机、行锁 | `purchase/receive`、`purchasereturn/create`；`test_purchase_workflow_guard_and_execution_evidence`、`test_purchase_return_bounds_and_voucher` |
| SAL-01 | 出库/退货数量不得突破允许订单数量 | enforced | 前置校验、原子条件更新、行锁 | `sale/create`、`salesreturn/create`、`sale/receivable settle`；`test_sales_return_bounds_and_vouchers`、`test_concurrent_sales_do_not_oversell` |
| DOC-01 | 单据状态流转必须合法 | enforced | 状态机、行锁、审计 | 销售/采购/发票/收付款/退货/审批；`test_document_invalid_transition_rejected` |
| MFG-01 | 生产投入产出符合损耗与计量规则 | **gap** | 预留契约 | 当前分支无生产工单/BOM 模块，不伪造执行 |
| QMS-01 | 不合格物料不得违规进入可用库存 | **gap** | 预留契约 | 当前分支无质检/批次检验模块，不伪造执行 |
| TEN-01 | 禁止跨租户访问业务数据 | enforced | 认证租户解析、SQL 租户谓词、行锁、审计 | 全部已接入写接口与核心读接口；`test_cross_tenant_access_denied` |
| CON-01 | 重复请求不得导致重复扣款或出库 | **partial** | 幂等表、事务内响应缓存、唯一键 | 携带 `Idempotency-Key` 时生效；`test_idempotency_replay_sale_and_payment` 已验证仅扣/收一次；存量无键客户端未强制阻断 |
| WF-01 | 不得绕过强制审批节点 | **partial** | 流程门禁、状态机、行锁 | 采购收货已强制审核；`test_purchase_workflow_guard_and_execution_evidence`；销售流程模板的 mandatory 动作尚未全部运行期强制 |

> 状态口径：`enforced=10`，`partial=2`，`gap=2`，总计 13。管理 API 返回相同覆盖率，不隐藏缺口。

## 6. 真实验收证据

环境：临时 PostgreSQL 16.9（独立数据目录、独立端口）、真实 Next.js 生产构建（`next build` + `node server.js`）、真实 HTTP 请求 + 真实 SQL 断言，无 mock。

1. **typecheck**
   ```powershell
   cd I:\lgct-admin-plane\next-backend
   npx tsc --noEmit --pretty false
   # exit 0
   ```
2. **生产构建**
   ```powershell
   npx next build --turbo
   # exit 0，生成 /api/server-admin/integrity 等动态路由
   ```
   > 构建期仍存在仓库既有的 Edge Runtime 加载 `src/lib/db/crypto.ts` 的 `crypto` 警告，不影响 Node 生产服务启动与全部接口测试；建议后续单独将 Node-only 初始化移出 Edge instrumentation。
3. **完整测试套件（对重新启动的生产构建后端执行）**
   ```powershell
   $env:ERP_BASE_URL='http://127.0.0.1:8890'
   # 通过环境变量提供 ERP_EMAIL / ERP_PASSWORD / ERP_DATABASE
   python -m pytest tests -q --tb=short --disable-warnings
   # 154 passed, 18 skipped in 6.00s
   ```
   跳过项均为环境门禁用例：浏览器 E2E（需 `ERP_E2E=1`）、独立管理控制平面集成（需 `ERP_OPS_USER/PASSWORD`）、尚无已发布能力时的 3 个架构覆盖用例。说明：登录限流测试依赖内存计数器，需重启生产后端后执行完整套件；本轮同时修正既有属性测试 `test_money_property.py` 的半分舍入断言为 `ROUND_HALF_UP`，与后端整数分四舍五入口径一致（此前 `Decimal` 默认银行家舍入在随机样例 `quantity=1.625, unit_price=1.0` 上误报尾差，非内核回归）。
4. **新增业务不变量验收 `tests/test_business_integrity.py`：12 passed**
   - 注册表 13 条 + 管理 API 全部视图（含 `view=coverage`）+ core 策略关闭返回 403 + 对账落库；
   - DB CHECK 新写入生效 + FIN-01 不平衡过账拒绝 + FIN-02 已过账凭证/分录不可改删；
   - 关账期间销售过账失败后库存/单据/流水全部回滚并写 FIN-03 违规审计；
   - 销售与收款 `Idempotency-Key` 重放返回原响应，库存/收款/核销不重复，核销流水带 `tenant_id`；
   - 库存 100 并发两单各出 80：仅 1 单成功，库存稳定为 20；
   - 人为制造库存余额与流水不一致：更新被提交前校验拒绝，库存/流水回滚并写 INV-02 审计；
   - 销售退货/采购退货超数量拒绝并写 SAL-01/PUR-01 审计，凭证借贷平衡，删除退货生成反向凭证；
   - 采购未审核收货返回 400 并写 WF-01 审计，执行日志留存 WF-01/PUR-01/DOC-01/FIN-01 证据；
   - 发票 `paid → cancelled` 非法流转被 DOC-01 拒绝并审计；
   - 第二租户访问/修改默认租户销售、库存、客户均失败且默认租户数据不变；
   - 对账发现人为脏库存，返回 `failed` 并在 `bi_reconciliation_runs` 留存记录。
5. **历史脏库迁移验证**：见第 3 节，006/007/008 在含脏数据的临时库成功应用且不破坏历史业务数据。
6. **原数据库上线迁移（2026-12-28）**：经用户明确授权，在本机 PostgreSQL `I:\pgsql\data` 的现有 `idurar_erp` 库（原迁移版本 000–005）上直接执行 `node db/migrate.js`：
   - 迁移前已用 `pg_dump -Fc` 生成备份 `idurar_erp_pre_bi_20261228.dump`；
   - 006/007/008 全部应用成功，`schema_migrations` 现含 000–008 共 9 个版本；
   - `bi_invariants` 注册 13 条；`bi_migration_issues` 扫描并记录 4 类历史问题（`products.stock_vs_ledger=1`、`sales.overpaid=1`、`purchases.overpaid=5`、`inventories.orphan_source=1`），历史业务数据行数保持不变（products=335、sales=115），未自动修改历史数据；
   - 迁移后核验：`receivablesettlements.tenant_id IS NULL` 记录为 0；原 8899 服务 `/api/health` 返回 200，新管理路由 `/api/server-admin/integrity` 已加载并返回 401（需管理员认证）；
   - 临时本地维护连接配置已在迁移后立即恢复原认证配置。

## 7. 未完成项与后续建议

1. **MFG-01 / QMS-01 仍为 gap**：需要先有生产工单/BOM/工序与质检/批次模块，才能真实接入；当前只在注册表保留契约，不伪造覆盖率。
2. **CON-01 仍为 partial**：为兼容存量客户端，`Idempotency-Key` 目前按请求头启用。建议前端/管理平面在所有资金与库存写请求统一发送幂等键，后续版本可对 `sale/create`、`inventory/create`、`payment/create`、`paymentout/create` 等升级为强制必填。
3. **WF-01 仍为 partial**：采购收货已强制审批门禁；销售流程模板中的 mandatory 节点尚未全部在运行期强制阻断，需要把流程模板的 mandatory 动作映射到具体 API guard。
4. **未接内核的边界**：`quote.ts`（报价单）与通用 CRUD `handleCreate/handleUpdate`（主数据/配置类）尚未接入事务内核；主数据约束暂由数据库与权限层保障。`inventory/bulkCreate` 逐行原子，但批量整体幂等未覆盖。
5. **对账扩展**：当前对账覆盖库存、凭证平衡、关账期间、单据状态集合、租户缺失、超收/超付；后续可增加总账科目余额与业务台账（应收/应付/存货）对账、Outbox 未投递事件检查。
6. **分布式演进**：已创建 `bi_outbox_events` 表作为预留；当前同库事务保持一致，未来按模块拆库时使用 Outbox + Saga + 幂等消费 + 补偿凭证，财务强一致事务不拆散。

## 8. 独立管理后端（NestJS 控制平面）接入规范

### 8.1 认证与边界

- 入口：`/api/server-admin/integrity`，支持两种认证方式：
  - ERP 服务端管理员会话（`/api/server-admin/login` 后使用 Bearer，仅限人工运维调试）；
  - 受限服务令牌（`X-Control-Plane-Token: <INTEGRITY_CONTROL_PLANE_TOKEN>`，供独立 NestJS 管理控制平面调用）。服务令牌只能访问本接口，访问 `/api/server-admin/config` 等其他管理接口仍返回 401；与管理员 token 采用常时比较，生产环境 token 至少 32 位，开发/测试至少 16 位。未配置该环境变量时服务令牌认证默认关闭。
- 允许：读取不变量注册表/版本/覆盖率/违规/对账/迁移问题；触发租户对账；配置租户策略/容差。
- 禁止：关闭 core 不变量（控制平面本地拒绝 + ERP HTTP 403 + DB 触发器三重拒绝）；直接写 ERP 业务表；把 SQLite/JSON 快照作为生产权威数据源。
- 版本化 JSON Runtime Bundle 仍可作为控制平面发布产物，但生产校验/对账/策略执行必须以 PostgreSQL 中的真实表与 API 为准。

### 8.2 HTTP 契约

```text
GET  /api/server-admin/integrity                      → overview（含 registry、coverage、violations、reconciliations、migrationIssues、idempotencyStats、voucherStats）
GET  /api/server-admin/integrity?view=registry        → 13 条不变量及 DB 镜像状态/版本
GET  /api/server-admin/integrity?view=coverage        → 覆盖率（enforced/partial/gap）
GET  /api/server-admin/integrity?view=versions[&code=]→ 不变量版本
GET  /api/server-admin/integrity?view=policies[&tenantId=] → 租户策略
GET  /api/server-admin/integrity?view=violations      → 最近 200 条违规审计
GET  /api/server-admin/integrity?view=reconciliations → 最近 50 次对账
GET  /api/server-admin/integrity?view=migration_issues→ 历史脏数据修复线索

POST /api/server-admin/integrity
  { "action": "reconcile", "tenantId": "default", "checks": ["all"] }
  → { runId, tenantId, status: "passed"|"failed", findings: [...] }

POST /api/server-admin/integrity
  { "action": "set_policy", "tenantId": "default", "invariantCode": "CON-01", "enabled": true, "config": {...} }
  → 保存后的 bi_tenant_policies 行；core=true 且 enabled=false 时返回 403
```

### 8.3 推荐接入流程

1. 管理后端启动时拉取 `?view=registry` 与 `?view=versions`，将其作为控制平面展示与策略发布前检查基线；不得允许用户修改 `core=true` 不分开关。
2. 策略发布前：校验待发布租户策略不包含「关闭 core 不变量」配置；如需容差/审批层级，只写 `bi_tenant_policies.config`。
3. 定时任务按租户调用 `reconcile`，读取 `findings` 作为运营告警/修复工单；修复靠真实业务补偿单据与凭证，不直接改账表。
4. 读取 `migration_issues` 驱动历史脏数据治理；治理完成后才执行对应约束的 `VALIDATE CONSTRAINT`。
5. 前端/管理平面调用 ERP 写接口时统一发送 `Idempotency-Key`（8–128 位 `[A-Za-z0-9_.:-]`），并把响应头 `Idempotent-Replayed: true` 作为重放标识。
6. 管理后端不得实现「第二套业务不变量」；所有行业流程与策略最终必须落到 ERP 内核的数据库约束、事务内核与状态机中。

### 8.4 错误与审计约定

- 不变量错误统一返回 `{ success: false, message }`，HTTP 状态按错误语义（400 校验/409 冲突/403 策略禁止/404 租户不可见）。
- 事务回滚后，若错误映射到不变量编号，写入 `bi_audit_violations`（含 tenant、invariant_code、entity、action、actor、request_id、message、detail），供管理平面查询与追踪。
- 成功执行记录写入 `bi_execution_log`（TEN-01 与受影响对象的 INV-02/FIN-01 等）；`request_id` 来自 `X-Request-Id`（缺省由服务生成），便于全链路定位。
### 8.5 独立 NestJS 控制平面接入（已落地）

独立管理后端 `I:\lgct-control-plane` 已新增 `src/integrity/` 模块，只通过 ERP 受限服务令牌调用本接口，不连接 ERP 业务库，也不把控制平面 PostgreSQL 或实验室快照当作业务不变量权威数据源：

- 环境变量：`ERP_BASE_URL` 与 `ERP_CONTROL_PLANE_TOKEN` 必须同时配置或同时为空；`ERP_CONTROL_PLANE_TOKEN` 在测试/开发至少 16 位、生产至少 32 位；`ERP_TIMEOUT_MS` 默认 10000；任一缺失时完整性代理接口返回 503。
- 代理接口（`X-Admin-Token` 认证）：`GET /api/v1/integrity`、`/registry`、`/coverage`、`/violations`、`/reconciliations`、`/migration-issues`、`/versions?code=`、`/policies?tenantId=`；`POST /api/v1/integrity/reconcile`；`POST /api/v1/integrity/policies`。
- 安全边界：控制平面在调用 ERP 前即拒绝 `enabled=false` 的策略请求（403 `控制平面不允许关闭核心业务不变量`）；ERP 侧对 core 不变量仍有 HTTP 403 与数据库触发器双重保护；服务令牌不能访问 ERP 其他管理接口。
- 控制平面审计：成功的对账与策略更新分别写入 `audit_logs` 的 `integrity.reconcile`、`integrity.policy.update`，记录 actor、request_id、tenant_id、resource_id 与 after_state。
- 传输层拆分：`integrity-client.core.ts` 为不依赖 Nest 运行时的纯 TypeScript HTTP 传输层（便于 Jest 单测）；`integrity-client.service.ts` 负责把 ERP 的错误状态映射为控制平面 HTTP 异常（400/403/404/409/503/502）。

### 8.6 双服务真实验收证据（2026-12-28）

- ERP 回归：`155 passed, 18 skipped`（新增 `test_integrity_control_plane_service_token_scope` 验证缺令牌/错令牌 401、正确令牌读取 coverage 200 且 total=13、同令牌访问 `/server-admin/config` 401）。
- 控制平面：`npm run build` 通过；`npm test` 19 passed（含真实本地 HTTP 契约测试覆盖请求头、信封解析、对账/策略字段转发、403/502/503 映射，以及边界测试禁止生产模块引用本地快照/脚本）。
- 控制平面独立 PG E2E：`scripts/test-with-pg.ps1 -Port 55432 -SmokeDist` 6 组 E2E 全通过，编译产物迁移/种子/服务冒烟通过。
- 双服务真实联调：`scripts/verify-integrity-integration.ps1` 在隔离 PostgreSQL 上启动编译后的控制平面，对接带服务令牌的真实 ERP 临时实例，9 项检查全部通过（管理认证、注册表 13 条、覆盖率 9/2/2、迁移问题读取、真实对账落库、租户策略写入回读、控制平面拒绝关闭 core 不变量、审计记录、ERP 服务令牌作用域限制）。
- 实施边界：本轮仅完成受控接入与验证，未改原库历史脏数据、未提交 Git、未执行租户发布；原 8899 服务进程未重启，生产启用需配置 `INTEGRITY_CONTROL_PLANE_TOKEN` 并重启加载新代码。

### 8.7 CON-01 租户策略运行期强制与单据号租户隔离（2026-12-28）

- **CON-01 租户策略强制**：`bi_tenant_policies` 中 `CON-01.config.requiredIn` 支持实体列表（如 `["sale","payment"]`，保存前校验结构，非法值返回 400）；`runBusinessTransaction` 在事务入口按租户策略检查实体写请求是否携带合法 `Idempotency-Key`/`X-Idempotency-Key`，缺失时以 HTTP 400、`invariantCode=CON-01` 拒绝并写入 `bi_audit_violations`，不扣库存、不落业务行；同键重放继续返回原结果且只执行一次。`inventory/bulkCreate` 批量入口执行同一策略断言，逐行子事务跳过重复策略检查。默认租户未配置 `requiredIn` 时保持存量客户端兼容；CON-01 注册状态仍诚实标记为 `partial`（全局默认强制、前端/桌面端自动注入幂等键尚未实施）。
- **真实多租户缺陷修复（迁移 009）**：新增 `009_tenant_scoped_document_numbers`，将 `uq_sales_number` / `uq_purchases_number` 从全局 `(number)` 改为租户内 `(tenant_id, number)` 部分唯一索引（`removed = false`），并补齐 `(tenant_id, number)` 查询索引；`purchase.create` 同步改为按租户计数器取号。该修复解决非默认租户销售单从 1 开始取号时与默认租户历史单号全局碰撞的真实缺陷，不改变已有租户单号与历史数据。**009 仅在隔离测试库（55433）执行并验证，原生产库（5432）尚未执行，需当次授权后再迁移。**
- **验收证据**：`npx tsc --noEmit` 通过；临时生产构建（`next build --turbo`）通过；隔离 PostgreSQL 全量回归 `156 passed, 18 skipped`。新增 `test_con01_tenant_policy_enforces_idempotency` 覆盖：租户策略保存、无键销售 400 且库存/销售行不变、CON-01 违规审计落库、同键销售重放只扣一次、无键收款 400、同键收款重放只收一次；`test_registry_and_management_api` 增加非法 `requiredIn` 返回 400 校验；`test_db_consistency.py::test_order_numbers_unique` 校验租户内单号唯一及索引带 `tenant_id` 作用域。
- **实施边界**：未提交 Git、未重启原 8899 服务、未对原生产库执行 009 迁移；`product.ts`/`client.ts`/`supplier.ts`/`quote.ts` 等自定义处理器未检出 tenant 过滤的缺口仍待后续切片处理。

### 8.8 主数据与报价单租户隔离动态收口（2026-12-28）

- **商品**：创建、更新、审核、提交审价、库存告警与批量导入全部从认证上下文解析租户；条码查重、供应商引用、更新/行锁与结果读取均带 `tenant_id`。不同租户可拥有相同条码，同一租户内仍禁止重复；越权更新/审核按 404 处理，伪造 `X-Tenant-Id` 不得覆盖 JWT 租户。
- **客户/供应商**：删除守卫先限定当前租户，再按本租户关联单据检查并软删；跨租户删除返回 404，不改变目标行。
- **报价单**：创建时校验客户和明细商品属于当前租户；报价/发票取号按租户独立；审核与转发票的查询、已有转换检查和发票写入均带 `tenant_id`。重复转换仍返回原发票。
- **迁移 010**：`010_tenant_scoped_product_barcode` 将 `uq_products_barcode` 改为 `(tenant_id, barcode)` 部分唯一索引，并把 `product/client/supplier/quote` 纳入 TEN-01 注册范围。**009/010 均仅在隔离测试库 55433 执行并验证，原生产库 5432 尚未执行。**
- **静态门禁**：`tests/architecture_invariants/tenant_isolation/baseline.txt` 移除本批已修复的 28 条登记（155→127），这四个业务文件后续任何新增无租户条件 SQL 都会直接使门禁失败；静态隔离测试 6 passed。
- **动态验收**：新增 `tests/test_tenant_isolation_runtime.py` 两个真实随机租户用例，覆盖同条码跨租户共存、供应商/客户/商品引用隔离、越权更新/审核/删除拒绝、库存告警隔离、批量导入作用域、报价审核/转换及重复转换。全量回归 **158 passed, 18 skipped**；`tsc` 与 `next build --turbo` 通过。
- **边界**：本轮只完成 tenant 隔离，不代表 `quote.ts` 已接入 Business Integrity 事务内核或财务凭证链路；未提交 Git、未重启原 8899、未迁移原生产库。

### 8.9 定价调整与供应商报价租户隔离（2026-12-28）

- **定价接口**：`pricing/save` 批量保存改为事务内逐行按 `_id + tenant_id` 更新，任一商品跨租户或不存在即回滚并返回 404；`pricing/adjust` 的商品读取、价格更新和调价历史写入均限定当前租户。
- **供应商报价**：创建/更新前校验商品与供应商归属；审核状态更新、报价读取、价格落地商品更新和调价历史写入全部带 `tenant_id`。跨租户审核按 404 处理，审批中心共用的 `applyApprovedPrice` 也显式接收租户参数，避免事务内跨租户落价。
- **既有真实 schema 缺陷修复**：动态测试发现 `pricechanges` 实际列为 `oldPrice/newPrice/reason/date/createdBy`，旧代码写入的 `productName/field/oldValue/newValue/source/operator` 列不存在；已按真实表结构修正定价与供应商报价历史写入，并同步 `pricechange` 实体可写字段和搜索字段。通用 CRUD 不再给无 `date` 列的 `supplierprices` 自动补 `date`。
- **迁移 011**：`011_pricing_supplierquote_tenant_scope` 仅更新 TEN-01 注册范围，将 `pricing/supplierprice` 纳入，无表结构变更；仅在隔离测试库 55433 执行，原库 5432 未执行。
- **静态与动态验收**：租户隔离基线移除 9 条旧缺口（127→118），架构静态测试通过；新增定价/供应商报价真实跨租户 HTTP+PG 用例，覆盖越权保存/调价、跨租户引用、越权审核、租户内落价与历史记录。全量回归 **159 passed, 18 skipped**（含控制平面受限服务令牌用例），`next build --turbo` 通过。
- **边界**：未提交 Git、未重启原 8899、未迁移原生产库；剩余租户静态缺口主要分布在 finance、invoice、payment、purchase、salesreturn 等模块，需继续按真实 SQL 与事务口径核验。

### 8.10 财务统计、收付款、发票与核销剩余租户隔离收口（2026-12-28）

- **基线复核纠正**：运行真实静态扫描后发现，原 `baseline.txt` 登记的 118 条只有 29 条对应当前真实缺口，其余 89 条是前序修复后未清理的陈旧指纹（`purchase.ts`、`salesreturn.ts`、`purchasereturn.ts` 真实缺口均为 0）。已按实际扫描结果将基线缩容至 29 条并新增 `test_baseline_has_no_stale_entries` 门禁：修好的条目若未删除会使测试失败，防止旧指纹掩盖同形回归。
- **财务统计**：`finance/analytics` 全部 11 条查询改为从认证上下文解析租户，销售/发票/采购/退货/付款/费用/商品/客户/供应商查询及所有跨表 JOIN 均带当前租户条件；日期筛选参数改由 `$2` 起，避免与租户参数串位。
- **收付款与核销**：`payment` 创建、冲销、自动核销、余额/状态回读与冲销回退，`paymentout` 创建（含零散付款写入 `tenant_id`）、冲销、采购已付回退，全部补齐 `tenant_id` 条件；`recalcSettlement` 增加显式租户参数，销售退货确认/删除调用同步传入。修复零散付款 INSERT 未写 `tenant_id` 的真实缺陷。
- **发票、库存与审批**：发票更新 SQL 增加租户条件；库存流水创建结果回读增加租户条件；审批中心供应商报价商品名标量子查询按 `t."tenant_id"` 关联，跨租户单据列表与子查询均不可见。
- **迁移 012**：`012_finance_settlement_approval_tenant_scope` 仅更新 TEN-01 注册范围加入 `finance/settlement/approval`，无表结构变更；仅在隔离测试库 55433 执行，原库 5432 未执行。
- **租户隔离静态门禁**：真实缺口 29 → 0，`baseline.txt` 已清空为 0 条（保留空基线文件与棘轮测试），租户隔离静态测试 6 passed、1 skipped（空基线提示）。
- **动态验收**：`test_tenant_isolation_runtime.py` 新增真实随机租户 HTTP+PG 用例，覆盖财务统计隔离、跨租户收款/付款/发票更新拒绝并保持原单金额、租户内销售确认应收→收款→自动核销→收款冲销回退、零散付款写入租户、发票更新、审批列表与供应商报价商品名子查询隔离。
- **边界**：未提交 Git、未重启原 8899、未迁移原生产库；本轮只完成租户隔离收口，`quote.ts` 接入完整性事务内核、CON-01 全局强制与生产切换窗口仍待后续切片。

### 8.11 M1-A 基线冻结、采购链路租户/事务收口与治理复核（2026-12-28）

#### 8.11.1 基线冻结

- 将冻结前工作树的 46 个文件（含完整性内核、控制平面路由、业务租户隔离、测试与文档）统一提交为本地基线 `f9c1f96`（`M1-A baseline: integrity kernel and tenant isolation closure (006-012)`，`46 files changed, 4720 insertions(+), 710 deletions(-)`），未推送远端。
- 冻结后工作树干净，后续采购链路修复作为独立切片提交，避免多个主题继续混杂；迁移版本为 `001–012`，本轮无新增迁移。

#### 8.11.2 118 条租户静态缺口复核分类

| 分类 | 数量 | 判定依据 | 处理 |
| --- | ---: | --- | --- |
| 当前真实缺陷 | 29 | 静态扫描命中的 SQL 当前仍缺少 `tenant_id` 约束（finance 11 条统计查询、payment/paymentout/settlement/invoice/inventory/approval 等） | 逐条补租户参数/条件并新增跨租户 HTTP+PG 动态测试，覆盖写入、读取、聚合与间接引用 |
| 陈旧静态指纹 | 89 | 前序切片已修复对应 SQL，但 `baseline.txt` 未清理（`purchase.ts`、`salesreturn.ts`、`purchasereturn.ts` 等当前真实缺口为 0） | 不修改业务 SQL，清理陈旧基线并新增 `test_baseline_has_no_stale_entries`，防止旧指纹掩盖回归 |
| 仅受事务保护但静态误报 | 0 | 本门禁只对缺少显式租户条件的 SQL 报警；事务保护不能替代显式 `tenant_id` | 不设豁免文件，不允许以“已在事务中”跳过租户条件 |

- 复核结论：118 不是被机械改成 0；29 条真实缺口经代码修复 + 动态验证后归零，89 条陈旧指纹经清理并设置棘轮门禁。当前 `tests/architecture_invariants/tenant_isolation/baseline.txt` 为 0 条，静态扫描真实缺口 0。

#### 8.11.3 采购链路租户归属与写入正确性审计

| 链路对象 | 租户归属/写入保护 | 本轮发现与处理 |
| --- | --- | --- |
| 供应商 | 创建采购前查询带 `tenant_id`；事务内新增 `FOR SHARE` 复核并锁定；供应商删除改为单事务 `FOR UPDATE` 行锁后再检查引用 | 修复“采购事务外预检供应商、并发删除供应商”竞态；`supplier.remove` 不再在事务外读后删 |
| 商品 | 创建采购逐行按 `tenant_id` 查询，事务内再次按租户复核；本轮兼容历史嵌套商品对象并改为 `FOR SHARE` 锁定 | 防止供应商/商品在创建事务提交前被并发软删，或引用其他租户商品 |
| 采购单及明细 | INSERT、行锁、审核、收货、删除、查询、JOIN 全部带 `tenant_id`；`GENERIC_UPDATE_DENIED` 已拒绝通用 PATCH 修改采购单；通用创建忽略客户端 `tenant_id` | 验证了不能经 `/purchase/update` 绕过金额、状态与入库守卫 |
| 收货/库存流水 | `receive` 对采购单 `FOR UPDATE`，重复收货直接返回；库存更新与流水写入同事务且带租户 | 新增并发收货测试：两个并发请求均返回 200，但库存、库存流水、采购凭证各只产生一次 |
| 采购退货 | 创建时锁定关联采购单并校验租户、供应商一致、可退数量（含历史未删退货）与退货金额上限；扣库存、退货单、`returnedAmount` 原子累加与凭证同事务 | 新增并发退货测试：同单两笔 4 件退货仅一笔成功，库存与 `returnedAmount` 不超退 |
| 采购退货撤销 | 原实现未注册专用 delete，DELETE 落入通用软删，会留下库存已扣、应付已冲但单据消失的脏账 | 新增 `purchasereturn.remove` 并注册 `delete`：同事务锁退货单与采购单、回补库存、恢复加权成本、作废退货出库流水、回退 `returnedAmount`、重算 `payableStatus`、生成 `purchasereturn_reversal` 凭证；重复删除返回 404 |
| 采购单删除 | 原实现允许存在未付采购退货时删除采购单，可能留下孤儿退货单/库存不一致 | 新增守卫：存在未删采购退货或 `returnedAmount > 0` 时拒绝删除采购单，必须先撤销退货单 |
| 仓库维度 | 当前 schema 只有商品级库存合计，未建立仓库主数据/多仓库存表；`warehouse` 仅作为角色名与销售退货 `warehouseStatus` 字段出现 | 记录为架构债务；本轮不伪造仓库字段，不声称已完成仓库级租户归属 |

#### 8.11.4 本轮真实测试证据

- 构建：临时隔离副本 `next build` 通过。
- 定向回归（真实 HTTP + 隔离 PostgreSQL 55433）：`17 passed`（采购规则、采购退货规则、采购退货凭证/冲账、采购收货/退货并发、采购链路跨租户动态测试）。
- 全量回归：`164 passed, 19 skipped`，输出保存于 `C:\Users\admin\bi-full-tests.log`（本机工作日志，不入库）。
- 本轮不操作原生产库（5432 仍停在迁移 008），不重启原 8899 服务，不执行租户发布或 Git 推送。

#### 8.11.5 19 项 skipped 逐项说明与核心验收影响

| 序号 | 用例位置 | 跳过原因 | 是否影响 M1-A 核心验收 | 处置要求 |
| ---: | --- | --- | --- | --- |
| 1 | `tests/architecture_invariants/capability_completeness/test_capability_completeness.py:31` | 尚无能力版本登记 | 否（不阻塞采购链路），但能力完整性尚不能宣称通过 | M1-B 建立能力登记与版本后再启用验证 |
| 2–3 | `tests/architecture_invariants/frontend_coverage/test_frontend_coverage.py:48,65` | 尚无已发布能力，无前端覆盖义务可核对 | 否（当前未发布能力），但不得将前后端同步交付口径视为已验收 | M1-B 发布能力时启用；缺管理页面的能力不得标记完整交付 |
| 4 | `tests/architecture_invariants/tenant_isolation/test_tenant_isolation.py:55` | baseline 为空，提示“已全量收口” | 否；属于预期哨兵跳过，静态棘轮实际通过 | M1-B 改为显式通过断言或删除该空基线用例，避免被误读为遗漏 |
| 5 | `tests/e2e/test_admin_console.py:30` | 未设置 `ERP_E2E=1` | 是（预生产全链路浏览器回归未执行） | 预生产验收门禁必须开启 `ERP_E2E=1` 并全通过，之后才谈生产切换 |
| 6–10 | `tests/integration/test_control_plane_capabilities.py:84,90,113,148,162` | 缺少 `ERP_OPS_USER` / `ERP_OPS_PASSWORD` | 是（控制平面鉴权与能力集成未在本轮验证，属 M1-B 前提） | M1-B 用隔离运维账号配置后 5 项必须转通过 |
| 11–19 | `tests/integration/test_control_plane_workflows.py:88,94,102,129,147,159,188,212,218` | 缺少 `ERP_OPS_USER` / `ERP_OPS_PASSWORD` | 是（流程编排集成未在本轮验证，属 M1-B 必备集成） | M1-B 隔离环境配置后 9 项必须转通过 |

- 合计 19 项：1 + 2 + 1 + 1 + 5 + 9 = 19。上述跳过项不计入通过证据；其中 15 项（E2E 1 + 控制平面能力 5 + 流程编排 9）构成生产切换前的必须清零运维/集成门禁。

#### 8.11.6 治理裁决记录与架构边界

- **Quote 会计口径**：报价单本身不产生会计凭证；财务凭证只在真实会计确认节点生成（如应收/收入确认、收付款核销、退货确认等），不再以“报价接入记账凭证”作为改造目标。
- **数据库隔离边界**：控制平面使用独立 PostgreSQL 属于“控制面数据库与服务隔离”，不等于租户级数据库隔离；ERP 执行面当前仍是共享 PostgreSQL + `tenant_id` 行级隔离 + JWT 租户上下文 + SQL/事务/动态测试防线。若未来引入独立租户数据库，必须另立 ADR，明确连接路由、迁移编排、备份与跨租户查询，不得在当前主线中悄悄改变隔离形态。
- **生产切换顺序**：控制平面生产化、独立管理前端同步交付、预生产全链路 E2E 及运维/流程集成测试通过之前，不执行生产库 009–012 迁移、不切换原 8899 服务。历史脏数据 4 类仍保留待专项治理。
- **独立管理前端**：已纳入 M1-B 主线同步建设，架构、导航、API 契约、权限模型与页面规划见 `I:\lgct-control-plane\docs\CENTRAL-ADMIN-FRONTEND.md`；本轮只完成设计，不改动 ERP 业务前端。

#### 8.11.7 本轮门禁自检（G01–G10）

| 门禁 | 结果 | 证据/说明 |
| --- | --- | --- |
| G01 架构 | PASS | 仅改 ERP 业务处理器与测试；未改变控制平面/执行面边界、未引入租户独立库 |
| G02 功能 | PASS | 采购创建→审核→收货→退货→撤销→采购作废全链路真实 HTTP 通过 |
| G03 数据 | PASS | 库存、流水、`returnedAmount`、`payableStatus`、凭证冲销同事务一致；事务失败回滚 |
| G04 租户 | PASS | 静态缺口 0；新增采购链路跨租户创建/审核/收货/删除/退货撤销真实 HTTP+PG 测试全部 404/400 且不改动他租户数据 |
| G05 并发 | PASS | 并发收货只入库一次；并发退货仅一笔成功且不超退；供应商删除与采购创建通过行锁互斥 |
| G06 契约 | PASS（存量接口语义修复） | 沿用既有 `DELETE /purchasereturn/delete/:id`，无新增管理能力；新增管理前端契约设计见 M1-B 文档 |
| G07 回归 | PASS | 全量 164 passed / 19 skipped，跳过项已逐项说明 |
| G08 发布 | PASS（无新迁移） | 原凭证只冲销不改写；新增加采购单删除守卫；本轮无 schema 迁移 |
| G09 证据 | PASS | 可复现 pytest 文件与本轮 Git 提交记录（本地，未推送）；日志与构建输出可追溯 |
| G10 维护 | PASS（带债务登记） | 未新增巨型文件/重复凭证逻辑；仓库维度缺失、商品删除守卫并发、控制平面鉴权缺口等列入下方债务 |

#### 8.11.8 新增/遗留架构债务

1. **多仓模型缺失**：采购、退货、库存只有商品维度合计库存，缺仓库主数据与仓库级库存/成本；需在 M1-A 后续或 M2 单独立项（含租户归属、调拨、仓库级盘点与迁移）。
2. **商品删除守卫不足**：通用商品软删尚未对未结采购单/库存流水做引用检查与并发锁，后续需与供应商删除同等收口（本轮已记录，未扩大切片）。
3. **控制平面仍为静态 API Token 单因子**：无平台用户、角色、会话、MFA，无法安全暴露给人工管理前端；M1-B P0 必须先完成平台身份与 RBAC。
4. **独立管理前端未启动**：已完成 M1-A 架构/导航/契约/权限/页面规划，M1-B 需与 NestJS 控制平面同步落地并配套 Playwright E2E。
5. **业务模块装配仍集中**：`business/index.ts` 静态映射与 `crudHandler.ts` 仍偏大，M2 拆分为可组合模块注册与契约装配。
6. **跳过项依赖未配齐**：`ERP_E2E` 与 `ERP_OPS_USER/PASSWORD` 在预生产环境必须配置，15 项运维/集成测试不得长期跳过。
7. **历史脏数据与旧环境未升级**：原库 4 类历史脏数据、009–012 未在原库应用、8899 未重启；仅在取得当次授权后按预生产验收计划推进。

### 8.12 商品删除守卫与并发一致性收口（2026-12-28）

- **真实缺陷**：此前 `product` 仅有 create/update/review/submitPrice/stockAlert/bulkCreate 定制处理器，`DELETE /product/delete/:id` 落入通用软删：不做库存与单据引用检查，也不锁商品行。与采购创建等并发时，可能出现“商品已软删但采购单仍挂到该商品”的竞态；有库存的商品也可被直接软删。
- **修复**：新增 `product.remove` 并注册 `delete` 分发：
  - 单事务内对 `products` 行按 `_id + tenant_id` 执行 `FOR UPDATE` 行锁，与采购创建等 `FOR SHARE` 商品锁互斥；
  - 库存非 0 拒绝删除，并提示先盘点/调出清零；
  - 检查未删业务引用：采购单、销售单、报价单、采购退货单、销售退货单、发票（JSONB `items` 中商品 ID 兼容字符串与嵌套对象）、库存流水、供应商报价、调价记录；存在引用即拒绝删除并返回命中的单据类型；
  - 通过后才执行租户作用域软删；跨租户删除返回 404 且不修改目标商品。
- **真实验收**：
  - 定向回归：`13 passed, 1 skipped`（主数据规则含新增商品删除守卫用例、租户隔离主数据动态用例、租户隔离静态门禁）。
  - 全量回归：`165 passed, 19 skipped`（19 项 skipped 项及原因与 8.11.5 一致）；隔离副本 `next build` 通过。
  - 新增用例覆盖：无引用可删且读回 404；有库存拒绝；被未删采购单引用拒绝且采购单作废后恢复可删；被报价单引用拒绝；跨租户删除 404 且默认租户商品 `removed` 仍为 false。

#### 8.12.1 本轮门禁自检（G01–G10）

| 门禁 | 结果 | 说明 |
| --- | --- | --- |
| G01 架构 | PASS | 仅补商品领域守卫；未改变控制平面/执行面边界 |
| G02 功能 | PASS | 商品软删恢复正常业务前置检查，不破坏创建/更新/审核接口 |
| G03 数据 | PASS | 库存与引用检查、软删同事务；拒绝路径不产生任何写入 |
| G04 租户 | PASS | 行锁、引用检查、软删全部带 `tenant_id`；新增跨租户删除 404 动态断言 |
| G05 并发 | PASS | `FOR UPDATE` 与采购/库存等 `FOR SHARE`/行更新互斥；无引用检查与删除在同一事务 |
| G06 契约 | PASS | 沿用既有 `DELETE /product/delete/:id` 路径，无新增管理能力 |
| G07 回归 | PASS | 全量 165 passed / 19 skipped，跳过项不变 |
| G08 发布 | PASS | 无 schema 迁移；软删保持既有语义 |
| G09 证据 | PASS | 定向/全量测试与本地 Git 提交可复现 |
| G10 维护 | PASS（带债务） | 复用统一事务与守卫模式；不新增重复删除逻辑 |

#### 8.12.2 本轮新增/遗留债务

1. **商品写入主路径尚未事务化**：`product.create` 的条码查重/供应商校验与 INSERT 不在同一事务，`product.update` 基础字段与待审价格更新分多语句执行；并发创建同条码依赖唯一索引兜底但缺少 23505 到 400 的友好映射，供应商引用校验与 `supplier.remove` 的 `FOR UPDATE` 仍存在事务外预检竞态。下一商品安全切片应收口。
2. **删除策略偏保守**：当前只要存在未删业务单据/流水/调价记录即禁止删除商品，后续需由业务确认“历史已完结单据是否允许归档商品”，再决定是否引入 `archived` 状态而不放宽核心不变量。
3. 8.11.8 中多仓模型缺失、控制平面平台身份/RBAC、独立管理前端实施、模块化装配拆分等债务继续沿用，未在本切片处理。

### 8.13 商品写入主路径事务化（2026-12-28）

- **真实缺陷**：`product.create` 的条码查重、供应商校验与 INSERT 分三条独立语句，`product.update` 的基础字段更新、价格待审写入与读回也不在事务内；并发创建同条码时若绕过应用层查重，数据库唯一冲突会直接返回 500 而非业务 400；并发 `supplier.remove` 时存在“校验后供应商被软删”的竞态。
- **修复**：
  - `product.create` 整体进入 `withTransaction`：条码查重（同租户未删）、供应商 `FOR SHARE` 复核、INSERT、读回同事务提交；捕获 PostgreSQL `23505` 唯一冲突映射为 400 “条码已被占用”。
  - `product.update` 整体进入 `withTransaction`：先对目标商品行 `FOR UPDATE`，再做条码查重、供应商 `FOR SHARE` 复核、基础字段更新、待审价格写入和读回；任何一步失败（含 23505）全部回滚，避免“名称已改、条码冲突返回失败”的半更新。
- **真实验收**：
  - 新增 `test_product_update_duplicate_barcode_rolls_back`：更新为他人条码时返回 400，名称、条码、成本价、待审价全部保持原值。
  - 新增 `test_product_concurrent_create_same_barcode_yields_one_winner`：两路并发创建同条码，结果严格为 `[200, 400]`，失败侧为 400 条码冲突而非 500，搜索确认仅落库 1 条。
  - 定向回归 `13 passed`（主数据规则 + 租户隔离运行时）；全量回归 `167 passed, 19 skipped`（跳过项与 8.11.5 一致）；隔离副本 `next build` 通过。

#### 8.13.1 本轮门禁自检（G01–G10）

| 门禁 | 结果 | 说明 |
| --- | --- | --- |
| G01 架构 | PASS | 仅商品领域写路径事务化，不动模块边界 |
| G02 功能 | PASS | 创建/更新接口路径、响应结构与成功提示不变 |
| G03 数据 | PASS | 查重、锁、INSERT/UPDATE、待审价、读回同事务；失败完整回滚 |
| G04 租户 | PASS | 全部查询与写入带 `tenant_id`，定向租户隔离用例通过 |
| G05 并发 | PASS | 供应商 `FOR SHARE` 对齐删除侧 `FOR UPDATE`；并发同条码 `[200,400]` 且仅一条落库；更新行锁串行化同商品写入 |
| G06 契约 | PASS | 无 API 路径和字段变更；23505 映射为既有 400 业务契约 |
| G07 回归 | PASS | 全量 167 passed / 19 skipped |
| G08 发布 | PASS | 无 schema 迁移 |
| G09 证据 | PASS | 定向/全量日志、单测与提交可复现 |
| G10 维护 | PASS（带债务） | 复用事务内核与既有校验，不新增重复逻辑 |

#### 8.13.2 新增/遗留债务

1. **商品审核与批量导入尚未事务化**：`product.review` 的状态更新与价格落地分两条语句，极端故障下可能出现“已 approved 但待审价未落下”；`product.bulkCreate` 尚未核对是否整批同事务，下一商品切片应处理或补充故障注入测试。
2. 8.12.2 中的“删除策略偏保守”以及多仓模型、控制平面平台身份/RBAC、中央管理前端实施等债务继续保留。

### 8.14 商品审核与批量导入事务收口（A01，2026-12-28）

- **修复**：
  - `product.review` 单事务：先 `SELECT ... FOR UPDATE` 锁商品行，状态/审核人/审核时间更新与待审价格落地（通过）或清空待审价（驳回）同事务提交；跨租户/不存在商品返回 404。
  - `product.bulkCreate` 改为逐行 `withTransaction`：每行供应商 `FOR SHARE` 复核、条码查重、INSERT 同事务；单行失败不影响已成功行，保持部分成功语义；并发同条码插入触发 `23505` 时回读已存在商品并复用，保证导入幂等；同批次重复条码复用已创建商品。
- **真实验收**：
  - 新增 `test_product_review_applies_or_discards_pending_price_atomically`：通过时正式价与审核状态一致、待审价清零；驳回时正式价不变、待审价清零。
  - 新增 `test_product_bulk_create_is_row_atomic_and_idempotent`：5 行混合输入（已存在/新品/同批重复/供应商不存在/空条码），结果 `successCount=3, failCount=2, autoCreatedProducts=1`，坏行未落库。
  - 新增 `test_product_bulk_create_concurrent_same_barcode_idempotent`：两路并发批量导入同条码均 200、均成功，合计仅自动创建 1 个商品、仅落库 1 条。
  - 全量回归 `170 passed, 19 skipped`（跳过项与 8.11.5 一致）；隔离副本 `next build` 通过。

#### 8.14.1 本轮门禁自检（G01–G10）

| 门禁 | 结果 | 说明 |
| --- | --- | --- |
| G01 架构 | PASS | 仅收口商品审核/导入事务；按治理裁决不再扩大商品模块范围 |
| G02 功能 | PASS | 审核与批量导入接口路径、响应结构、部分成功语义保持兼容 |
| G03 数据 | PASS | 审核状态与价格同事务；导入按行原子，失败行不落库 |
| G04 租户 | PASS | 审核锁行、更新、导入查询/插入均带 `tenant_id` |
| G05 并发 | PASS | 审核 `FOR UPDATE`；导入逐行事务 + 供应商 `FOR SHARE` + 23505 幂等回读，并发同条码仅一条落库 |
| G06 契约 | PASS | 无新增/破坏 API 字段 |
| G07 回归 | PASS | 全量 170 passed / 19 skipped |
| G08 发布 | PASS | 无 schema 迁移 |
| G09 证据 | PASS | 定向测试、全量日志、Git 提交 |
| G10 维护 | PASS | 复用统一事务内核；商品模块本轮后冻结扩展，后续问题回归主线时单独立项 |

### 8.15 商品引用方锁定协议收口（A02，2026-12-28）

- **复核结论**：`product.remove` 在事务内 `FOR UPDATE` 锁商品行，但此前 `quote.create`、`supplierprice.create/update`、`pricing.adjust`、`applyApprovedPrice` 在事务外校验商品或裸更新/插入，存在“检查引用后、删除提交前产生新引用”的并发窗口；通用 `/pricechange/create` 可绕过专用调价接口。
- **修复**：
  - 新增 `productReferenceLock.ts`：`lockActiveProductsForReference(tx, tenant, productIds)` 在调用方事务内按 `tenant_id + removed=false` 执行 `SELECT ... FOR SHARE`，缺失/跨租户商品返回 missing 列表；与删除侧 `FOR UPDATE` 互斥。
  - `quote.create`、`supplierprice.create/update`、`pricing.adjust`、`supplierprice.applyApprovedPrice` 全部在同一业务事务内先锁定商品（供应商报价同时 `FOR SHARE` 锁定供应商/报价行），再写单据或调价历史；失败返回 400/404，不产生半成品引用。
  - `crudHandler.ts` 新增 `GENERIC_CREATE_DENIED = ['pricechange']`，关闭绕过 `pricing.adjust` 的通用写入。
  - 补审 `approval.ts`：审批入口对目标单据 `SELECT ... FOR UPDATE` 行锁（含 `productAudit` / `supplierPrice`），与删除互斥；销售/采购/退货/库存/调价保存路径已在事务内以 UPDATE 条件（`removed=false`）或行锁保护，无同类窗口。
- **真实验收**：
  - 新增 `test_deleted_product_rejected_by_quote_supplierprice_and_pricing`：已删商品创建报价 400、供应商报价 400、调价 404、通用 `/pricechange/create` 403。
  - 新增 `test_quote_create_blocks_on_product_row_lock_until_delete_commits`：测试连接显式 `FOR UPDATE` 锁定商品并软删未提交，报价创建阻塞等待；提交删除后返回 400 且 `quotes` 无该商品引用行，验证了真实锁协议与原子失败。
  - 隔离环境定向主数据规则 `13 passed`；全量回归 `172 passed, 19 skipped in 13.29s`；租户隔离静态/动态不变量通过；隔离副本 `next build` 通过。

#### 8.15.1 本轮门禁自检（G01–G10）

| 门禁 | 结果 | 说明 |
| --- | --- | --- |
| G01 架构 | PASS | 新增共享商品引用锁 helper，未扩大商品模块功能范围 |
| G02 功能 | PASS | 正常创建/更新报价、供应商报价、调价路径与响应保持兼容 |
| G03 数据 | PASS | 引用校验与写入同事务；并发删除提交后报价不落库 |
| G04 租户 | PASS | 锁查询和写入均带 `tenant_id`；静态租户不变量零新增缺口 |
| G05 并发 | PASS | `FOR SHARE` 对 `FOR UPDATE` 互斥；并发测试在删除提交前阻塞、提交后稳定 400 |
| G06 契约 | PASS | 接口路径/字段无变化；仅拒绝绕过专用接口的通用 pricechange 创建（403） |
| G07 回归 | PASS | 全量 172 passed / 19 skipped |
| G08 发布 | PASS | 无 schema 迁移；未触碰生产库/生产服务 |
| G09 证据 | PASS | 新增真实 HTTP+PG 顺序/并发测试、全量日志与提交可复现 |
| G10 维护 | PASS（带债务） | 锁协议集中到单一 helper；A01 后商品模块不继续扩展 |

### 8.16 跳过测试清查（A03，2026-12-28）

默认全量运行出现 19 项 skipped，本轮逐项归类如下：

| 类别 | 数量 | 位置 | 结论/处置 |
| --- | --- | --- | --- |
| 能力/前端覆盖空基线 | 3 | `test_capability_completeness.py:31`、`test_frontend_coverage.py:48`、`:65` | 尚无已发布能力版本时的设计性跳过，不代表缺失功能；能力登记后自动生效 |
| 租户隔离 baseline 为空 | 1 | `test_tenant_isolation.py:55` | 存量静态缺口已清零后的设计性跳过，可后续删除该用例或保留作保护 |
| 控制平面集成用例 | 14 | `tests/integration/test_control_plane_capabilities.py`（5）、`test_control_plane_workflows.py`（9） | 在隔离 ERP `8890` + 隔离 PG `55433` 配置 `ERP_OPS_USER/ERP_OPS_PASSWORD` 后实际运行：**14 passed**；默认全量因未配置隔离运维凭据而跳过 |
| ERP 旧管理页浏览器 E2E | 1 | `tests/e2e/test_admin_console.py:30` | 需 `ERP_E2E=1` + Python Playwright 浏览器 + 独立前端服务；当前隔离验证环境未安装 Python Playwright/浏览器且仅部署 API 副本，**明确阻塞**，不影响 M1-B 中央管理前端（B02/B03 已用 `playwright-core` + 本机 Chrome 跑通 14 项真实浏览器验收）；列入旧管理页浏览器回归补跑债务 |

- **核心业务验收影响判断**：14 项控制平面集成已在隔离环境通过；剩余 5 项为 4 项设计性空基线跳过 + 1 项旧管理页 E2E 环境阻塞。M1-A 业务核心回归（172 passed）与 M1-B 控制平面/前端真实链路验收不受其掩盖。
- **后续动作**：为隔离测试环境补齐 Python Playwright/Chromium 与前端静态服务后执行旧管理页 E2E；能力登记出现后空基线条目自然解除，并清理对应 skip 用例。

### 8.17 多仓模型与模块数据所有权 ADR（C01，2026-12-28）

- 新增 `docs/architecture/ADR-003-MULTI-WAREHOUSE-AND-MODULE-OWNERSHIP.md`（Proposed 待评审）：明确 `warehouses`、`inventory_balances`、`inventories.warehouse_id` 目标模型，保留 `products.stock` 仅作库存内核维护的兼容汇总；成本法 v1 不随多仓改变、默认禁止负库存；模块按 single-writer 原则划清 owned_tables，跨模块通过同事务命令接口访问；按 P0–P4 分阶段，不授权立即迁移生产库。
- 该 ADR 为设计评审交付，不含 schema 修改；通过评审后再单独立项执行 `004_multi_warehouse`。
