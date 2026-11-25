# IDURAR ERP Native Desktop (Flutter)

这是 IDURAR ERP 的 Windows 原生桌面客户端，使用 Flutter Desktop 重写，不包含 Electron / WebView 浏览器壳。

## 当前功能

- 原生登录页：服务器地址、账号密码、记住会话
- 概览工作台
  - 经营指标卡：销售总额与毛利、应收未收、应付未付、现金余额与累计净利润
  - 待处理事项：采购待审核 / 待收货、销售待审价 / 待出库、应收待确认 / 待收款，按状态实时计数，点击直达模块
  - 顶部快捷开单：直接打开新增采购单、新增销售单弹窗
  - 资金与利润：现金余额、累计净利润、净资产、应收回款率、最近现金流入流出
  - 库存预警：低于安全线的商品按缺口排序，展示库存 / 安全线 / 缺口并提供补货入口
  - 大额未收：未收余额最高的应收单，展示客户、账龄和金额，直达财务台账
- 库存中心
  - 库存总览：商品档案表、搜索、库存/成本/零售/库存金额/状态
  - 出入库流水：全部 / 入库 / 出库筛选、每页 10/20/50、上一页/下一页、跨页多选
  - 商品档案抽屉、流水详情抽屉
  - 库存写入：登记入库 / 登记出库
    - 库存总览头部、流水头部、商品抽屉三处入口
    - 可按名称 / 条码 / 分类搜索并选择商品，展示当前库存与登记后库存预览
    - 入库可填单位成本，出库校验可用库存；提交后同步刷新商品与流水
- 商品管理
  - 商品档案表：条码、分类、单位、库存、成本价、零售价、安全库存
  - 名称 / 条码 / 分类搜索、分类筛选、低库存筛选、分页
  - 新增 / 编辑商品；修改价格会提交价格审核并在列表标记“价格待审”
  - 删除商品（软删除；当前库存大于 0 时禁止删除，历史流水保留）
- 采购管理
  - 统计卡：采购总额、待审核、待收货、应付余额
  - 采购单列表：单号搜索、供应商筛选、待审核 / 待收货 / 已收货 / 已作废筛选、分页
  - 新增采购单：供应商选择、扫码或商品名加入、商品搜索弹窗、数量 / 进价 / 小计
  - 单据流转：创建（待审核）→ 审核通过 / 驳回 → 确认收货入库
  - 收货时逐行增加库存、按移动加权更新成本、写入来源采购单流水并生成应付
  - 详情抽屉：采购明细、审核 / 收货状态、已付 / 未付、审核与收货时间
  - 删除未收货单直接作废；删除已收货单会回滚入库库存与成本，库存不足时拒绝删除
- 销售管理
  - 统计卡：销售额、销售毛利、待出库；拥有财务权限时增加“应收未收”
  - 销售单列表：单号搜索、客户筛选、待审价 / 待出库 / 已出库 / 已作废筛选、分页
  - 新增销售单：客户选择、扫码或商品名加入、商品搜索弹窗、数量 / 售价 / 小计、库存校验
  - 开单即扣减库存并写入销售流水，售价默认带出零售价；单据进入待价格审核
  - 价格审核通过 / 驳回；通过后可确认出库，出库只更新物流状态，不重复扣库存
  - 详情抽屉：销售明细、毛利、未收金额、出库 / 审价 / 应收状态与时间
  - 删除未收款单会作废单据并回补库存；已收款单据需先在财务冲销后才允许删除
  - 应收确认与收款核销仍在财务模块处理；销售页仅在拥有财务权限时汇总应收未收金额
- 财务管理
  - 统计卡：应收未收、应付未付、现金余额、累计净利润；应收/应付按当前台账未收、未付逐单求和
  - 应收台账：销售单与发票混排，单号 / 客户搜索，全部 / 待确认 / 待收款 / 部分收款筛选，分页
  - 应收确认：待确认单据行内确认，确认后才允许登记收款；驳回在详情抽屉内填写原因
  - 收款登记：金额默认本单未收、上限校验、收款凭证号、备注；提交后累加已收、自动核销并刷新台账与现金流水
  - 应付台账：已收货且未付清的采购单，单号 / 供应商搜索，部分付款 / 未付款筛选
  - 付款登记：金额默认本单未付、上限校验、付款方式、凭证号、备注；提交后回冲应付并刷新现金流水
  - 现金流水：按日汇总收款流入、付款流出、净额，支持日期搜索与净流入 / 净流出筛选
  - 财务详情抽屉：单据金额、已收 / 已付、未收 / 未付、结算进度、应收确认 / 回单 / 核销状态、应付状态与操作入口
  - 右上角“刷新数据”可同步其他端产生的收付款与台账变化
