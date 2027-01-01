# worktree 成果移植对照清单

- 生成时间：2027-01-01，只读核对，**未改动任何仓库文件**
- 核对对象：`C:\worktrees\{a-c01,b-line,c-line}\erp` 三条分支 vs `main@ff9052c`
- 方法：对三棵 git 树逐文件比对象哈希（`ls-tree -r` → blob sha），不看提交历史（两条线无共同祖先，diff/merge 都不可用）

## 0'. 状态更新（2027-01-01 15:50 追加，实测已覆盖 §4 的前三步）

清单本体（第 0–3 节的文件数与冲突清单）仍然准确；但 §4 的"建议搬法"是按清点当天的判断写的，
后续逐板块实测后已经变了，**以本节为准**：

| 板块 | 现在的结论 | 依据 |
|---|---|---|
| 平台幂等层 | **已并入 main 并推送** | `9dd2f38`（含 `023_idempotency_keys` 迁移、回滚脚本、`sale.create` 接入、CORS 头）；`tsc` 0，架构不变量 4 passed |
| 多仓 / 库位 / 预留 | **不搬，main 已有** | main 有 `rollback-005-multi-warehouse.js`、`rollback-009-reservation-audit.js`、`lib/business/{reservation,allocation,inventory}.ts` |
| 受控取消 + 释放审计 | **不搬，main 已有** | `022_sale_cancel` 迁移 + `cancelledBy/At/Reason` 字段 + `sale.cancel` 方法 |
| 信用额度 | **不搬，会双写** | main 的 `client.credit`（B-058 实时汇总 + `exposure` 账龄投影）与分支 `credit.ts` 是两套模型；已试搬后**完整撤销** |
| server-admin / 策略注册表 | **不搬** | 职责已归独立的管理后端 `lgct-control-plane` |
| **业务完整性内核 `business-integrity`** | **唯一真缺口，未动，待决策** | main `src` 里 `invariant` 命中 0；但它横切 13 个文件、挂在 `runBusinessTransaction` 上并改写 16 个 `lib/business/*.ts`，而 main 用的是 `withTransaction` —— 搬它等于重写事务编排 |

结论：**三支 worktree 已没有"可合并的增量"**。§4 的第 1–3 步已完成或失效，剩下唯一待决项是
"要不要用 `business-integrity` 替换 main 现有的事务编排"。所以这三个目录现在的价值只剩**档案**。

## 0. 一句话结论

三个 worktree **不是三件互不相干的工作**，而是同一条归档线（`3bb5374` sanitized 重建线）上的三个连续检查点：
主体是同一批 C05-L4 / M1-A 成果（约 185–190 个文件），彼此只差 1–3 个提交。真正需要判断的是
"这**一批**要不要搬到 main"，而不是"三条分支各要搬多少"。

实测（三条分支并集）：

| 类别 | 数量 | 含义 |
|---|---|---|
| main 里根本没有的新文件 | **104** | 纯新增，搬过来不冲突 |
| 同名但内容不同 | **82** | 需要对照合并 |
| 其中**两边都改过**的真冲突 | **52** | 必须手工解，不能机械覆盖 |
| main 已有完全相同内容 | 5 | 已经落地了 |
| main 独有、分支没有 | 87 | main 的后续演进，不需移植 |

三条分支各自动过 185～190 个文件；三个检查点的差异只有：c-line 带幂等断言与信用前端，
a-c01 多一个 `saleReservation.ts`（多仓批次预留），b-line 多一个 `tests/test_cancel_order_rules.py`。

## 1. 按板块拆开看（含移植难度）

| 板块 | 分支里的落点 | main 现状 | 难度 |
|---|---|---|---|
| **平台幂等层** | `lib/platform/idempotency.ts`；`tests/assert_c05_l4_idempotency.js`；`route.ts`/`proxy.ts`/CORS `Idempotency-Key` 改动 | main 搜 `idempot` 命中 0 个文件 | 中（自成一体的新能力） |
| **业务完整性内核** | `lib/business-integrity/*`（14 个文件：registry/contracts/policies/reconciliation/transaction/validators/domain-invariants）＋`tests/test_business_integrity.py` | main 无对应目录 | **高**（横切 52 个真冲突文件中的大部分） |
| **多仓 / 库位 / 预留** | `business/warehouse.ts`、`business/saleReservation.ts`、`inventory/kernel.ts`；前端 `warehouses/page.tsx`、`stock/page.tsx`、`warehouse-select.tsx`；`tests/test_multi_warehouse_runtime.py`、`tests/test_sale_reservation_lifecycle.py` | main 有早期 `warehouse`（16 个文件命中），无预留生命周期 | 中高（依赖 schema） |
| **信用额度** | `business/credit.ts`；前端 `components/credit/credit-panel.tsx`；`e2e/tests/l05-credit-*.spec.ts`；`tests/test_credit_limit.py` | main 有 `creditLimit`（3 个文件） | 中 |
| **受控取消 + 释放审计** | b-line：`tests/test_cancel_order_rules.py` 及其后端改动 | main 已有 `scripts/rollback-022-sale-cancel.js`（已存在一版取消） | 中（**两套取消逻辑要先合并**，不能并存） |
| **server-admin / 策略注册表** | 11 个 `app/api/server-admin/*` 路由＋`lib/policy/{capabilityRegistry,workflowRegistry}.ts`＋`lib/audit/serverAdminAudit.ts`＋`lib/observability/runtimeMetrics.ts` | main 有自己的 server-admin，且这部分职责已归独立管理后端 `lgct-control-plane` | **不建议移植**（重复建设） |
| **五组架构不变量测试** | `tests/architecture_invariants/{api_contract,backward_compatibility,capability_completeness,frontend_coverage,policy_enforcement}/` | main 只有 `tenant_isolation` 一组 | 低—中（但依赖 `cp_*` 库表与 `policy/*`，需先定依赖边界） |
| **前端页面 + E2E** | 4 个页面/组件（见上）＋`e2e/tests/l3-*.spec.ts`、`e2e/helpers/auth.ts` | main 无 | 中（须跟着后端一起搬） |

