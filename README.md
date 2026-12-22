# LGCT ERP / CRM

面向商品、采购、销售、库存、应收应付和经营管理的 ERP/CRM 系统。本仓库源自 [IDURAR ERP CRM](https://github.com/idurar/idurar-erp-crm)，但已经重写前后端技术栈并扩展业务流程。当前部署不使用原版 MongoDB / Express / Ant Design 架构。

## 在线演示

[打开 ERP / CRM 演示站](https://37kx1kqu5vbhf2lvp17.traesite.cn/login)

> [!WARNING]
> 本项目和演示站仅供测试，不可用于实际生产。请勿在演示站录入真实业务数据。用于实际生产造成的数据丢失等后果，由使用者自行承担。

| 演示登录 | 内容 |
| --- | --- |
| 账号 | `admin@admin.com` |
| 密码 | `admin123` |

### 界面截图

| 登录页 | 新建销售订单 |
| --- | --- |
| ![ERP 登录页](docs/demo/login.jpg) | ![新建销售订单](docs/demo/sales-order.jpg) |

| 新增采购单 | 库存盘点与批量导入 |
| --- | --- |
| ![新增采购单](docs/demo/purchase-order.jpg) | ![库存盘点与批量导入](docs/demo/inventory-count.jpg) |

## 系统组成

| 模块 | 实现 | 入口 |
|---|---|---|
| API 服务 | Next.js 16 App Router、TypeScript、原生 PostgreSQL pg | [next-backend](next-backend/) |
| Web 客户端 | Next.js 16、React、ShadCN UI、Zustand、TanStack Query | [next-frontend](next-frontend/) |
| Windows 原生客户端 | Flutter Desktop | [native-desktop](native-desktop/) |
| Windows Web 壳 | Electron，依赖已运行的 ERP 服务 | [desktop](desktop/) |
| Android 客户端 | Flutter | [erp_mobile](erp_mobile/) |
| API 合约 | OpenAPI | [openapi.json](openapi/openapi.json) |

## 业务范围

- 商品档案、库存出入库和预警；采购单、审核、收货与退货。
- 销售开单、审价、出库、销售退货；客户、供应商及报价管理。
- 应收、应付、收付款、发票、费用、其他收入和财务报表。
- 员工、模块权限、系统设置、数据库备份与外部系统对接。

具体流程与验收边界以源码、业务规则及测试为准；不同客户端的功能覆盖可能不同。多租户、多仓、多币种须逐模块验证，不能仅凭基础设施宣称完整 SaaS 支持。

## 快速开始

准备 Node.js/npm、PostgreSQL 和独立测试库。按照 [安装部署指南](INSTALLATION-INSTRUCTIONS.md) 配置 `DATABASE` 与 `JWT_SECRET`，先启动后端（默认 8890），再启动 Web 前端（默认 3000）。不要使用旧版 MongoDB 安装步骤。

## 文档导航

| 主题 | 文档 |
|---|---|
| 安装、配置、启动、验收 | [安装部署指南](INSTALLATION-INSTRUCTIONS.md) |
| 后端迁移与架构 | [后端说明](next-backend/README.md)、[API 端点](next-backend/docs/API-ENDPOINTS.md) |
| 前端架构与约定 | [前端说明](next-frontend/README.md)、[开发约定](next-frontend/docs/CONVENTIONS.md) |
| 数据治理 | [多租户改造](docs/多租户改造说明.md)、[备份恢复演练](docs/备份与恢复演练.md)、[对接与导入](docs/对接与导入页面说明.md) |
| 业务规则 | [待确认清单](业务规则清单-待确认.md)、[用例覆盖对照](业务规则-用例覆盖对照表.md) |
| 历史技术基线 | [工程报告](工程报告技术文档.md)、[三层审计报告](审计报告-三层-2026-12-03.md) |
| 客户端 | [Windows 原生](native-desktop/README.md)、[Electron](desktop/README.md)、[Android](erp_mobile/README.md) |
| 协作及安全 | [贡献指南](CONTRIBUTING.md)、[安全政策](SECURITY.md)、[维护信息](MAINTAINERS.md) |

## 维护原则

业务写入与财务/库存变更需核对事务、权限、单据状态与跨端一致性。测试和历史审计记录并不代表当前版本已经重新验收。生产升级前备份并验证恢复；不得提交数据库凭据、JWT 密钥或业务数据。

## 来源与许可

保留 IDURAR 上游项目及其作者贡献的署名。本仓库现有 [LICENSE](LICENSE) 为 GNU Affero General Public License v3.0；第三方组件按各自许可使用。本项目与上游 IDURAR SaaS 服务不是同一部署。
