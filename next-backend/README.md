# LGCT 后端迁移说明：mongoose-pg 适配层 → Next.js + 原生 pg

## 概述

将 `backend/`（Express + 自研 mongoose→PostgreSQL 适配层）整体重写为
**`next-backend/`**（Next.js 16 App Router + 原生 `pg` 手写 SQL）。

迁移动机：原适配层 `findOneAndUpdate` 是「先读→内存改→写回」，无事务无行锁，
导致上一轮审查发现的并发超卖/超收/超付、单号重复、销售退货/报价转发票断点等问题。
本次迁移从根本上修复了这些问题。

## 目录结构

```
next-backend/
├── db/
│   ├── migrate.js        # DDL 迁移脚本（建表 + 索引）
│   └── tables.js         # 23 张表结构定义（与旧 COLLECTION_MAP 一致）
├── src/
│   ├── app/
│   │   ├── route.ts              # 健康检查
│   │   └── api/
│   │       ├── login/route.ts
│   │       ├── logout/route.ts
│   │       ├── forgetpassword/route.ts
│   │       ├── resetpassword/route.ts
│   │       ├── public/site-branding/route.ts
│   │       ├── [...path]/route.ts      # 统一业务 API 分发（entity/action）
│   │       ├── admin/[...path]/route.ts # 员工/资料管理
│   │       └── setting/[...path]/route.ts # 全站配置
│   └── lib/
│       ├── db/pool.ts      # pg 连接池 + withTransaction + 行锁
│       ├── db/counter.ts   # 原子自增单号（UPSERT ... RETURNING）
│       ├── db/num.ts       # 金额两位小数 / genId
│       ├── db/crud.ts      # 通用 CRUD 数据访问
│       ├── auth/index.ts   # JWT 认证 + 会话管理
│       ├── auth/guard.ts   # 权限守卫
│       ├── permissions/    # 模块权限（补齐 salesreturn/pricechange）
│       ├── http/           # 响应/请求辅助 + 通用 CRUD handler
│       ├── entities.ts     # 18 实体元数据（表名/字段白名单/权限模块）
│       └── business/       # 各业务闭环定制逻辑
│           ├── sale.ts  purchase.ts  payment.ts  paymentout.ts
│           ├── purchasereturn.ts  salesreturn.ts  quote.ts
│           ├── product.ts  pricing.ts  inventory.ts
│           ├── finance.ts  supplierprice.ts  index.ts
```

## 关键修复（相比旧版）

### 1. 原子性修复（P0）
- 库存扣减/增加改用**单条条件 UPDATE**（`WHERE stock >= ?`），并发下真正原子；
- 收款/付款防超收/超付用 `UPDATE ... WHERE paidAmount + ? <= totalAmount` 条件原子累加；
- 单号生成用 PG 原生 `INSERT ... ON CONFLICT DO UPDATE ... RETURNING`，并发安全；
- 所有「扣库存+建单+写流水」用 `withTransaction` 包裹，任一失败整体回滚。

### 2. 采购成本价回滚修复（P2）
- 移动加权平均在单条 UPDATE 内原子完成；
- 失败时事务整体回滚，不再出现「库存减回去但成本价被污染」。

### 3. 销售退货闭环补齐（P0）
- `salesreturn/create` 回补库存 + 生成入库流水；
- `salesreturn/finance` 财务确认后冲减关联销售单应收（`returnDeducted`）并重算付款状态；
- 财务统计 `finance/analytics` 纳入退货冲减口径。

### 4. 报价转发票修复（P1）
- 补上 `quote/convert`，实现「报价审核通过 → 转发票」；
- `quote/review` 实现审核状态机。

### 5. 权限映射补齐（P1）
- `ENTITY_MODULE` 补齐 `salesreturn → sale`、`pricechange → product`，修复非 owner 角色写接口 403 的断点。

## 启动方式

```bash
cd next-backend
npm install
npm run db:migrate      # 建表 + 索引（幂等，兼容现有数据）
npm run dev             # 开发模式，监听 8890 端口
# 或
npm run build && npm run start
```

数据库连接串在 `.env`（复用旧 backend 的 PostgreSQL `idurar_erp` 库）。

## 数据兼容性

- 表名与旧版 COLLECTION_MAP 完全一致（sales/products/clients/...）；
- 字段类型对齐旧 columnType（Number→NUMERIC(18,4)、String→VARCHAR(512)、Date→TIMESTAMPTZ、数组/子文档→JSONB）；
- 迁移是幂等的（`CREATE TABLE IF NOT EXISTS`），**不会清空现有数据**；
- 唯一索引 `products.barcode` 因历史数据存在重复条码，改为普通索引（旧版 `sparse` 语义下的重复在 PG 无法建唯一约束）。

## 前端零改动

- 所有 `/api/{entity}/{action}` 路径与旧版一致；
- 响应结构保持 `{ success, result, message }`；
- 前端仍通过 `getApiBaseUrl()`（`http://localhost:8890/api/`）访问，无需任何改动。

## 验证结果

已通过端到端测试：
- 登录 / 权限守卫（未登录 401、非 owner 403）；
- 销售：创建→原子扣库存→收款→超收拦截→已收款禁删；
- 采购：入库→移动加权成本→付款→超付拦截→退货冲应付；
- 销售退货：创建→库存回补→财务统计；
- 报价：创建→审核→转发票（修复 500）。
