/**
 * 数据库迁移（版本化）。
 *
 * 历史实现是「全量 CREATE TABLE IF NOT EXISTS + ALTER + DATA_FIXES」的幂等脚本，
 * 没有版本号、没有回滚：升级已上线客户库时无法知道对方在哪个版本，多实例并发启动
 * 还会并发 DDL，DATA_FIXES 重跑可能污染数据。
 *
 * 现在改为 schema_migrations 版本表：
 *   - 每个迁移在独立事务内执行，成功后才写入版本记录（原子）
 *   - 已应用版本的 checksum 与代码不一致时直接报错，防止代码/库漂移
 *   - 存量库（业务表已存在但版本表为空）自动标定 000_baseline，不重复执行
 *
 * 运行：
 *   npm run db:migrate              # 执行未应用的迁移
 *   npm run db:migrate:dry          # 只打印计划，不执行
 *   npm run db:migrate -- --baseline-only   # 仅把存量库标定为基线
 */
'use strict';

const crypto = require('crypto');
const { Pool } = require('pg');

const TABLES = require('./tables');

const BASELINE_VERSION = '000_baseline';

/* ============================================================
   迁移内容
   ============================================================ */

/** 列级修正：只调整默认值/约束，不重建表 */
const ALTERS = [
  `ALTER TABLE "salesreturns" ALTER COLUMN "financeStatus" SET DEFAULT 'pending'`,
  `ALTER TABLE "salesreturns" ALTER COLUMN "status" SET DEFAULT 'pending'`,
  // 2026-11-19：客户账期（账龄按到期日计算）与核销流水表
  `ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "creditDays" INTEGER DEFAULT 30`,
  `CREATE TABLE IF NOT EXISTS "receivablesettlements" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "createdBy" VARCHAR(64),
    "sale" VARCHAR(64),
    "amount" NUMERIC(18,4) DEFAULT 0,
    "note" VARCHAR(512),
    "date" TIMESTAMPTZ,
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,
  // 2026-11-21：供应商自动编号
  `ALTER TABLE "suppliers" ADD COLUMN IF NOT EXISTS "code" VARCHAR(64) DEFAULT ''`,
  // 2026-11-25：商品图片使用 TOS 对象 key，客户端预览时再换取短期签名 URL
  `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "image" VARCHAR(1024)`,
];

/** 幂等序列：供应商编号发号器 */
const SEQUENCES = [`CREATE SEQUENCE IF NOT EXISTS "suppliers_code_seq"`];

/**
 * 幂等数据修复：消除 products.barcode 历史重复，为唯一索引铺路。
 * 每组重复条码保留 created 最新的一条，其余行 barcode 置空（不删行，保留历史单据引用）。
 */
const DATA_FIXES = [
  {
    label: '商品条码去重',
    sql: `WITH dups AS (
     SELECT "_id", ROW_NUMBER() OVER (PARTITION BY "barcode" ORDER BY "created" DESC) AS rn
     FROM "products"
     WHERE "removed" = false AND "barcode" IS NOT NULL AND "barcode" <> ''
   )
   UPDATE "products" p SET "barcode" = NULL, "updated" = now()
   FROM dups d
   WHERE p."_id" = d."_id" AND d.rn > 1`,
  },
  {
    label: '供应商编号回填',
    sql: `WITH base AS (
     SELECT COALESCE(MAX(substring("code" from '([0-9]+)$')::int), 0) AS m
     FROM "suppliers" WHERE "code" ~ '^GYS[0-9]+$'
   ), ordered AS (
     SELECT "_id", ROW_NUMBER() OVER (ORDER BY "created" NULLS FIRST, "_id") AS rn
     FROM "suppliers" WHERE "code" IS NULL OR "code" = ''
   )
   UPDATE "suppliers" s
   SET "code" = 'GYS' || lpad((base.m + ordered.rn)::text, 4, '0'), "updated" = now()
   FROM ordered, base
   WHERE s."_id" = ordered."_id"`,
  },
  {
    label: '供应商编号序列对齐',
    sql: `SELECT setval(
     'suppliers_code_seq',
     GREATEST(
       COALESCE((SELECT MAX(substring("code" from '([0-9]+)$')::int)
                 FROM "suppliers" WHERE "code" ~ '^GYS[0-9]+$'), 0),
       0
     ) + 1,
     false
   )`,
  },
];

/** 基线索引（不含单据号唯一索引，后者在 001 单独执行） */
const BASELINE_INDEXES = [
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_adminpasswords_user" ON "adminpasswords" ("user")`,
  // 2026-11-20：条码唯一性从应用层上收到 DB 唯一约束，根治并发重码
  // （先 DROP 旧的普通索引，再建部分唯一索引：软删/空条码不参与唯一性）
  `DROP INDEX IF EXISTS "idx_products_barcode"`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_products_barcode" ON "products" ("barcode") WHERE "removed" = false AND "barcode" IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS "idx_inventories_source" ON "inventories" ("sourceType", "sourceId")`,
  `CREATE INDEX IF NOT EXISTS "idx_inventories_product_date" ON "inventories" ("product", "date" DESC)`,
  `CREATE INDEX IF NOT EXISTS "idx_sales_client" ON "sales" ("client")`,
  `CREATE INDEX IF NOT EXISTS "idx_payments_sale" ON "payments" ("sale")`,
  `CREATE INDEX IF NOT EXISTS "idx_payments_invoice" ON "payments" ("invoice")`,
  `CREATE INDEX IF NOT EXISTS "idx_paymentouts_purchase" ON "paymentouts" ("purchase")`,
  `CREATE INDEX IF NOT EXISTS "idx_receivablesettlements_sale" ON "receivablesettlements" ("sale", "created" DESC)`,
  // 2026-11-21：供应商自动编号唯一性（软删与空编号不参与）
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_suppliers_code" ON "suppliers" ("code") WHERE "removed" = false AND "code" <> ''`,
];

