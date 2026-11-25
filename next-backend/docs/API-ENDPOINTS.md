# Next.js 后端 API 端点清单（与前端调用对齐）

本文档记录需要实现的所有 `/api` 端点，确保前端零改动。

## 认证
- POST /api/login
- POST /api/logout
- POST /api/forgetpassword
- POST /api/resetpassword
- GET  /api/verify/:userId/:emailToken
- POST /api/register

## 品牌配置（公开）
- GET  /api/public/site-branding

## 员工/账号
- GET    /api/admin/read/:id
- PATCH  /api/admin/password-update/:id
- GET    /api/admin/staff/list
- POST   /api/admin/staff/create
- PATCH  /api/admin/staff/update/:id
- DELETE /api/admin/staff/remove/:id
- PATCH  /api/admin/staff/password/:id
- PATCH  /api/admin/profile/password
- PATCH  /api/admin/profile/update

## 设置
- POST  /api/setting/create
- GET   /api/setting/read/:id
- PATCH /api/setting/update/:id
- GET   /api/setting/search
- GET   /api/setting/list
- GET   /api/setting/listAll
- GET   /api/setting/filter
- GET   /api/setting/readBySettingKey/:key
- GET   /api/setting/listBySettingKey
- PATCH /api/setting/updateBySettingKey/:key
- PATCH /api/setting/upload/:key
- PATCH /api/setting/updateManySetting

## 通用 CRUD 实体（create/read/update/delete/list/listAll/search/filter/summary）
- client, supplier, supplierprice, paymentmode, taxes, pricechange,
  expense, otherincome, inventory, product, invoice, payment, paymentout,
  quote, purchase, purchasereturn, sale, salesreturn

## 销售（sale）定制端点
- POST   /api/sale/create
- GET    /api/sale/list
- GET    /api/sale/read/:id
- DELETE /api/sale/delete/:id
- PATCH  /api/sale/priceAudit/:id
- GET    /api/sale/receivables
- PATCH  /api/sale/receivable/:id          (确认应收)
- PATCH  /api/sale/receivable/:id/receipt  (确认回单)
- PATCH  /api/sale/receivable/:id/settle   (回款核销)
- GET    /api/sale/deliveryList
- PATCH  /api/sale/delivery/:id            (仓库确认出库)
- GET    /api/sale/analytics

## 采购（purchase）定制端点
- POST   /api/purchase/create
- GET    /api/purchase/list
- DELETE /api/purchase/delete/:id
- PATCH  /api/purchase/audit/:id           (财务审核)
- PATCH  /api/purchase/receive/:id         (仓库入库)
- GET    /api/purchase/payables
- GET    /api/purchase/replenish
- GET    /api/purchase/analytics
- GET    /api/purchase/detail

## 采购退货
- POST /api/purchasereturn/create

## 销售退货
- POST   /api/salesreturn/create
- GET    /api/salesreturn/list
- DELETE /api/salesreturn/delete/:id
- PATCH  /api/salesreturn/finance/:id      (财务确认冲应收)

## 报价（quote）
- POST   /api/quote/create
- GET    /api/quote/list
- DELETE /api/quote/delete/:id
- PATCH  /api/quote/review/:id             (审核)
- GET    /api/quote/convert/:id            (转发票)

## 供应商报价
- POST   /api/supplierprice/create
- PATCH  /api/supplierprice/review/:id

## 商品（product）
- GET   /api/product/list / listAll / read
- PATCH /api/product/review/:id            (新品审核)
- PATCH /api/product/submitPrice/:id       (提交价格审核)
- GET   /api/product/stockAlert

## 定价（pricing）
- POST /api/pricing/save
- POST /api/pricing/adjust

## 库存
- POST /api/inventory/bulkCreate
- POST /api/inventory/create

## 财务
- GET /api/finance/analytics

## 收款/付款
- POST /api/payment/create
- GET  /api/payment/list
- POST /api/paymentout/create
- GET  /api/paymentout/list

## PDF 下载
- GET /download/:directory/:file