- 系统设置
  - 对接与导入页签：数据库备份、外部系统对接
  - 数据库备份仅 owner / admin 可用，进入后需输入当前管理员密码完成二次验证，令牌 10 分钟有效
  - 源库 / 备份库分别配置数据库预设、地址、端口、库名、账号、密码与 SSL；密码只显示“是否已保存”
  - 备份频率支持每小时、每天、每周；可测试源库 / 备份库 / 全部连接，显示表数量、连接与查询耗时、所在地
  - 保存配置与立即备份：立即备份会二次确认；记录列表展示触发方式、状态、表数 / 行数、耗时与错误信息
  - 外部系统对接：平台类型、启用状态、密钥掩码说明、立即同步提示；配置写入本机 `settings.json`，不保存接口密钥
  - 账号与连接页签：当前账号与角色、API 地址、服务状态、会话 / 设置文件路径、刷新数据与退出登录
- 员工管理
  - 统计卡：员工总数、启用中、已停用、自定义权限人数
  - 员工名录：姓名 / 登录邮箱 / 角色搜索，角色筛选，全部 / 启用 / 停用筛选，分页与每页条数
  - 新建员工：姓名、初始密码（至少 6 位）、业务员 / 财务 / 仓库角色、权限模式与模块权限；登录邮箱由系统自动生成
  - 权限模式：按角色默认、全部业务模块、自定义模块；自定义可逐项勾选模块，并可单独授予“单据审核”动作权限
  - 员工档案抽屉：登录账号与邮箱复制、角色、创建时间、权限摘要、模块标签、账号说明
  - 管理员操作：编辑姓名 / 角色 / 权限 / 启用状态、重置密码、停用或启用、删除员工
  - owner 账号仅允许修改姓名与重置密码，不能在客户端停用或删除；员工管理与系统设置仅 owner 可维护
- 员工权限真实生效
  - 登录与启动时调用 `GET /api/admin/me`，会话文件完整保存 `modules` / `actions` / `permissions` 快照
  - 侧栏只渲染当前账号有权限的模块；无任何模块时显示权限墙；越权跳转拒绝并提示
  - 数据刷新按模块条件加载；销售开单会自动加载商品目录只读数据，客户资料仍由客户模块加载
  - 开单、审价等按钮按模块与动作权限收敛；销售页在无财务权限时隐藏“应收未收”统计卡
  - 销售模块 + 客户模块可直接开销售单；采购模块 + 商品模块可直接开采购单；商品维护、客户维护分别仍需 `product` 与 `customer` 权限
  - 后端按实体模块强制校验读取与写入：`finance/analytics` 需要财务模块，`sale/receivables` 与 `purchase/payables` 需要财务权限；商品列表对销售模块开放只读
  - 修改后端权限代码后必须 `npm run build` 再 `npm start`；只重启会继续使用旧的生产构建
- 单实例运行：重复启动会唤回已有窗口
- Windows 安装包：Inno Setup，按用户安装到 `%LOCALAPPDATA%\Programs\IDURAR ERP Native`

## 技术栈

- Flutter 3.50.1 / Dart 3.14
- 依赖仅 `http`、`intl`
- 后端：现有 Next.js API（默认 `http://127.0.0.1:8890`）
- 会话文件：`%APPDATA%\IDURAR ERP Native\session.json`
- 本机设置文件：`%APPDATA%\IDURAR ERP Native\settings.json`（仅外部系统对接偏好，不含密钥）

## 构建

```powershell
$env:PUB_HOSTED_URL = 'https://pub.flutter-io.cn'
$env:FLUTTER_STORAGE_BASE_URL = 'https://storage.flutter-io.cn'
Set-Location I:\idurar-erp-crm-master\native-desktop
I:\flutter\bin\flutter.bat analyze
I:\flutter\bin\flutter.bat build windows --release
```