/** 基线 SQL 汇总（顺序即执行顺序：建表 → 列 → 序列 → 数据修复 → 索引） */
const BASELINE_SQLS = [
  ...Object.values(TABLES),
  ...ALTERS,
  ...SEQUENCES,
  ...DATA_FIXES.map((f) => f.sql),
  ...BASELINE_INDEXES,
];

/**
 * 迁移列表：按数组顺序执行，version 全局唯一且不可修改已应用版本的 SQL。
 * 新增迁移只在末尾追加，不要改动历史条目（会触发 checksum 校验失败）。
 */
const MIGRATIONS = [
  {
    version: BASELINE_VERSION,
    label: 'baseline: 建表 + 列修正 + 序列 + 数据修复 + 索引',
    sqls: BASELINE_SQLS,
  },
  {
    version: '001_order_number_unique',
    label: 'sales/purchases 单据号部分唯一索引（存量有重号则告警跳过）',
    sqls: [
      `DO $$
       BEGIN
         IF EXISTS (SELECT 1 FROM "sales" WHERE "removed" = false GROUP BY "number" HAVING COUNT(*) > 1) THEN
           RAISE WARNING 'sales.number has duplicates, skip uq_sales_number';
         ELSE
           EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS "uq_sales_number" ON "sales" ("number") WHERE "removed" = false';
         END IF;
       END $$`,
      `DO $$
       BEGIN
         IF EXISTS (SELECT 1 FROM "purchases" WHERE "removed" = false GROUP BY "number" HAVING COUNT(*) > 1) THEN
           RAISE WARNING 'purchases.number has duplicates, skip uq_purchases_number';
         ELSE
           EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS "uq_purchases_number" ON "purchases" ("number") WHERE "removed" = false';
         END IF;
       END $$`,
    ],
  },
  {
    version: '002_tenant_isolation',
    label: '核心业务表 tenant_id 列 + 索引（多租户地基）',
    sqls: [
      `ALTER TABLE "admins" ADD COLUMN IF NOT EXISTS "tenant_id" VARCHAR(64) NOT NULL DEFAULT 'default'`,
      ...[
        'clients', 'suppliers', 'supplierprices', 'paymentmodes', 'taxes', 'pricechanges',
        'expenses', 'otherincomes', 'products', 'inventories', 'invoices', 'payments',
        'paymentouts', 'quotes', 'purchases', 'purchasereturns', 'sales', 'salesreturns',
        'opportunities', 'opportunitynotes',
      ].map(
        (t) =>
          `ALTER TABLE "${t}" ADD COLUMN IF NOT EXISTS "tenant_id" VARCHAR(64) NOT NULL DEFAULT 'default'`
      ),
      `CREATE INDEX IF NOT EXISTS "idx_sales_tenant" ON "sales" ("tenant_id", "date" DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_purchases_tenant" ON "purchases" ("tenant_id", "date" DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_products_tenant" ON "products" ("tenant_id", "barcode")`,
      `CREATE INDEX IF NOT EXISTS "idx_inventories_tenant" ON "inventories" ("tenant_id", "product", "date" DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_payments_tenant" ON "payments" ("tenant_id", "sale")`,
    ],
  },
  {
    version: '003_receivablesettlements_tenant',
    label: '核销流水表 tenant_id 列 + 索引（补齐 002 遗漏）',
    sqls: [
      `CREATE TABLE IF NOT EXISTS "receivablesettlements" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "removed" BOOLEAN DEFAULT false,
        "createdBy" VARCHAR(64),
        "sale" VARCHAR(64),
        "amount" NUMERIC(18,4) DEFAULT 0,
        "note" VARCHAR(512),
        "date" TIMESTAMPTZ,
        "updated" TIMESTAMPTZ,
        "created" TIMESTAMPTZ
      )`,
      `ALTER TABLE "receivablesettlements" ADD COLUMN IF NOT EXISTS "tenant_id" VARCHAR(64) NOT NULL DEFAULT 'default'`,
      `CREATE INDEX IF NOT EXISTS "idx_receivablesettlements_tenant" ON "receivablesettlements" ("tenant_id", "sale", "created" DESC)`,
    ],
  },
  {
    version: '004_multi_currency',
    label: '业务单据币种与汇率列（multi-currency 地基）',
    sqls: [
      // 四张核心业务单据表增加币种与汇率（tenant_id 已在 002 落地）
      `ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "currency" VARCHAR(8) DEFAULT 'CNY'`,
      `ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "exchangeRate" NUMERIC(18,6) DEFAULT 1`,
      `ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "currency" VARCHAR(8) DEFAULT 'CNY'`,
      `ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "exchangeRate" NUMERIC(18,6) DEFAULT 1`,
      `ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "currency" VARCHAR(8) DEFAULT 'CNY'`,
      `ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "exchangeRate" NUMERIC(18,6) DEFAULT 1`,
      `ALTER TABLE "paymentouts" ADD COLUMN IF NOT EXISTS "currency" VARCHAR(8) DEFAULT 'CNY'`,
      `ALTER TABLE "paymentouts" ADD COLUMN IF NOT EXISTS "exchangeRate" NUMERIC(18,6) DEFAULT 1`,
    ],
  },
  {
    version: '005_multi_warehouse',
    label: '多仓地基：warehouses 表 + inventories.warehouse + products.defaultWarehouse',
    sqls: [
      // 仓库表（含 tenant_id；每租户默认仓回填）
      `CREATE TABLE IF NOT EXISTS "warehouses" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "removed" BOOLEAN DEFAULT false,
        "tenant_id" VARCHAR(64) NOT NULL DEFAULT 'default',
        "name" VARCHAR(512),
        "code" VARCHAR(64),
        "isDefault" BOOLEAN DEFAULT false,
        "createdBy" VARCHAR(64),
        "updated" TIMESTAMPTZ,
        "created" TIMESTAMPTZ
      )`,
      `INSERT INTO "warehouses" ("_id","tenant_id","name","isDefault","created","updated")
       SELECT 'wh_default_' || t.tenant_id, t.tenant_id, '默认仓库', true, now(), now()
       FROM (SELECT DISTINCT tenant_id FROM "products" WHERE tenant_id IS NOT NULL AND tenant_id <> '') t
       ON CONFLICT ("_id") DO NOTHING`,
      `INSERT INTO "warehouses" ("_id","tenant_id","name","isDefault","created","updated")
       VALUES ('wh_default_default','default','默认仓库',true,now(),now())
       ON CONFLICT ("_id") DO NOTHING`,
      // 库存流水带仓维度（缺省 'default'，保持默认仓旧行为）
      `ALTER TABLE "inventories" ADD COLUMN IF NOT EXISTS "warehouse" VARCHAR(64) NOT NULL DEFAULT 'default'`,
      `CREATE INDEX IF NOT EXISTS "idx_inventories_warehouse"
       ON "inventories" ("tenant_id","product","warehouse","date" DESC)`,
      // 商品默认仓（兼容回填：存量库存一律视为默认仓）
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "defaultWarehouse" VARCHAR(64) NOT NULL DEFAULT 'default'`,
      `UPDATE "products" SET "defaultWarehouse" = 'default' WHERE "defaultWarehouse" IS NULL OR "defaultWarehouse" = ''`,
      `UPDATE "inventories" SET "warehouse" = 'default' WHERE "warehouse" IS NULL OR "warehouse" = ''`,
    ],
  },
  {
    version: '006_allocation_reservations',
    label: '库存预留/分配模型（CAP-GAP-001 allocation.allocate）',
    sqls: [
      // 预留表：硬/软预留、TTL、批次；出库消耗、取消释放
      `CREATE TABLE IF NOT EXISTS "reservations" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "removed" BOOLEAN DEFAULT false,
        "tenant_id" VARCHAR(64) NOT NULL DEFAULT 'default',
        "product" VARCHAR(64),
        "warehouse" VARCHAR(64) NOT NULL DEFAULT 'default',
        "quantity" NUMERIC(18,4) NOT NULL DEFAULT 0,
        "type" VARCHAR(16) NOT NULL DEFAULT 'soft',
        "batch" VARCHAR(64),
        "expiresAt" TIMESTAMPTZ,
        "sourceType" VARCHAR(64),
        "sourceId" VARCHAR(64),
        "note" TEXT,
        "createdBy" VARCHAR(64),
        "updated" TIMESTAMPTZ,
        "created" TIMESTAMPTZ
      )`,
      `CREATE INDEX IF NOT EXISTS "idx_reservations_tenant"
       ON "reservations" ("tenant_id", "product", "warehouse", "expiresAt")`,
    ],
  },
  {
    version: '007_batch_fefo',
    label: '库存批次效期（CAP-GAP-004 allocation.pick_fefo）',
    sqls: [
      // 库存流水行级批次与效期：FEFO 按效期优先拣货，禁止过期批次出库
      `ALTER TABLE "inventories" ADD COLUMN IF NOT EXISTS "batch" VARCHAR(64)`,
      `ALTER TABLE "inventories" ADD COLUMN IF NOT EXISTS "expiryDate" TIMESTAMPTZ`,
      `CREATE INDEX IF NOT EXISTS "idx_inventories_fefo"
       ON "inventories" ("tenant_id", "product", "warehouse", "expiryDate")`,
    ],
  },
  {
    version: '008_batch_fifo_cost',
    label: '库存批次成本表 + FIFO 批次拣货（CAP-GAP-005 allocation.pick_fifo）',
    sqls: [
      // 入库批次成本表：记录每批次的入库成本快照（出库按 FIFO 扣减批次时结转成本）
      `CREATE TABLE IF NOT EXISTS "batchcosts" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "removed" BOOLEAN DEFAULT false,
        "tenant_id" VARCHAR(64) NOT NULL DEFAULT 'default',
        "product" VARCHAR(64),
        "warehouse" VARCHAR(64) NOT NULL DEFAULT 'default',
        "batch" VARCHAR(64),
        "unitCost" NUMERIC(18,4) NOT NULL DEFAULT 0,
        "quantity" NUMERIC(18,4) NOT NULL DEFAULT 0,
        "remaining" NUMERIC(18,4) NOT NULL DEFAULT 0,
        "sourceType" VARCHAR(64),
        "sourceId" VARCHAR(64),
        "date" TIMESTAMPTZ,
        "createdBy" VARCHAR(64),
        "updated" TIMESTAMPTZ,
        "created" TIMESTAMPTZ
      )`,
      `CREATE INDEX IF NOT EXISTS "idx_batchcosts_fifo"
       ON "batchcosts" ("tenant_id", "product", "warehouse", "date")`,
    ],
  },
  {
    version: '009_reservation_audit',
    label: '预留释放审计表（CAP-GAP-007 allocation.release_expired）',
    sqls: [
      // 预留释放审计：过期自动释放 / 手动取消均留痕
      `CREATE TABLE IF NOT EXISTS "reservationaudits" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "removed" BOOLEAN DEFAULT false,
        "tenant_id" VARCHAR(64) NOT NULL DEFAULT 'default',
        "reservation" VARCHAR(64),
        "type" VARCHAR(16) NOT NULL DEFAULT 'expired',
        "quantity" NUMERIC(18,4) NOT NULL DEFAULT 0,
        "reason" TEXT,
        "releasedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "releasedBy" VARCHAR(64),
        "updated" TIMESTAMPTZ,
        "created" TIMESTAMPTZ
      )`,
      `CREATE INDEX IF NOT EXISTS "idx_reservationaudits_tenant"
       ON "reservationaudits" ("tenant_id", "releasedAt" DESC)`,
    ],
  },
  {
    version: '010_credit_limit',
    label: '客户信用额度（CAP-GAP-011 crm.verify_credit）',
    sqls: [
      // 客户主数据信用额度（0/NULL 视为不限额，兼容存量）
      `ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "creditLimit" NUMERIC(18,4) DEFAULT 0`,
      `UPDATE "clients" SET "creditLimit" = 0 WHERE "creditLimit" IS NULL`,
    ],
  },
  {
    version: '011_supplier_invoice',
    label: '供应商发票与三单匹配（CAP-GAP-012 finance.match_bill）',
    sqls: [
      // 供应商发票模型：三单匹配（采购订单/收货单/发票）输入，容差校验后生成应付或差异挂起
      `CREATE TABLE IF NOT EXISTS "supplierinvoices" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "removed" BOOLEAN DEFAULT false,
        "tenant_id" VARCHAR(64) NOT NULL DEFAULT 'default',
        "supplier" VARCHAR(64),
        "purchase" VARCHAR(64),
        "number" VARCHAR(64),
        "items" JSONB NOT NULL DEFAULT '[]',
        "totalAmount" NUMERIC(18,4) NOT NULL DEFAULT 0,
        "currency" VARCHAR(8),
        "exchangeRate" NUMERIC(18,6) DEFAULT 1,
        "status" VARCHAR(16) NOT NULL DEFAULT 'pending',
        "matchResult" JSONB,
        "payableId" VARCHAR(64),
        "date" TIMESTAMPTZ,
        "createdBy" VARCHAR(64),
        "updated" TIMESTAMPTZ,
        "created" TIMESTAMPTZ
      )`,
      `CREATE INDEX IF NOT EXISTS "idx_supplierinvoices_tenant"
       ON "supplierinvoices" ("tenant_id", "status", "date" DESC)`,
    ],
  },
  {
    version: '012_purchase_lead_time',
    label: '采购提前期守卫（CAP-GAP-016 purchase.check_lead_time）',
    sqls: [
      // 采购单期望到货日与提前期（0/NULL 不守卫，兼容存量）
      `ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "expectedDate" TIMESTAMPTZ`,
      `ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "leadDays" INTEGER DEFAULT 0`,
      `UPDATE "purchases" SET "leadDays" = 0 WHERE "leadDays" IS NULL`,
      // 提前收货拒绝审计：记录被守卫拦截的收货尝试
      `CREATE TABLE IF NOT EXISTS "purchaseleadaudits" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "removed" BOOLEAN DEFAULT false,
        "tenant_id" VARCHAR(64) NOT NULL DEFAULT 'default',
        "purchase" VARCHAR(64),
        "expectedDate" TIMESTAMPTZ,
        "leadDays" INTEGER,
        "rejectedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "reason" TEXT,
        "createdBy" VARCHAR(64),
        "updated" TIMESTAMPTZ,
        "created" TIMESTAMPTZ
      )`,
      `CREATE INDEX IF NOT EXISTS "idx_purchaseleadaudits_tenant"
       ON "purchaseleadaudits" ("tenant_id", "rejectedAt" DESC)`,
    ],
  },
  {
    version: '013_ncr',
    label: '不合格品评审 NCR（CAP-GAP-018 quality.handle_ncr）',
    sqls: [
      // NCR 单据：不合格品评审/让步接收/退供应商/库存冻结处置
      `CREATE TABLE IF NOT EXISTS "ncls" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "removed" BOOLEAN DEFAULT false,
        "tenant_id" VARCHAR(64) NOT NULL DEFAULT 'default',
        "number" VARCHAR(64),
        "purchase" VARCHAR(64),
        "supplier" VARCHAR(64),
        "product" VARCHAR(64),
        "batch" VARCHAR(64),
        "quantity" NUMERIC(18,4) NOT NULL DEFAULT 0,
        "defectReason" TEXT,
        "disposition" VARCHAR(16) NOT NULL DEFAULT 'pending',
        "status" VARCHAR(16) NOT NULL DEFAULT 'open',
        "reviewNote" TEXT,
        "reviewer" VARCHAR(64),
        "reviewedAt" TIMESTAMPTZ,
        "date" TIMESTAMPTZ,
        "createdBy" VARCHAR(64),
        "updated" TIMESTAMPTZ,
        "created" TIMESTAMPTZ
      )`,
      `CREATE INDEX IF NOT EXISTS "idx_ncls_tenant"
       ON "ncls" ("tenant_id", "status", "date" DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_ncls_supplier"
       ON "ncls" ("tenant_id", "supplier", "disposition")`,
    ],
  },
  {
    version: '014_quality_inspect',
    label: '来料检验 IQC（CAP-GAP-019 quality.inspect）',
    sqls: [
      // 来料检验单：检验项目 + 状态机（pending → passed/failed/conditionally_accepted）
      `CREATE TABLE IF NOT EXISTS "inspections" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "removed" BOOLEAN DEFAULT false,
        "tenant_id" VARCHAR(64) NOT NULL DEFAULT 'default',
        "purchase" VARCHAR(64),
        "supplier" VARCHAR(64),
        "product" VARCHAR(64),
        "batch" VARCHAR(64),
        "quantity" NUMERIC(18,4) NOT NULL DEFAULT 0,
        "items" JSONB NOT NULL DEFAULT '[]',
        "status" VARCHAR(16) NOT NULL DEFAULT 'pending',
        "conclusion" TEXT,
        "inspector" VARCHAR(64),
        "inspectedAt" TIMESTAMPTZ,
        "date" TIMESTAMPTZ,
        "createdBy" VARCHAR(64),
        "updated" TIMESTAMPTZ,
        "created" TIMESTAMPTZ
      )`,
      `CREATE INDEX IF NOT EXISTS "idx_inspections_tenant"
       ON "inspections" ("tenant_id", "status", "date" DESC)`,
      // QC 待检库存：收货入库默认待检（pending），检验通过转可用（passed），拒收（failed）
      `ALTER TABLE "inventories" ADD COLUMN IF NOT EXISTS "qcStatus" VARCHAR(16) DEFAULT 'passed'`,
      `UPDATE "inventories" SET "qcStatus" = 'passed' WHERE "qcStatus" IS NULL`,
    ],
  },
  {
    version: '015_credit_note',
    label: '贷项凭证（CAP-GAP-020 returns.credit_note）',
    sqls: [
      // 贷项凭证：退货财务确认时按原销售行项目精确反冲收入、销项税与成本
      `CREATE TABLE IF NOT EXISTS "creditnotes" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "removed" BOOLEAN DEFAULT false,
        "tenant_id" VARCHAR(64) NOT NULL DEFAULT 'default',
        "number" VARCHAR(64),
        "sale" VARCHAR(64),
        "return" VARCHAR(64),
        "client" VARCHAR(64),
        "items" JSONB NOT NULL DEFAULT '[]',
        "totalAmount" NUMERIC(18,4) NOT NULL DEFAULT 0,
        "taxAmount" NUMERIC(18,4) NOT NULL DEFAULT 0,
        "costAmount" NUMERIC(18,4) NOT NULL DEFAULT 0,
        "status" VARCHAR(16) NOT NULL DEFAULT 'issued',
        "date" TIMESTAMPTZ,
        "createdBy" VARCHAR(64),
        "updated" TIMESTAMPTZ,
        "created" TIMESTAMPTZ
      )`,
      `CREATE INDEX IF NOT EXISTS "idx_creditnotes_tenant"
       ON "creditnotes" ("tenant_id", "status", "date" DESC)`,
    ],
  },
  {
    version: '016_credit_terms',
    label: '客户账期与信用审批（CAP-GAP-023 sales.check_credit）',
    sqls: [
      // 销售应收到期日：按客户账期（clients.creditDays）计算
      `ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "dueDate" TIMESTAMPTZ`,
      // 信用超限审批记录：特批通过留痕（审批入口）
      `CREATE TABLE IF NOT EXISTS "creditapprovals" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "removed" BOOLEAN DEFAULT false,
        "tenant_id" VARCHAR(64) NOT NULL DEFAULT 'default',
        "sale" VARCHAR(64),
        "client" VARCHAR(64),
        "amount" NUMERIC(18,4) NOT NULL DEFAULT 0,
        "usedAmount" NUMERIC(18,4) NOT NULL DEFAULT 0,
        "creditLimit" NUMERIC(18,4) NOT NULL DEFAULT 0,
        "reason" TEXT,
        "status" VARCHAR(16) NOT NULL DEFAULT 'approved',
        "approver" VARCHAR(64),
        "approvedAt" TIMESTAMPTZ,
        "createdBy" VARCHAR(64),
        "updated" TIMESTAMPTZ,
        "created" TIMESTAMPTZ
      )`,
      `CREATE INDEX IF NOT EXISTS "idx_creditapprovals_tenant"
       ON "creditapprovals" ("tenant_id", "status", "created" DESC)`,
    ],
  },
  {
    version: '017_batch_priority',
    label: '批次优先级与状态（CAP-GAP-003 allocation.pick_by_batch_priority）',
    sqls: [
      // 批次优先级（数值越大越优先）与批次状态（available 可用 / blocked 冻结 / superseded 作废）
      `ALTER TABLE "inventories" ADD COLUMN IF NOT EXISTS "priority" INTEGER DEFAULT 0`,
      `ALTER TABLE "inventories" ADD COLUMN IF NOT EXISTS "batchStatus" VARCHAR(16) DEFAULT 'available'`,
      `UPDATE "inventories" SET "batchStatus" = 'available' WHERE "batchStatus" IS NULL`,
      `CREATE INDEX IF NOT EXISTS "idx_inventories_batch_priority"
       ON "inventories" ("tenant_id", "product", "warehouse", "priority" DESC, "batchStatus")`,
    ],
  },
  {
    version: '018_demand_priority',
    label: '需求优先级与分配决策（CAP-GAP-006 allocation.prioritize_demand）',
    sqls: [
      // 销售需求优先级（数值大优先），库存分配按优先级排序
      `ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "priority" INTEGER DEFAULT 0`,
      // 分配决策记录：库存按需求优先级分配时逐单记录决策（allocated/partial/skipped）
      `CREATE TABLE IF NOT EXISTS "saleallocations" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "removed" BOOLEAN DEFAULT false,
        "tenant_id" VARCHAR(64) NOT NULL DEFAULT 'default',
        "sale" VARCHAR(64),
        "saleNumber" VARCHAR(64),
        "client" VARCHAR(64),
        "product" VARCHAR(64),
        "warehouse" VARCHAR(64) NOT NULL DEFAULT 'default',
        "quantity" NUMERIC(18,4) NOT NULL DEFAULT 0,
        "priority" INTEGER NOT NULL DEFAULT 0,
        "decision" VARCHAR(16) NOT NULL DEFAULT 'skipped',
        "dueDate" TIMESTAMPTZ,
        "allocatedBy" VARCHAR(64),
        "allocatedAt" TIMESTAMPTZ,
        "created" TIMESTAMPTZ
      )`,
      `CREATE INDEX IF NOT EXISTS "idx_saleallocations_tenant"
       ON "saleallocations" ("tenant_id", "product", "warehouse", "priority" DESC, "allocatedAt" DESC)`,
    ],
  },
  {
    version: '019_min_max_replenish',
    label: '最小最大补货策略（CAP-GAP-013 inventory.min_max_replenish）',
    sqls: [
      // 补货策略：maxStock 目标/上限库存、moq 最小起订量、packSize 包装倍数
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "maxStock" NUMERIC(18,4) DEFAULT 0`,
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "moq" NUMERIC(18,4) DEFAULT 0`,
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "packSize" NUMERIC(18,4) DEFAULT 0`,
    ],
  },
  {
    version: '020_reorder_point',
    label: '重订货点策略（CAP-GAP-015 inventory.reorder_point）',
    sqls: [
      // 重订货点：提前期（天）与安全库存（需求方差缓冲）
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "leadTimeDays" INTEGER DEFAULT 0`,
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "safetyStock" NUMERIC(18,4) DEFAULT 0`,
    ],
  },
  {
    version: '021_purchase_order',
    label: '采购申请/订单拆分与下达（CAP-GAP-017 purchase.create_order）',
    sqls: [
      // 采购订单下达留痕：下达人/下达时间（approved → ordered 下达动作）
      `ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "orderedBy" VARCHAR(64)`,
      `ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "orderedAt" TIMESTAMPTZ`,
    ],
  },
  {
    version: '022_sale_cancel',
    label: '销售作废状态机（CAP-GAP-022 sales.cancel_order）',
    sqls: [
      // 作废留痕：作废人/作废时间/作废原因（统一作废状态机审计链）
      `ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "cancelledBy" VARCHAR(64)`,
      `ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMPTZ`,
      `ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "cancelReason" TEXT`,
    ],
  },
  {
    version: '023_idempotency_keys',
    label: '平台幂等存储：idempotency_keys 租户隔离统一存储（C05 L4 / CON-01）',
    sqls: [
      // 平台横切幂等表：PK(tenant_id,key)，request_hash 判同键异参，response_json 存重放响应，
      // expires_at 控制重放有效期（不永久重放）。tx 内写入，与业务事务同生共死。
      `CREATE TABLE IF NOT EXISTS "idempotency_keys" (
         "tenant_id" VARCHAR(64) NOT NULL,
         "key" VARCHAR(256) NOT NULL,
         "request_hash" VARCHAR(64) NOT NULL,
         "status" VARCHAR(16) NOT NULL DEFAULT 'in_progress',
         "response_json" JSONB,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "expires_at" TIMESTAMPTZ,
         PRIMARY KEY ("tenant_id","key"),
         CONSTRAINT "chk_idem_status" CHECK ("status" IN ('in_progress','done','failed'))
       )`,
      `CREATE INDEX IF NOT EXISTS "idx_idempotency_expires"
         ON "idempotency_keys" ("expires_at")`,
    ],
  },
];

