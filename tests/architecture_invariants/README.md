# 架构不变量测试

这一层不测业务功能，只测「架构约束是否被悄悄破坏」。业务规则测试回答「单据对不对」，
这里回答「以后还会不会对」。

## 当前收录：租户隔离（tenant_isolation）

| 用例 | 守的是什么 |
|---|---|
| `test_no_new_tenant_leaks` | 业务层自定义 SQL 必须带 `tenant_id`；对照 `baseline.txt` 做「只减不增」棘轮 |
| `test_baseline_is_curated` | baseline 不允许出现重复/失效条目（修好了要删） |
| `test_tenant_columns_exist_and_not_null` | `tenant_id` 列真实存在且非空（需 `ERP_DATABASE`） |
| `test_no_null_tenant_rows` | 存量数据里没有 `tenant_id IS NULL` 的行（需 `ERP_DATABASE`） |
| `test_jwt_tenant_comes_from_admin_record` | JWT 的 `tid` 必须来自 `sanitizeTenant(admin.tenant_id)`，不能信任请求头 |
| `test_tenant_sanitiser_rejects_unsafe_values` | 租户标识清洗规则存在（`A-Za-z0-9_-` + `DEFAULT_TENANT`） |

## 怎么跑

```powershell
cd C:\LGCT-erp-crm-master
python -m pytest tests/architecture_invariants -q            # 静态用例，无需服务
$env:ERP_DATABASE='postgresql://postgres@127.0.0.1:55433/lgct_erp'; python -m pytest tests/architecture_invariants -q   # 含 DB 校验
```

没有数据库时 DB 用例自动 skip，不会把不变量判红。

## 棘轮规则（重要）

- `tenant_isolation/baseline.txt` 登记的是**存量缺口**，清单只减不增。
- 新增的越界 SQL 会立即让 `test_no_new_tenant_leaks` 失败；此时应改代码，不要往 baseline 里加行。
- 修好一条，就从 baseline 删掉对应那一行；`_regen.py` 会在检测到新缺口时拒绝重写。

## 基线来源

2027-01-01 采纳时按当时 main 的现状一次性播种（4 条），不是从别处照搬：

- `next-backend/src/lib/business/client.ts:90`（涉及 `clients`）
- `next-backend/src/lib/business/inventory.ts:441`、`:444`（涉及 `inventories`）
- `next-backend/src/lib/business/match.ts:161`（涉及 `purchases`）

## 目录内不要放 conftest.py

`_invariants.py` 的 import 路径由各测试文件（以及 `_regen.py`）在文件头用 `sys.path` 引导自行解决。
**不要**在这里放 `conftest.py`：pytest 会把它当作顶层模块 `conftest` 加载，从而遮蔽
`tests/conftest.py`，让 `tests/` 下其余用例在 collection 阶段报
`cannot import name 'create_product' from 'conftest'`。

## 其余五组在哪里

`capability_completeness`、`api_contract`、`frontend_coverage`、`policy_enforcement`、
`backward_compatibility` 五组依赖控制平面能力注册表（`lib/policy/*`）、`server-admin` 路由与
`cp_*` 库表。这些组件已由独立管理后端 `lgct-control-plane` 承担，本仓库不再重复实现，
因此这五组未移植，原件保留在归档 tag `archive/policy-adapter-20261228`。