Release 输出：

```text
native-desktop\build\windows\x64\runner\Release\idurar_erp_native.exe
```

## 打包安装程序

```powershell
& 'C:\Program Files (x86)\Inno Setup 6\ISCC.exe' `
  'I:\idurar-erp-crm-master\native-desktop\installer\idurar_erp_native.iss'
```

输出：

```text
native-desktop\dist\IDURAR-ERP-Native-Setup-1.0.0.exe
```

## 运行前提

- PostgreSQL 5432
- 后端 8890
- 登录账号 `admin@admin.com` / `admin123`
- 客户端右上角会显示当前后端地址，可在登录页的服务器设置中修改

## 代码结构

```text
lib/
  main.dart            入口
  app.dart             启动页、登录/主界面切换
  theme.dart           品牌色与文字样式
  models.dart          Product / InventoryFlow / Supplier / Purchase / Client / Sale / ReceivableDoc / PayableDoc / CashFlowDay / FinanceStats / BackupConfig / BackupRecord / AuthUser / StaffMember / PageData
  api_client.dart      登录、商品、库存、采购、销售、客户、财务、员工与数据库备份接口
  session_store.dart   会话文件读写
  settings_store.dart  本机设置读写（外部系统对接偏好）
  app_controller.dart  登录、加载、筛选、分页状态、商品/库存/采购/销售/财务操作
  login_screen.dart    原生登录页
  home_screen.dart     侧栏、顶栏、页面标题与模块路由
  overview_view.dart   概览工作台：指标卡、待办、快捷开单、资金、库存预警与大额未收
  inventory_view.dart  库存总览 / 流水页签、表格、分页、多选、入库/出库入口
  stock_entry_dialog.dart 登记入库 / 出库弹窗
  product_view.dart    商品档案列表、搜索、分类/低库存筛选、分页、增删改入口
  product_editor_dialog.dart 新增 / 编辑商品弹窗
  purchase_view.dart   采购单列表、统计卡、筛选、分页、快捷审核/收货
  purchase_create_dialog.dart 新增采购单弹窗、商品选择弹窗
  purchase_detail_sheet.dart 采购单详情抽屉与审核/收货/删除
  sales_view.dart     销售单列表、统计卡、筛选、分页、出库快捷入口
  sale_create_dialog.dart 新增销售单弹窗、客户/商品选择、库存校验
  sale_detail_sheet.dart 销售单详情抽屉与审价/出库/删除
  finance_view.dart    应收 / 应付 / 现金流水三页签、统计卡、筛选、分页、确认与收付款入口
  finance_detail_sheet.dart 应收 / 应付详情抽屉、确认/驳回、登记收付款
  finance_payment_dialog.dart 登记收款 / 登记付款弹窗
  system_settings_view.dart 系统设置：数据库备份、外部系统对接、账号与连接
  employee_view.dart   员工管理主页：统计卡、搜索 / 角色 / 状态筛选、名录与分页
  employee_editor_dialog.dart 新建 / 编辑员工弹窗、角色与权限模式、自定义模块、账号状态
  staff_detail_sheet.dart 员工档案抽屉、重置密码、停用 / 启用、删除
  detail_sheet.dart    商品档案抽屉 / 流水详情抽屉
  format.dart          金额、数量、日期格式化
windows/runner/
  main.cpp             窗口标题、尺寸、单实例
  win32_window.cpp     最小窗口尺寸
installer/
  idurar_erp_native.iss
```

## 尚未实现

- 供应商新增 / 编辑（采购单可选择供应商，供应商维护仍在 Web）
- 收付款冲销入口（原生端只提供登记，冲销仍在 Web / API）
- 应收四段路径的核销流水时间线展示（详情抽屉当前只展示状态与金额）
- 库存盘点（把库存设为绝对值）、批次 / 有效期
- 出入库关联供应商、来源单据号、扫码枪连续录入
- 商品价格审核台（当前只提交审核，审批仍在 Web 财务模块）
- 导出 Excel / CSV
- 标签/小票打印
- 断网缓存与补单
- 托盘、开机自启、自动更新
- 系统设置中的本地分页 / 刷新策略、导入映射与任务队列

## 库存写入接口

客户端调用现有 ERP 接口：

```http
POST /api/inventory/create
Authorization: Bearer <token>
Content-Type: application/json

