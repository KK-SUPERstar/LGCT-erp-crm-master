# 前端重写约定（供实现参考）

## 项目
- 位置：`I:/idurar-erp-crm-master/next-frontend`
- Next.js 16 App Router + TS + Tailwind v4 + ShadCN UI + Zustand + TanStack Query + react-hook-form + zod + axios + dayjs + lucide-react
- 后端：`next-backend`，独立服务，HTTP 调用 `/api`

## 目录约定
- 页面放在 `src/app/(dashboard)/<路由>/page.tsx`（路由组 (dashboard) 提供侧边栏+顶栏布局）
- 所有页面加 `'use client'`
- 认证布局：`src/app/(auth)/login/page.tsx`

## 关键工具（已就绪，直接 import）
- `import { http } from '@/lib/api'` —— axios 实例，自动带 token，baseURL 指向后端
  - `http.get/post/patch/delete(url, data)`，返回 axios response，用 `res.data`（结构 `{ success, result, message, pagination }`）
- `import { get, post, patch, del } from '@/lib/api'` —— 直接返回 result 的封装（抛 ApiError）
- `import { DataTable, type Column } from '@/components/data-table'` —— 通用表格（分页/加载/空态）
- `import { PageHeader } from '@/components/page-header'`
- `import { CrudPage, type CrudConfig } from '@/components/crud-page'` —— 简单实体的通用 CRUD 页
- `import { useAuthStore, useCan } from '@/store/auth'`
- ShadCN 组件在 `@/components/ui/*`（button/card/input/label/table/dialog/select/textarea/form/badge/alert-dialog/dropdown-menu/sheet/tabs/checkbox/sonner 等）
- `import { toast } from 'sonner'`
- 图标 `import { ... } from 'lucide-react'`

## 数据约定
- 列表接口：`GET {entity}/list?page=&items=`，返回 `{ success, result: [], pagination: { page, count, size } }`
- 详情：`GET {entity}/read/:id`；创建 `POST {entity}/create`；更新 `PATCH {entity}/update/:id`；删除 `DELETE {entity}/delete/:id`
- 金额字段统一 `¥ ${Number(x||0).toFixed(2)}`，日期 `new Date(x).toLocaleDateString()`

## 实体→后端名映射（前端路由 → entity）
customer→client, supplier→supplier, expense→expense, other-income→otherincome,
payment→payment, payment-out→paymentout, product→product, inventory→inventory,
sale→sale, sale-return→salesreturn, purchase→purchase, purchase-return→purchasereturn,
quote→quote, invoice→invoice, staff→admin/staff, supplier-price→supplierprice

## 写页面要求
- 全部用中文 UI
- 简单列表/增删改实体优先用 `CrudPage`
- 复杂业务页（销售/采购/收付款/退货/报价/库存）用 DataTable + Dialog + react-hook-form + zod
- 每个页面可独立编译，不 import 尚不存在的文件