/* ============================================================
   基础设施
   ============================================================ */

function parseUri(uri) {
  if (!uri || (!uri.startsWith('postgres://') && !uri.startsWith('postgresql://'))) return null;
  const u = new URL(uri);
  return {
    host: u.hostname || '127.0.0.1',
    port: Number(u.port) || 5432,
    user: decodeURIComponent(u.username || 'postgres'),
    password: decodeURIComponent(u.password || ''),
    database: (u.pathname || '/lgct_erp').replace(/^\//, '') || 'lgct_erp',
  };
}

// 手动读取 .env（避免额外依赖 dotenv）
function loadEnv() {
  const fs = require('fs');
  try {
    const content = fs.readFileSync('.env', 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    }
  } catch {
    /* no .env */
  }
}

function checksumOf(migration) {
  return crypto.createHash('sha256').update(migration.sqls.join('\n--\n'), 'utf8').digest('hex');
}

async function ensureMigrationsTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS "schema_migrations" (
    "version" VARCHAR(128) NOT NULL PRIMARY KEY,
    "label" VARCHAR(512) NOT NULL DEFAULT '',
    "checksum" VARCHAR(64) NOT NULL DEFAULT '',
    "applied_at" TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
}

async function appliedVersions(pool) {
  const res = await pool.query(`SELECT "version", "checksum" FROM "schema_migrations"`);
  return new Map(res.rows.map((r) => [r.version, r.checksum]));
}

/** 存量库判定：业务表已存在但版本表为空 → 需要标定基线 */
async function hasBusinessTables(pool) {
  const res = await pool.query(`SELECT to_regclass('public."sales"') IS NOT NULL AS ok`);
  return res.rows[0].ok === true;
}

async function markBaseline(pool, migration, dryRun) {
  const sum = checksumOf(migration);
  if (dryRun) {
    console.log(`[dry-run] 将把存量库标定为 ${migration.version}`);
    return;
  }
  await pool.query(
    `INSERT INTO "schema_migrations" ("version","label","checksum")
     VALUES ($1,$2,$3) ON CONFLICT ("version") DO NOTHING`,
    [migration.version, migration.label, sum]
  );
  console.log(`  ✓ 存量库已标定基线：${migration.version}`);
}

async function runMigration(pool, migration, dryRun) {
  const sum = checksumOf(migration);
  if (dryRun) {
    console.log(`[dry-run] 将执行 ${migration.version}（${migration.sqls.length} 条语句）`);
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const sql of migration.sqls) {
      await client.query(sql);
    }
    await client.query(
      `INSERT INTO "schema_migrations" ("version","label","checksum")
       VALUES ($1,$2,$3)`,
      [migration.version, migration.label, sum]
    );
    await client.query('COMMIT');
    console.log(`  ✓ 已应用 ${migration.version}（${migration.sqls.length} 条语句）`);
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    client.release();
  }
}