{"product":"<商品_id>","type":"in|out","quantity":1,"unitCost":2.77,"note":"手工入库"}
```

后端在事务内更新 `products.stock` 并写入 `inventories`，来源固定为 `manual`。出库会校验可用库存，不足时返回业务错误。

## 商品写接口

```http
POST   /api/product/create
PATCH  /api/product/update/<id>
DELETE /api/product/delete/<id>
Authorization: Bearer <token>
Content-Type: application/json
```

创建字段：`name`、`barcode`、`category`、`unit`、`minStock`、`costPrice`、`retailPrice`、`description`。更新商品时，基础字段直接生效；成本价或零售价有变化时不会立即覆盖正式价格，而是写入 `pendingCostPrice` / `pendingRetailPrice` 并把 `auditStatus` 置为 `pending`。删除为软删除，`removed=true`，历史流水保留。

## 采购接口

```http
GET    /api/supplier/listAll
GET    /api/purchase/list?page=1&items=10&status=&auditStatus=&supplier=&q=
GET    /api/purchase/analytics
POST   /api/purchase/create
PATCH  /api/purchase/audit/<id>
PATCH  /api/purchase/receive/<id>
DELETE /api/purchase/delete/<id>
Authorization: Bearer <token>
Content-Type: application/json
```

创建采购单：

```json
{
  "supplier": "<供应商_id>",
  "items": [
    { "product": "<商品_id>", "quantity": 1, "costPrice": 2.77 }
  ],
  "note": "交期、运输方式、约定条款"
}
```

创建只落单据，状态为 `pending`、审核状态为 `pending`，不改库存。审核 body 为 `{"status":"approved","note":"..."}` 或 `"rejected"`；通过后仍为待收货，驳回则作废。收货会逐行增加库存、按移动加权更新商品成本、写入 `inventories`（`sourceType=purchase`，来源单号为采购单号），并生成应付。删除为软删除；已收货单会按流水回滚库存与成本，库存不足时删除失败。

## 销售接口

```http
GET    /api/client/listAll
GET    /api/sale/list?page=1&items=10&status=&priceAuditStatus=&deliveryStatus=&client=&q=
GET    /api/sale/analytics
GET    /api/sale/deliveryList
GET    /api/sale/receivables
POST   /api/sale/create
PATCH  /api/sale/priceAudit/<id>
PATCH  /api/sale/delivery/<id>
DELETE /api/sale/delete/<id>
Authorization: Bearer <token>
Content-Type: application/json
```

创建销售单：

```json
{
  "client": "<客户_id>",
  "items": [
    { "product": "<商品_id>", "quantity": 1, "price": 99 }
  ],
  "note": "送货地址、联系人"
}
```

销售单创建后会立即扣减库存并写入 `inventories`（`sourceType=sale`），状态为 `confirmed`、出库 `pending`、价格审核 `pending`、应收 `pending`，同时生成应收。价格审核 body 为 `{"status":"approved","note":"..."}` 或 `"rejected"`；通过后才允许出库。出库接口只更新 `deliveryStatus=confirmed` 与 `deliveryAt`，不重复扣库存。删除会作废单据并回补本单库存；已有收款的单据会被拒绝删除。

## 财务接口

```http
GET    /api/finance/analytics
GET    /api/sale/receivables
GET    /api/purchase/payables
PATCH  /api/sale/receivable/<id>
POST   /api/payment/create
POST   /api/paymentout/create
Authorization: Bearer <token>
Content-Type: application/json
```

- `GET /api/finance/analytics`：返回 `receivablePayable`、`cashFlow`、`expenseIncome`、`profit`、`balance`。原生端用 `balance.assets.cash`、`inventory`、`liabilities.payable`、`profit.netProfit` 渲染统计卡与净资产。
- `GET /api/sale/receivables`：返回仍有未收余额或已收未核销的销售单与发票，含 `docType`、`totalAmount`、`paidAmount`、`returnDeducted`、`outstanding`、`settleable`、应收 / 回单 / 核销状态。
- `GET /api/purchase/payables`：返回 `status=received` 且未付清的采购单，含 `supplierName`、`outstanding`、`payableStatus`。
- `PATCH /api/sale/receivable/<id>`：`{"action":"confirm"}` 确认应收；`{"status":"rejected","note":"..."}` 驳回。确认后才允许收款。
- `POST /api/payment/create`：销售单 / 发票收款，body `{"sale":"<id>","amount":160,"ref":"凭证号","description":"备注"}` 或 `{"invoice":"<id>",...}`。金额不得超过未收余额，成功后累加 `paidAmount`、自动核销并写入核销流水。
- `POST /api/paymentout/create`：采购付款，body `{"purchase":"<id>","supplier":"<id>","amount":24,"method":"银行转账","ref":"凭证号","description":"备注"}`。金额不得超过未付余额，成功后回冲应付。

原生财务统计卡的“应收未收 / 应付未付”按台账逐单未收、未付求和；`finance.analytics` 的 `liabilities.payable` 按供应商净往来计算，可能被零散付款或超付冲减，因此不直接用于应付卡片。同一应收单的超收负余额不进入应收台账，资产总额仍按 analytics 的净应收口径计算。

## 员工接口

```http
GET    /api/admin/me
GET    /api/admin/staff/list
POST   /api/admin/staff/create
PATCH  /api/admin/staff/update/<id>
PATCH  /api/admin/staff/password/<id>
DELETE /api/admin/staff/remove/<id>
Authorization: Bearer <token>
Content-Type: application/json
```

- `GET /api/admin/me`：返回当前账号、角色、`modules`、`actions`、`permissions`，客户端每次启动与刷新时据此更新权限快照。
- `GET /api/admin/staff/list`：仅 owner 可调用，返回姓名、邮箱、角色、启用状态、权限模式、模块权限与创建时间。
- `POST /api/admin/staff/create`：`{"name":"周坤","password":"******","role":"business","permissionMode":"role|custom","permissions":["sale","customer","approve"]}`。登录邮箱由后端自动生成 `staff_<id>@local.local`，密码不会出现在名录中。
- `PATCH /api/admin/staff/update/<id>`：可修改 `name`、`role`、`enabled`、`permissionMode`、`permissions`。owner 账号只允许修改姓名，不能被停用。
- `PATCH /api/admin/staff/password/<id>`：重置登录密码，需单独调用。
- `DELETE /api/admin/staff/remove/<id>`：软删除员工，禁止删除自己与 owner。
- 角色默认模块：业务员 `dashboard/customer/invoice/sale`；财务 `dashboard/finance/sale` + `approve`；仓库 `dashboard/product/inventory/purchase`。`settings` 与 `staff` 不可授权给普通员工。

## 数据库备份接口

```http
POST   /api/backup/verify
GET    /api/backup/config
PUT    /api/backup/config
POST   /api/backup/test
POST   /api/backup/run
GET    /api/backup/records?limit=20
Authorization: Bearer <token>
x-backup-verify: <10 分钟令牌>
Content-Type: application/json
```

- `POST /api/backup/verify`：`{"password":"当前管理员密码"}`，仅 owner / admin；成功后返回 `token` 与 `expiresIn=600`。
- `GET /api/backup/config`：返回源库 / 备份库参数，密码只返回 `hasPassword`；`env` 给出平台环境变量预填的主机。
- `PUT /api/backup/config`：保存 `enabled`、`source`、`target`、`scheduleMode`、`intervalHours`、`weekday`、`hour`、`minute`。端点密码为空时沿用已保存密码。
- `POST /api/backup/test`：`{"scope":"source|target|both","source":{...},"target":{...}}`，返回连接状态、表数量、连接 / 查询耗时、IP 与所在地。
- `POST /api/backup/run`：立即执行全量备份，耗时可能较长；原生请求超时设为 11 分钟。
- `GET /api/backup/records`：最近执行记录，含触发方式、状态、表数、行数、耗时与错误信息。

除 `verify` 外，其余接口都需要 `x-backup-verify` 令牌；令牌失效返回 403，原生端会自动回到密码验证状态。数据库备份只允许 owner / admin 使用，外部系统对接配置只保存在本机，不经过该接口。


