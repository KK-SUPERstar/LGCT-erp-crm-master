# 架构不变量测试（architecture_invariants）

这一层不测业务功能，只测「架构约束是否被悄悄破坏」。业务规则测试回答「单据对不对」，
这里回答「以后还会不会对」。

## 六个不变量组

| 目录 | 守的是什么 | 会被什么破坏 |
| --- | --- | --- |
| `capability_completeness/` | 每个能力版本都是「四类契约 + 七项门禁」的完整快照 | 只声明后端 API 就发布、门禁项被删减 |
| `api_contract/` | 控制平面接口必须鉴权；契约声明的 API / 迁移必须真实存在 | 新增运维接口忘了 `requireServerAdmin`、契约写了不存在的路径 |
| `frontend_coverage/` | 已发布能力所需组件与版本，必须被前端上报覆盖 | 后端先上线，前端 bundle 里没有该组件 |
| `policy_enforcement/` | 控制平面不碰业务库；写接口必留审计；权限来自唯一来源 | 策略内核直接改业务表、写操作没有审计 |
| `tenant_isolation/` | 业务层 SQL 带 `tenant_id`，租户列存在且非空 | 新增自定义 SQL 忘了租户条件 |
| `backward_compatibility/` | 已发布契约冻结、单版本启用、版本比较数值化、门禁 fail-closed | 原地改已发布契约、`10.0.0 < 9.9.9` 这类字符串比较 |

另两层：

- `tests/integration/test_control_plane_capabilities.py`：真实 HTTP 跑一遍声明 → 门禁 → 发布 → 启用
- `tests/e2e/test_admin_console.py`：浏览器里确认控制台面板可见（默认 skip）

## 运行

```bash
# 静态不变量（不需要任何服务）
pytest -m invariants

# 带数据库的不变量（需要 ERP_DATABASE，未设置则相关用例 skip）
ERP_DATABASE=postgresql://user:pass@127.0.0.1:5432/idurar_erp pytest -m invariants

# 集成链路（需要控制平面在跑 + 运维凭据）
ERP_OPS_USER=... ERP_OPS_PASSWORD=... pytest -m integration tests/integration

# 浏览器回归（需要前端 + 浏览器）
ERP_E2E=1 ERP_OPS_USER=... ERP_OPS_PASSWORD=... pytest -m e2e tests/e2e
```

## 租户隔离棘轮（重点）

`tenant_isolation/baseline.txt` 是**存量缺口清单**，不是「允许清单」：

- 新增的越界 SQL 立即失败，不允许往基线里追加
- 修好一条，就用 `python tests/architecture_invariants/tenant_isolation/_regen.py` 把它删掉（脚本会拒绝写入新缺口）
- 基线归零时，删掉 `test_baseline_is_curated` 用例即可

基线当前条目数记在文件头 `# 条目数：`，评审时看这个数字只降不升。

## 写新不变量的约定

1. 能静态判定的走源码扫描，别要求起服务——越轻越容易每次提交都跑
2. 必须查库的加 `cp_db` / `db` 夹具，环境缺失时 skip 而不是 fail
3. 断言消息要能直接指向文件与行号，评审者不用再翻代码
4. 不允许为了让测试变绿而放宽断言：要么修代码，要么把缺口写进基线并说明原因
