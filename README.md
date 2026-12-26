# LGCT ERP

自用的 ERP / CRM 系统，覆盖商品、库存、采购、销售、会员、财务审核与系统设置等业务，提供 Web 端、Windows 桌面端和移动端。

## 技术栈

| 层 | 目录 | 技术 |
| --- | --- | --- |
| 后端 | `next-backend` | Next.js App Router + 原生 `pg`（PostgreSQL） |
| Web 前端 | `next-frontend` | Next.js + React |
| 桌面端 | `native-desktop` | Flutter Windows 原生客户端 |
| 旧桌面壳 | `desktop` | Electron（保留兼容入口） |
| 移动端 | `erp_mobile` | Flutter Android |

后端已从早期的 Express + MongoDB 方案整体重写为 Next.js + PostgreSQL，旧实现不再保留。

## 功能模块

- **商品与库存**：商品档案、上下架、批次与库存流水、盘点与批量入出库、库存预警
- **采购**：采购单、采购入库、采购退货、供应商、智能补货建议
- **销售**：销售单、销售退货、出库、客户与商机、客户报价、门店收银（POS）
- **财务**：应收应付、收付款单、费用、财务审核、定价报表
- **系统**：员工与权限、服务端管理（数据库与备份配置）、备份同步与恢复演练

## 目录约定

```
next-backend/        后端服务（默认端口 8890）
next-frontend/       Web 前端
native-desktop/      Flutter Windows 桌面端
erp_mobile/          Flutter Android 端
desktop/             Electron 旧桌面壳
openapi/             OpenAPI 契约
scripts/             构建、类型生成与运维脚本
tests/               API / 业务规则测试（pytest）
e2e/                 端到端测试（Playwright）
```

## 本地运行

1. 后端

   ```bash
   cd next-backend
   # 在 .env 中配置 DATABASE、JWT_SECRET，以及对象存储 TOS_* 相关变量
   npm install
   npm run db:migrate
   npm run dev        # http://127.0.0.1:8890
   ```

2. Web 前端

   ```bash
   cd next-frontend
   # .env.local 中配置 NEXT_PUBLIC_BACKEND_URL 指向后端地址
   npm install
   npm run dev
   ```

3. 桌面端

   ```bash
   cd native-desktop
   flutter pub get
   flutter run -d windows
   ```

   Windows 安装包由 `native-desktop/installer/lgct_erp_native.iss`（Inno Setup）生成。

## 测试与检查

```bash
cd next-backend && npx tsc --noEmit
cd next-frontend && npx tsc --noEmit
cd native-desktop && flutter analyze && flutter test
pytest -m "not ratelimit and not e2e"
cd e2e && npx playwright test
```

接口类型由 `openapi/openapi.json` 生成到前后端与桌面端，修改契约后执行：

```bash
node scripts/gen-types.js
node scripts/gen-types.js --check   # CI 校验
```

`.github/workflows/ci.yml` 会在推送时执行后端/前端类型检查与构建、Flutter 测试、API 测试。

## 数据与安全

- 数据库连接串、JWT 密钥、对象存储凭据全部通过环境变量注入，仓库不保存任何明文凭据
- 登录使用 HttpOnly Cookie + CSRF 校验，接口按租户与模块权限收敛
- 服务器管理中的数据库密码落库前用 AES-256-GCM 加密

## 许可

本项目以 GNU Affero General Public License v3.0 发布，详见 `LICENSE`。
