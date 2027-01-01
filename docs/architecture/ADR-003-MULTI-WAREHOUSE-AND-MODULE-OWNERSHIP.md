# ADR-003：多仓模型与模块数据所有权

- 状态：**Proposed（待研发负责人评审）**
- 日期：2026-12-28
- 范围：LGCT ERP 业务内核（`next-backend`）、模块注册表与业务完整性内核（BIK）
- 结论性质：架构决策草案。**本 ADR 不授权修改生产数据库、不执行迁移、不改变现有成本法。**

## 1. 背景与现状证据

当前 ERP 的库存与模块边界存在两项结构性债务：

1. **库存只有单仓合计**：`products.stock` 是唯一的可售/在库数量来源，`inventories` 是流水表但没有 `warehouse` 字段；`salesreturns.warehouseStatus/warehouseBy/warehouseAt/warehouseNote` 只是退货入库状态，不表示具体仓库。`docs/多租户改造说明.md` 第 4 节已提出 `004_multi_warehouse` 建议，但尚未实施。
2. **模块所有权声明与现实写入不一致**：`I:\lgct-blueprint-lab\registry\module-registry.json` 声明了 `owned_tables`，但业务代码存在跨模块直接写表：
   - `inventory` 声明拥有 `products`、`inventories`、`pricechanges`，同时 `purchase.ts`、`sale.ts`、`purchasereturn.ts`、`salesreturn.ts` 也直接更新 `products.stock` 并插入 `inventories`；
   - `approval.ts` 作为审批编排模块，直接 UPDATE `products`、`supplierprices`、`purchases` 等表，并调用供应商报价回调；
   - 财务库存金额通过 `SUM(products.stock * costPrice)` 读取库存，财务成本/凭证与库存数量耦合在多个业务文件中。

已经具备的收敛基础：

- 库存写入主路径已事务化，多个写路径使用行级锁或条件更新（`UPDATE products SET stock = stock - $2 WHERE ... AND stock >= $2`）防止超卖；
- 通用 CRUD 已禁止绕过专用接口写 `supplierprice`、`pricechange`、`quote` 等表，并新增 `productReferenceLock` 统一的商品引用锁协议；
- 多租户 `tenant_id` 已成为所有业务表的标准维度，`resolveTenant()` 是租户解析唯一入口。

## 2. 决策一：库存数量模型

### 2.1 权威数据源

- **新增 `warehouses` 表**：`_id`、`tenant_id`、`code`、`name`、`enabled`、`is_default`、`created`、`updated`、`removed`；唯一约束 `(tenant_id, code)`，且每个租户最多一个 `is_default = true` 的启用仓库。
- **新增 `inventory_balances` 表**（按仓余额投影）：`tenant_id`、`warehouse_id`、`product_id`、`quantity NUMERIC(18,4) NOT NULL DEFAULT 0`、`updated`，唯一键 `(tenant_id, warehouse_id, product_id)`，外键语义必须带 `tenant_id` 归属校验。
- **`inventories` 流水增加 `warehouse_id VARCHAR(64)`**，记录每一笔入库、出库、退货、盘盈盘亏、调拨所属仓库。
- **`products.stock` 降级为兼容字段（derived cache）**：保留以兼容旧报表和尚未改造的读取方，数值定义为该租户所有仓库 `inventory_balances.quantity` 之和，只能由库存内核在同一事务内维护。**任何业务模块不得再把 `products.stock` 当作权威库存做校验或直接更新。**
- `products.defaultWarehouse` / 仓库默认值：仓库是租户级主数据，不强行在商品上放默认仓；出库/入库单据必须显式携带 `warehouse_id`，缺省时由库存内核解析租户默认仓并记录到流水，避免“商品默认仓”造成多租户多仓语义混乱。

### 2.2 库存内核（Inventory Kernel）是唯一数量写入入口

统一提供同进程、可传入事务客户端 `tx` 的命令接口，禁止各业务模块再直接写 `inventory_balances` / `inventories` / `products.stock`：

