# LGCT 前端重写说明

将原 `frontend/`（Vite + React 18 + Ant Design + Redux Toolkit + react-router）整体重写为
**`next-frontend/`**（Next.js 16 App Router + ShadCN UI + Zustand + TanStack Query + react-hook-form + Zod）。

## 技术栈

| 类别 | 选型 |
|---|---|
| 框架 | Next.js 16（App Router，React 19） |
| UI 组件库 | ShadCN UI（radix 基础，Tailwind v4） |
| 表单/校验 | react-hook-form + Zod + @hookform/resolvers |
| 状态管理 | Zustand（登录态/权限，persist 持久化）+ TanStack Query（服务端数据缓存，可选） |
| HTTP | axios（`src/lib/api.ts` 统一封装） |
| 图标 | lucide-react |
| 提示 | sonner（toast） |

## 目录结构

```
next-frontend/
├── src/
│   ├── app/
│   │   ├── layout.tsx               # 根布局 + Providers
│   │   ├── globals.css              # Tailwind + ShadCN 主题变量
│   │   ├── not-found.tsx            # 404
│   │   ├── (auth)/
│   │   │   ├── login/page.tsx       # 登录
│   │   │   └── logout/page.tsx      # 退出
│   │   └── (dashboard)/             # 受保护业务区（侧边栏+顶栏布局）
│   │       ├── layout.tsx           # 认证守卫 + DashboardLayout
│   │       ├── page.tsx             # 销售大盘
│   │       ├── customer/ supplier/ expense/ other-income/
│   │       ├── sale/ sale/create/ sale/print/[id]/ sale-return/ sale-delivery/
│   │       ├── purchase/ purchase/create/ purchase/orders/ purchase-return/ ...
│   │       ├── inventory/ inventory/sheet/ product/
│   │       ├── invoice/ invoice/create/ invoice/read/[id]/
│   │       ├── payment/ payment-out/ receivable/ payable/
│   │       ├── quote/ supplier-price/
│   │       ├── pos/ pos/transactions/
│   │       ├── finance/ (quotes/pricing/price-adjust/product-audit/sale-audit/salesreturn-audit/reports/search)
│   │       ├── staff/ settings/ profile/ about/
│   ├── components/
│   │   ├── ui/                      # ShadCN 组件
│   │   ├── data-table.tsx           # 通用表格（分页/加载/空态）
│   │   ├── crud-page.tsx            # 通用 CRUD 页（配置驱动）
│   │   ├── page-header.tsx
│   │   └── layout/ (sidebar/header)
│   ├── lib/
│   │   ├── api.ts                   # axios 封装 + get/post/patch/del
│   │   ├── config.ts                # 后端地址配置
│   │   ├── navigation.ts            # 侧边栏菜单（含模块权限）
│   │   └── utils.ts
│   └── store/auth.ts                # Zustand 认证 store
```

## 关键设计

### 1. 认证与权限
- `useAuthStore`（Zustand + persist）：登录后保存 `{ current, isLoggedIn }` 到 localStorage
- 登录响应含 `modules`（后端算好的模块权限），侧边栏按模块显隐菜单
- `(dashboard)/layout.tsx` 做路由守卫：未登录跳 `/login`

### 2. 通用 CRUD 组件
- `CrudPage`：配置驱动（entity + columns + fields + zod schema），快速生成列表+新建/编辑弹窗+删除
- `DataTable`：通用表格（分页、加载态、空态、操作列）
- 简单实体（客户/供应商/费用/其他收入等）每页仅 ~40 行

### 3. API 客户端
- `src/lib/api.ts` 的 `http`（axios 实例自动带 token）、`get/post/patch/del`（返回 result）
- 后端地址：`NEXT_PUBLIC_BACKEND_URL`（默认 `http://localhost:8890`），也可在登录页动态填 `server_url`

## 启动方式

```bash
cd next-frontend
npm install
npm run dev        # http://localhost:3000
```

需要先启动后端 `next-backend`（http://localhost:8890）。

## 与原前端的对应关系

- 原 55+ 条路由全部重写为 App Router 页面（路径基本一致，`*` 通配 → `not-found.tsx`）
- 原 Redux（auth/crud/erp/settings）→ Zustand + 按需本地 state + TanStack Query
- 原 Ant Design → ShadCN UI
- 原 i18n（zh_cn/en_us 翻译文件）→ 中文优先直写 + 少量关键标签

## 验证状态

- TypeScript 类型检查通过（0 错误）
- `next build` 生产构建通过，所有路由生成
- 前后端联调：CORS 已通过 `next-backend/src/proxy.ts` 打通，登录/列表接口可达