## 2. 真冲突清单（52 个，两边都改过）

这些文件在 main 和分支上各自被改过，任何"直接覆盖"都会回退 main 的修复：

- 业务层 16：`lib/business/{client,inventory,invoice,payment,paymentout,pricing,product,purchase,purchasereturn,quote,sale,salesreturn,settlement,supplier,supplierprice,approval}.ts`、`business/index.ts`
- HTTP/输入面 2：`lib/http/crudHandler.ts`、`lib/http/inputGuard.ts`
- 鉴权 2：`lib/auth/index.ts`、`lib/auth/serverAdmin.ts`
- 入口/框架：`app/api/[...path]/route.ts`、`app/api/health/route.ts`、`app/api/server-admin/env-login/route.ts`、`app/layout.tsx`、`app/page.tsx`、`app/admin/page.tsx`、`instrumentation.ts`、`proxy.ts`、`server.js`、`package.json`、`db/migrate.js`、`lib/entities.ts`、`lib/permissions/index.ts`
- 前端 7：`(dashboard)/{customer,product,sale,sale/create,purchase/create,purchase/orders}/page.tsx`、`lib/navigation.ts`
- 测试 3：`tests/architecture_invariants/{README.md,tenant_isolation/baseline.txt,tenant_isolation/test_tenant_isolation.py}`
- 根文件：`.gitignore`、`README.md`、`pytest.ini`、`INSTALLATION-INSTRUCTIONS.md`、`docs/备份与恢复演练.md`、三份中文开发记录/审计报告

## 3. 迁移机制的坑（必须先对齐）

两边的库变更记录方式**不同**，同编号含义完全不一样：

| | main | 归档线（这三个 worktree） |
|---|---|---|
| 位置 | `next-backend/scripts/rollback-0NN-*.js`（19 个，编到 022） | `next-backend/db/rollback/NNN_*.sql`（013–018） |
| 例：013 | `rollback-013-ncr.js`（不良品） | `013_multi_warehouse_batch_reservation.sql`（多仓批次预留） |
| 例：018 | `rollback-018-demand-priority.js` | `018_purchase_lead_time.sql` |

结论：**不能按编号抄**。移植任何一个板块，都要在 main 的 `db/migrate.js` + `scripts/rollback-*` 体系里重新编排一个新编号，并补对应的回滚脚本。

## 4. 建议的搬法

1. **先搬幂等层**（main 完全没有、自成一体的新能力、依赖最少）。
2. 再搬**多仓/预留**（带 schema，编号重排）。
3. 再处理**受控取消**：先把 main 现有 `022-sale-cancel` 与 b-line 的状态机对齐，二选一或合并，避免两套取消。
4. 前端页面与 e2e 跟随后端一起搬。
5. **business-integrity 内核最后做**，它横切业务层 16 个文件，等于重写一遍事务/校验编排。
6. 五组不变量测试等 `lgct-control-plane` 的 `cp_*` 库表定型后再接。

取原件的方式（不建议整段 cherry-pick：会把两条基线间 127 个文件、约 1.06 万行噪声一起带进来）：

```powershell
# 单文件取原件到 main 工作区，再人工对照合并
git -C C:\LGCT-erp-crm-master show feat/a-c04-l3-frontend:next-backend/src/lib/platform/idempotency.ts > <目标路径>
```

搬完必跑：`npx tsc --noEmit`（next-backend）＋ `python -m pytest tests/architecture_invariants -q`。

## 5. 附带事实

- 三个 worktree 里唯一的脏文件是 `next-env.d.ts`（Next 生成）和 `.temp/`，**没有未提交的源码改动**，不需要抢救。
- `C:\lgct-admin-plane` 是同一仓库的 worktree，停在 `74dbe00`（落后于已归档的 `bf177a5`），属管理平面探索，与本清单无关。
- `C:\Users\cloud_user\.capy\worktrees\jam_*\…` 是 Capy 客户端自动检出的临时副本（detached @ `ff9052c`），可无视。
- 三条分支尖端由本机标签 `archive/feat-a-c01-multi-warehouse-20261229` / `archive/feat-b-line-quality-20261229` / `archive/feat-a-c04-l3-frontend-20261229` 保命，**未推远端**。