| 命令 | 语义 | 核心不变量 |
| --- | --- | --- |
| `stock.inbound(tx, tenant, {product, warehouse, qty, sourceType, sourceId, unitCost, ...})` | 入库/退货回补 | 余额行存在或创建；写流水；同步汇总 `products.stock` |
| `stock.outbound(tx, tenant, {product, warehouse, qty, sourceType, sourceId, ...})` | 销售出库/采购退货/领用 | 余额行按 `(warehouse_id, product_id)` 排序 `FOR UPDATE`；默认禁止负库存；写流水；同步汇总 |
| `stock.transfer(tx, tenant, {product, fromWarehouse, toWarehouse, qty, ...})` | 同租户调拨 | 锁两仓余额行按固定顺序避免死锁；总量守恒；写一出一入两条流水 |
| `stock.adjust(tx, tenant, {product, warehouse, countedQty, reason, ...})` | 盘盈盘亏 | 差额写流水并记录调整原因 |

事务边界由发起业务应用服务持有（例如采购收货单入账事务），库存内核不自行开启/提交事务，保证单据状态、库存流水、成本与凭证同事务提交或回滚。

并发控制：

- 单仓出入库锁 `(tenant_id, warehouse_id, product_id)` 余额行 `FOR UPDATE`，再校验可用量，**不允许只 check-then-act**；
- 跨仓调拨按 `(warehouse_id, product_id)` 字典序加锁，避免死锁；
- 写流水和更新 `products.stock` 汇总必须与余额更新同事务；旧读取方在过渡期仍读 `products.stock`，因此汇总必须实时一致（由内核统一维护，可用 DB 触发器作为兜底但不得成为第二套业务逻辑）。

### 2.3 成本、负库存与调拨口径

- **成本法 v1 不随多仓改变**：继续沿用租户级移动加权平均成本，`products.costPrice` 仍是唯一成本价字段。多仓先解决“数量在哪、从哪个仓出、调到哪个仓”；按仓成本（批次/仓级加权）是会计政策变更，另立 ADR，不在 004 迁移里偷偷切换。
- **负库存默认禁止**：`stock.outbound` 在余额不足时返回业务 400；如未来需要允许负库存，必须引入租户策略显式开关、审计事件和日结对账，不默认放开。
- **退货与采购入库**：退货入库、采购收货必须指定仓库；当原销售/采购单未记录仓库（存量单）时，由内核回落到租户默认仓并写入流水备注，迁移期保留可追溯性。
- **跨租户仓库引用**：所有 `warehouse_id` 查询必须带 `tenant_id`，禁止通过全局主键指向其他租户仓库；外键或服务层校验缺一不可。

## 3. 决策二：模块数据所有权与写入边界

### 3.1 所有权矩阵（目标态）

沿用注册表模块，明确表的主写模块（single writer）：

| 模块 | owned_tables（主写） | 说明 |
| --- | --- | --- |
| `platform` | `admins`、`adminpasswords`、`counters`、`settings`、`upload`、`backupconfigs`、`backuprecords`、`systemconfigs` | 认证与平台运行数据 |
| `master_data` | `clients`、`suppliers` | 客户/供应商主数据 |
| `inventory` | `warehouses`、`inventory_balances`、`inventories`、`products`、`pricechanges` | 商品、仓库、库存余额、流水、调价历史 |
| `sales` | `quotes`、`sales`、`salesreturns`、`opportunities`、`opportunitynotes` | 报价、销售、销售退货、商机 |
| `procurement` | `purchases`、`purchasereturns`、`supplierprices` | 采购、采购退货、供应商报价 |
| `finance` | `receivablesettlements`、`invoices`、`payments`、`paymentouts`、`paymentmodes`、`expenses`、`otherincomes`、`taxes`、财务凭证/成本分录表 | 应收应付、收付款、发票、凭证与核销 |
| `approval` | 审批实例/任务表（未来新增），**不拥有业务单据表** | 只编排审批状态与调用各模块公开命令 |

### 3.2 写入规则

1. **单写者原则**：每张表只有一个 owning module 可以执行 INSERT/UPDATE/DELETE；其他模块只能通过该模块公开的命令接口或只读查询视图访问。
2. **跨模块同步编排**：同进程内通过带 `tx` 的命令服务组合，例如销售出库事务：`sales.confirmSale` 调 `stock.outbound(tx)`、调 `finance.postCost(tx)`；任何被调模块不得自行提交或吞掉异常。
3. **跨模块读取**：允许 owning module 提供租户隔离的只读查询/聚合接口（如 `finance.inventoryValue` 读取库存余额）；报表不得绕过契约直接 join 其他模块的写表。
4. **通用 CRUD 边界**：通用路由只服务简单主数据；凡涉及库存、金额、审核、单据状态机的表继续加入 `GENERIC_*_DENIED` 或迁移到专用命令。
5. **事务与幂等**：跨模块命令必须接受幂等键或来源单据编号；重复提交由 owning module 的幂等检查拦截，不允许“先写流水再补单据状态”的半提交。
6. **越界债务登记**：当前 `approval.ts` 直接 UPDATE 业务表、各单据模块直接写 `products.stock` 的路径登记为存量债务，按模块切片迁移到 owning module 命令；迁移完成前不得新增类似越界写入，架构不变量测试与 CRUD 拒绝清单同步加严。