async function main() {
  loadEnv();
  const dryRun = process.argv.includes('--dry-run');
  const baselineOnly = process.argv.includes('--baseline-only');

  const parsed = parseUri(process.env.DATABASE);
  // 云端 PostgreSQL（如 Neon）要求 SSL：连接串带 sslmode 时启用
  const ssl = /[?&]sslmode=(require|prefer|verify-ca|verify-full)/i.test(process.env.DATABASE || '')
    ? { rejectUnauthorized: false }
    : undefined;
  const pool = new Pool({
    ...(parsed || {
      host: '127.0.0.1',
      port: 5432,
      user: 'postgres',
      password: 'postgres',
      database: 'lgct_erp',
    }),
    ...(ssl ? { ssl } : {}),
  });

  try {
    if (dryRun) {
      console.log('[dry-run] 迁移计划：');
      for (const m of MIGRATIONS) {
        console.log(`  - ${m.version}  ${m.label}`);
      }
      console.log('dry-run 完成（未实际执行）');
      return;
    }

    await ensureMigrationsTable(pool);
    const applied = await appliedVersions(pool);

    // checksum 校验：已应用版本的内容变了就停，避免「代码以为改了、库里没改」
    for (const m of MIGRATIONS) {
      const recorded = applied.get(m.version);
      if (recorded && recorded !== checksumOf(m)) {
        throw new Error(
          `迁移 ${m.version} 的 checksum 与数据库记录不一致：已应用版本不可修改（请新增迁移而不是改历史）`
        );
      }
    }

    const existing = await hasBusinessTables(pool);
    const baselineRecorded = applied.has(BASELINE_VERSION);

    if (baselineOnly) {
      if (baselineRecorded) {
        console.log(`基线已存在（${BASELINE_VERSION}），无需标定`);
      } else if (existing) {
        await markBaseline(pool, MIGRATIONS[0], false);
      } else {
        console.log('未检测到业务表，属新库：请直接运行 npm run db:migrate');
      }
      return;
    }

    let appliedCount = 0;
    let skipped = 0;

    for (const m of MIGRATIONS) {
      if (applied.has(m.version)) {
        skipped++;
        continue;
      }
      // 存量库首次升级：业务表已在，基线不重复执行，只补记录
      if (m.version === BASELINE_VERSION && existing && !baselineRecorded) {
        await markBaseline(pool, m, false);
        skipped++;
        continue;
      }
      await runMigration(pool, m, false);
      appliedCount++;
    }

    console.log(`\n✓ 完成：新应用 ${appliedCount} 个迁移，跳过 ${skipped} 个（含基线）`);
  } finally {
    await pool.end();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('迁移失败:', err && err.message ? err.message : err);
    process.exit(1);
  });
