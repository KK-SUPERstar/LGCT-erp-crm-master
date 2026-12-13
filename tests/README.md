# ERP 测试栈

三层验证，各管一件事：

| 层 | 工具 | 职责 | 运行时机 |
|---|---|---|---|
| 属性测试 | **Hypothesis** | 自动生成业务数据、操作序列、边界条件，寻找规则漏洞 | 每次提交（示例数 10-12） |
| 接口/规则测试 | **pytest** | 业务规则断言、数据库校验、测试管理 | 每次提交 |
| 端到端 | **Playwright** | 操作真实前端，验证业务流程及页面数据 | 合并前 / 每日 |

## 快速开始

```bash
# 1) 安装依赖
python -m pip install -r tests/requirements.txt

# 2) 启动后端与前端（另开终端）
cd next-backend && npm run dev          # :8890
cd next-frontend && npm run dev         # :3000

# 3) 配置环境变量
export ERP_BASE_URL=http://127.0.0.1:8890
export ERP_EMAIL=owner@example.com
export ERP_PASSWORD=yourpassword
export ERP_DATABASE=postgresql://user:pass@127.0.0.1:5432/erp

# 4) 跑测试
pytest                                  # 全部（不含限流）
pytest -m core                          # 只跑核心业务规则
pytest -m "not ratelimit"               # 排除限流（会打满 IP 配额）
pytest tests/test_money_property.py -v  # 只跑属性测试
```

## 环境变量

| 变量 | 必需 | 说明 |
|---|---|---|
| `ERP_BASE_URL` | 否 | 后端地址，默认 `http://127.0.0.1:8890` |
| `ERP_EMAIL` | 是（登录态用例） | owner 账号 |
| `ERP_PASSWORD` | 是（登录态用例） | 密码 |
| `ERP_DATABASE` | 是（DB 校验） | PostgreSQL 连接串 |

未设置时相关用例 **skip** 而非 fail，保证无服务环境也能跑契约/静态用例。

## 目录

```
tests/
  conftest.py                 # 公共夹具：HTTP 客户端、登录态、DB 连接
  test_auth_security.py       # 认证/越权回归（P0 四项止血验证）
  test_sales_rules.py         # 销售单规则：库存、金额、退货
  test_inventory_rules.py     # 库存规则：负库存、批量部分成功
  test_money_property.py      # Hypothesis：金额不变量
  test_state_machine.py       # Hypothesis：单据状态机序列
  test_db_consistency.py      # 数据库账实校验
  test_contract.py            # OpenAPI 契约一致性
  test_ratelimit.py           # 登录限流（单独跑）
e2e/
  playwright.config.ts
  tests/login.spec.ts
  tests/sale-flow.spec.ts
  tests/inventory.spec.ts
```

## 标记（marker）

| 标记 | 含义 |
|---|---|
| `core` | 核心业务规则，每次提交必跑 |
| `security` | 认证/授权/越权 |
| `db` | 需要数据库直连 |
| `contract` | 契约一致性 |
| `slow` | 耗时（并发/批量/状态机） |
| `ratelimit` | 会打满登录配额，**单独跑** |
| `e2e` | 需要浏览器 |

## 写新用例的约定

1. **只测真实行为**：不 mock 业务逻辑，直接打 HTTP / 查 DB。
2. **数据隔离**：用 `conftest.unique()` 生成唯一名称/条码，避免互相污染。
3. **不变量优先**：能写成「对所有输入都成立」的，用 Hypothesis；只能枚举的，用 pytest 参数化。
4. **失败要可读**：断言消息里带上实际值（`f"期望 {expected}，实际 {actual}"`）。
5. **新增业务规则必须同时补 DB 校验**：接口 200 不代表落库正确。

## Playwright

```bash
cd e2e
npm install
npx playwright install --with-deps chromium
ERP_EMAIL=... ERP_PASSWORD=... npx playwright test
npx playwright show-report
```

失败时保留 trace / 截图 / 视频（`trace: retain-on-failure`）。