### 3.3 与现有完整性内核（BIK）的关系

- BIK 继续负责“不变量检查、策略执行、凭证/账实一致性证据”，不成为第二套库存写入逻辑；
- 库存内核负责数量正确性与并发安全；财务模块消费库存流水/成本结果生成凭证；
- `approval` 的重构方向：审批动作只改变审批状态并调用目标单据 owning module 的 `approve/reject` 命令，业务联动（库存回补、成本落地、财务冲减）全部在目标模块命令内部完成。

## 4. 迁移路线（分阶段，先评审后执行）

| 阶段 | 内容 | 退出标准 | 本 ADR 是否授权立即执行 |
| --- | --- | --- | --- |
| P0（本 ADR） | 架构评审与口径确认 | 研发负责人 PASS；确定是否采用 `inventory_balances` 投影与租户级成本法 | 是（文档完成） |
| P1 基础表与兼容层 | 迁移 `004_multi_warehouse`：建 `warehouses`、`inventory_balances`，为每租户建默认仓；`inventories` 加 `warehouse_id`（先可空→回填默认仓→NOT NULL）；回填现有 `products.stock` 到默认仓余额 | 隔离库迁移验证通过；旧报表读 `products.stock` 与余额汇总 100% 一致；回滚脚本可恢复 | 否，需单独迁移授权与评审 |
| P2 写入内核化 | 所有入库/出库/退货/调拨改走 `stock.*` 命令；冻结直接写 `products.stock`/`inventories` 的新代码；并发超卖/调拨/负库存测试通过 | 全量回归 + 并发用例通过；静态扫描无绕过内核的库存写入 | 否，另立切片 |
| P3 单据与审批边界迁移 | 采购、销售、退货、审批按 owning module 命令重构；审批不再直接 UPDATE 业务表 | 越界写清单清零或登记为只减不增棘轮 | 否，另立切片 |
| P4 可选增强 | 跨仓调拨单界面/审批、批次与按仓成本、负库存策略 | 对应 ADR 与业务验收 | 否 |

**不实施范围（本轮明确不做）**：不执行 004 迁移、不改 `products.stock` 现有生产数据、不切换成本法、不开放负库存、不改生产服务或生产库。

## 5. 验收标准（未来 004 与内核切片）

1. **数据一致性**：迁移后每个租户存在且仅存在一个默认仓；所有非空 `inventories.warehouse_id` 属于同租户有效仓库；`products.stock = SUM(inventory_balances.quantity)`。
2. **隔离性**：对 `warehouses`/`inventory_balances`/`inventories` 的读写全部带 `tenant_id`；跨租户仓库引用返回 400/404；架构静态租户不变量通过。
3. **并发性**：并发销售出库不超卖；并发调拨守恒且无死锁；重复业务提交幂等；事务失败时余额、流水、单据状态、`products.stock` 全部回滚一致。
4. **兼容性**：旧报表与旧接口在过渡期读取 `products.stock` 结果不变；无 `warehouse_id` 的历史单据可按默认仓解释且审计可追溯。
5. **边界性**：模块所有权检查与 CRUD 拒绝清单生效；新增库存写入必须经过 `stock.*` 命令。
6. **证据性**：迁移脚本、回滚脚本、隔离库测试、全量回归、Git 提交与文档记录齐全；未获授权不触碰生产库。

## 6. 待评审问题

1. 是否接受用 `inventory_balances` 余额投影作为并发扣减锚点，还是仅用流水聚合 + 应用层锁（后者在并发和性能上更弱，推荐前者）。
2. 多仓成本法是否长期保持租户级移动加权，或规划按仓成本（会改变财务存货计价与凭证）。
3. 默认仓解析策略：单据必须显式传 `warehouse_id`（推荐），还是允许缺省自动落到默认仓并写审计备注。
4. 负库存是否需要租户级策略开关；若需要，首批放开哪些业务类型。
5. 模块所有权治理采用“架构不变量测试 + 代码评审”还是进一步引入静态依赖检查/表级写权限约束。