# LGCT ERP / CRM 安装部署指南

本指南针对当前 Next.js + PostgreSQL 架构。旧版 IDURAR 的 MongoDB、Express、backend/frontend 目录及 npm run setup 不适用。

## 1. 环境

- Node.js/npm：使用满足 Next.js 16 依赖要求的版本（建议 Node.js 22 LTS 或项目已验证版本）。
- PostgreSQL：历史工程报告使用 PostgreSQL 16；准备独立数据库及具备所需迁移权限的账号。
- Web 前端默认 3000，API 默认 8890。各客户端连接同一受信任 API。

```bash
git clone https://github.com/KK-SUPERstar/LGCT-erp-crm-master.git
cd LGCT-erp-crm-master
```

## 2. 后端配置与迁移

在 next-backend/.env 中配置（以下为占位示例，必须替换）：

```dotenv
DATABASE=postgresql://lgct_user:REPLACE_ME@127.0.0.1:5432/lgct
JWT_SECRET=REPLACE_WITH_A_RANDOM_SECRET_AT_LEAST_32_CHARACTERS
```

JWT_SECRET 缺失或不足 32 字符会拒绝启动；可使用 Node.js crypto 生成随机密钥。不要把 .env 入库。已有实例不可随意换密钥，否则既有会话及依赖该密钥加密的数据可能受影响。

```bash
cd next-backend
npm ci
npm run db:migrate:dry
# 先检查迁移计划，并备份存量库
npm run db:migrate
npm run dev
```

迁移脚本读取 DATABASE；dry-run 不实际执行迁移。生产环境先在测试库演练并验证恢复。首次管理员初始化应由维护者依据当前 schema 和授权流程完成；历史 scripts/seed_owner.sql 已禁用，不能执行或使用默认密码。若未配置 DATABASE，本地 PostgreSQL 回退连接仅从 PGPASSWORD 读取密码，不再提供默认密码。

检查 http://localhost:8890/ 是否可达，并使用已授权账号验证登录。

## 3. Web 前端

另开终端，在仓库根目录执行：

```bash
cd next-frontend
npm ci
npm run dev
```

浏览器访问 http://localhost:3000。默认后端为 http://localhost:8890。若需自定义，在前端 .env.local 设置 NEXT_PUBLIC_BACKEND_URL；登录页支持运行时填写服务地址。源码限制非回环的自定义地址使用 HTTPS。生产部署应配置可信 TLS。

## 4. 生产构建

分别在 next-backend 和 next-frontend 中执行：

```bash
npm ci
npm run build
npm run start
```

不要以开发服务器作为生产运行方式。部署时妥善管理连接密钥、TLS、访问控制、日志和备份；按实际环境配置进程守护与反向代理。

## 5. 客户端与验收

- [Flutter Windows](native-desktop/README.md)、[Electron Windows](desktop/README.md)、[Flutter Android](erp_mobile/README.md)。
- API 参考 [OpenAPI](openapi/openapi.json) 和 [端点说明](next-backend/docs/API-ENDPOINTS.md)。
- 先核验健康检查、登录、角色权限，再在测试库验证采购收货、销售出库、退货、应收应付、库存与金额一致性。
- 回归入口：tests/、e2e/、pytest.ini。根据测试配置准备隔离环境，不对生产库直接运行写入用例。
- [备份恢复演练](docs/备份与恢复演练.md)。

本文根据仓库脚本及配置源码编写，未在本次文档更新中重新执行部署。
