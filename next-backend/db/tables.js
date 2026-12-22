/**
 * 表结构定义（CommonJS，供 db/migrate.js 使用）。
 * 表名与旧版 mongoose-pg 的 COLLECTION_MAP 保持一致，字段类型对齐旧 columnType：
 *   String -> VARCHAR(512) / TEXT（note/description 等）
 *   Number -> NUMERIC(18,4)
 *   Boolean -> BOOLEAN
 *   Date -> TIMESTAMPTZ
 *   ObjectId -> VARCHAR(64)
 *   数组/子文档 -> JSONB
 */
'use strict';

module.exports = {
  admins: `CREATE TABLE IF NOT EXISTS "admins" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "enabled" BOOLEAN DEFAULT false,
    "email" VARCHAR(512),
    "name" VARCHAR(512),
    "surname" VARCHAR(512),
    "photo" VARCHAR(512),
    "created" TIMESTAMPTZ,
    "role" VARCHAR(512) DEFAULT 'owner',
    "permissions" JSONB DEFAULT '[]',
    "permissionMode" VARCHAR(512)
  )`,

  adminpasswords: `CREATE TABLE IF NOT EXISTS "adminpasswords" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "user" VARCHAR(64),
    "password" VARCHAR(512),
    "salt" VARCHAR(512),
    "emailToken" VARCHAR(512),
    "resetToken" VARCHAR(512),
    "emailVerified" BOOLEAN DEFAULT false,
    "authType" VARCHAR(512) DEFAULT 'email',
    "loggedSessions" JSONB DEFAULT '[]'
  )`,

  counters: `CREATE TABLE IF NOT EXISTS "counters" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "seq" NUMERIC(18,4) DEFAULT 0
  )`,

  settings: `CREATE TABLE IF NOT EXISTS "settings" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "enabled" BOOLEAN DEFAULT true,
    "settingCategory" VARCHAR(512),
    "settingKey" VARCHAR(512),
    "settingValue" JSONB,
    "valueType" VARCHAR(512) DEFAULT 'String',
    "isPrivate" BOOLEAN DEFAULT false,
    "isCoreSetting" BOOLEAN DEFAULT false
  )`,

  upload: `CREATE TABLE IF NOT EXISTS "upload" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "enabled" BOOLEAN DEFAULT true,
    "modelName" VARCHAR(512),
    "fieldId" VARCHAR(512),
    "fileName" VARCHAR(512),
    "fileType" VARCHAR(512),
    "created" TIMESTAMPTZ
  )`,

  clients: `CREATE TABLE IF NOT EXISTS "clients" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "enabled" BOOLEAN DEFAULT true,
    "name" VARCHAR(512),
    "phone" VARCHAR(512),
    "country" VARCHAR(512),
    "address" VARCHAR(512),
    "email" VARCHAR(512),
    "creditDays" INTEGER DEFAULT 30,
    "createdBy" VARCHAR(64),
    "assigned" VARCHAR(64),
    "created" TIMESTAMPTZ,
    "updated" TIMESTAMPTZ
  )`,

  products: `CREATE TABLE IF NOT EXISTS "products" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "createdBy" VARCHAR(64),
    "name" VARCHAR(512),
    "barcode" VARCHAR(512),
    "category" VARCHAR(512),
    "unit" VARCHAR(512),
    "supplier" VARCHAR(64),
    "stock" NUMERIC(18,4) DEFAULT 0,
    "reserved" NUMERIC(18,4) DEFAULT 0,
    "unitPrice" NUMERIC(18,4) DEFAULT 0,
    "costPrice" NUMERIC(18,4) DEFAULT 0,
    "retailPrice" NUMERIC(18,4) DEFAULT 0,
    "minStock" NUMERIC(18,4) DEFAULT 0,
    "description" TEXT,
    "image" VARCHAR(1024),
    "auditStatus" VARCHAR(512) DEFAULT 'approved',
    "pendingCostPrice" NUMERIC(18,4) DEFAULT 0,
    "pendingRetailPrice" NUMERIC(18,4) DEFAULT 0,
    "reviewedBy" VARCHAR(64),
    "reviewedAt" TIMESTAMPTZ,
    "reviewNote" VARCHAR(512),
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  inventories: `CREATE TABLE IF NOT EXISTS "inventories" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "createdBy" VARCHAR(64),
    "product" VARCHAR(64),
    "type" VARCHAR(512),
    "quantity" NUMERIC(18,4),
    "sourceType" VARCHAR(512) DEFAULT 'manual',
    "sourceId" VARCHAR(64),
    "sourceNumber" NUMERIC(18,4),
    "unitCost" NUMERIC(18,4) DEFAULT 0,
    "date" TIMESTAMPTZ,
    "note" TEXT,
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  invoices: `CREATE TABLE IF NOT EXISTS "invoices" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "createdBy" VARCHAR(64),
    "number" NUMERIC(18,4),
    "year" NUMERIC(18,4),
    "content" TEXT,
    "recurring" VARCHAR(512),
    "date" TIMESTAMPTZ,
    "expiredDate" TIMESTAMPTZ,
    "client" VARCHAR(64),
    "converted" JSONB,
    "items" JSONB DEFAULT '[]',
    "taxRate" NUMERIC(18,4) DEFAULT 0,
    "subTotal" NUMERIC(18,4) DEFAULT 0,
    "taxTotal" NUMERIC(18,4) DEFAULT 0,
    "total" NUMERIC(18,4) DEFAULT 0,
    "currency" VARCHAR(512) DEFAULT 'NA',
    "credit" NUMERIC(18,4) DEFAULT 0,
    "discount" NUMERIC(18,4) DEFAULT 0,
    "payment" JSONB DEFAULT '[]',
    "paymentStatus" VARCHAR(512) DEFAULT 'unpaid',
    "isOverdue" BOOLEAN DEFAULT false,
    "approved" BOOLEAN DEFAULT false,
    "notes" TEXT,
    "status" VARCHAR(512) DEFAULT 'draft',
    "pdf" VARCHAR(512),
    "files" JSONB DEFAULT '[]',
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  quotes: `CREATE TABLE IF NOT EXISTS "quotes" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "number" NUMERIC(18,4),
    "client" VARCHAR(64),
    "date" TIMESTAMPTZ,
    "items" JSONB DEFAULT '[]',
    "totalAmount" NUMERIC(18,4) DEFAULT 0,
    "validType" VARCHAR(512) DEFAULT 'temporary',
    "validFrom" TIMESTAMPTZ,
    "validTo" TIMESTAMPTZ,
    "status" VARCHAR(512) DEFAULT 'pending',
    "note" TEXT,
    "createdBy" VARCHAR(64),
    "submittedAt" TIMESTAMPTZ,
    "reviewedBy" VARCHAR(64),
    "reviewedAt" TIMESTAMPTZ,
    "reviewNote" VARCHAR(512),
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  sales: `CREATE TABLE IF NOT EXISTS "sales" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "number" NUMERIC(18,4),
    "createdBy" VARCHAR(64),
    "client" VARCHAR(64),
    "date" TIMESTAMPTZ,
    "items" JSONB DEFAULT '[]',
    "totalAmount" NUMERIC(18,4) DEFAULT 0,
    "totalCost" NUMERIC(18,4) DEFAULT 0,
    "grossProfit" NUMERIC(18,4) DEFAULT 0,
    "paidAmount" NUMERIC(18,4) DEFAULT 0,
    "paymentStatus" VARCHAR(512) DEFAULT 'unpaid',
    "payments" JSONB DEFAULT '[]',
    "receivableStatus" VARCHAR(512) DEFAULT 'confirmed',
    "receivableConfirmedBy" VARCHAR(64),
    "receivableConfirmedAt" TIMESTAMPTZ,
    "receivableNote" VARCHAR(512),
    "receiptStatus" VARCHAR(512) DEFAULT 'confirmed',
    "receiptConfirmedBy" VARCHAR(64),
    "receiptConfirmedAt" TIMESTAMPTZ,
    "receiptNote" VARCHAR(512),
    "settlementStatus" VARCHAR(512) DEFAULT 'open',
    "settledAmount" NUMERIC(18,4) DEFAULT 0,
    "settledBy" VARCHAR(64),
    "settledAt" TIMESTAMPTZ,
    "settledNote" VARCHAR(512),
    "priceAuditStatus" VARCHAR(512) DEFAULT 'pending',
    "priceAuditBy" VARCHAR(64),
    "priceAuditAt" TIMESTAMPTZ,
    "priceAuditNote" VARCHAR(512),
    "deliveryStatus" VARCHAR(512) DEFAULT 'confirmed',
    "deliveryBy" VARCHAR(64),
    "deliveryAt" TIMESTAMPTZ,
    "deliveryNote" VARCHAR(512),
    "returnDeducted" NUMERIC(18,4) DEFAULT 0,
    "status" VARCHAR(512) DEFAULT 'confirmed',
    "note" TEXT,
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  receivablesettlements: `CREATE TABLE IF NOT EXISTS "receivablesettlements" (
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

  salesreturns: `CREATE TABLE IF NOT EXISTS "salesreturns" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "number" NUMERIC(18,4),
    "client" VARCHAR(64),
    "sale" VARCHAR(64),
    "date" TIMESTAMPTZ,
    "items" JSONB DEFAULT '[]',
    "totalAmount" NUMERIC(18,4) DEFAULT 0,
    "totalCost" NUMERIC(18,4) DEFAULT 0,
    "reason" TEXT,
    "warehouseStatus" VARCHAR(512) DEFAULT 'confirmed',
    "warehouseBy" VARCHAR(64),
    "warehouseAt" TIMESTAMPTZ,
    "warehouseNote" VARCHAR(512),
    "financeStatus" VARCHAR(512) DEFAULT 'pending',
    "financeBy" VARCHAR(64),
    "financeAt" TIMESTAMPTZ,
    "financeNote" VARCHAR(512),
    "status" VARCHAR(512) DEFAULT 'pending',
    "createdBy" VARCHAR(64),
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  purchases: `CREATE TABLE IF NOT EXISTS "purchases" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "number" NUMERIC(18,4),
    "createdBy" VARCHAR(64),
    "supplier" VARCHAR(64),
    "date" TIMESTAMPTZ,
    "items" JSONB DEFAULT '[]',
    "totalAmount" NUMERIC(18,4) DEFAULT 0,
    "paidAmount" NUMERIC(18,4) DEFAULT 0,
    "returnedAmount" NUMERIC(18,4) DEFAULT 0,
    "payments" JSONB DEFAULT '[]',
    "payableStatus" VARCHAR(512) DEFAULT 'open',
    "paidBy" VARCHAR(64),
    "paidAt" TIMESTAMPTZ,
    "status" VARCHAR(512) DEFAULT 'received',
    "auditStatus" VARCHAR(512) DEFAULT 'approved',
    "reviewedBy" VARCHAR(64),
    "reviewedAt" TIMESTAMPTZ,
    "reviewNote" VARCHAR(512),
    "quote" VARCHAR(64),
    "receivedBy" VARCHAR(64),
    "receivedAt" TIMESTAMPTZ,
    "receiveNote" VARCHAR(512),
    "note" TEXT,
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  purchasereturns: `CREATE TABLE IF NOT EXISTS "purchasereturns" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "number" NUMERIC(18,4),
    "createdBy" VARCHAR(64),
    "supplier" VARCHAR(64),
    "purchase" VARCHAR(64),
    "date" TIMESTAMPTZ,
    "items" JSONB DEFAULT '[]',
    "totalAmount" NUMERIC(18,4) DEFAULT 0,
    "note" TEXT,
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  payments: `CREATE TABLE IF NOT EXISTS "payments" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "createdBy" VARCHAR(64),
    "number" NUMERIC(18,4),
    "client" VARCHAR(64),
    "invoice" VARCHAR(64),
    "sale" VARCHAR(64),
    "date" TIMESTAMPTZ,
    "amount" NUMERIC(18,4),
    "paymentMode" VARCHAR(64),
    "currency" VARCHAR(512) DEFAULT 'NA',
    "ref" VARCHAR(512),
    "description" TEXT,
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  paymentouts: `CREATE TABLE IF NOT EXISTS "paymentouts" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "createdBy" VARCHAR(64),
    "supplier" VARCHAR(64),
    "purchase" VARCHAR(64),
    "payTo" VARCHAR(64),
    "payToName" VARCHAR(512) DEFAULT '',
    "date" TIMESTAMPTZ,
    "amount" NUMERIC(18,4),
    "method" VARCHAR(512) DEFAULT '',
    "ref" VARCHAR(512) DEFAULT '',
    "description" TEXT DEFAULT '',
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  paymentmodes: `CREATE TABLE IF NOT EXISTS "paymentmodes" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "enabled" BOOLEAN DEFAULT true,
    "name" VARCHAR(512),
    "description" VARCHAR(512),
    "isDefault" BOOLEAN DEFAULT false,
    "createdBy" VARCHAR(64),
    "created" TIMESTAMPTZ,
    "updated" TIMESTAMPTZ
  )`,

  expenses: `CREATE TABLE IF NOT EXISTS "expenses" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "createdBy" VARCHAR(64),
    "category" VARCHAR(512) DEFAULT '',
    "date" TIMESTAMPTZ,
    "amount" NUMERIC(18,4),
    "method" VARCHAR(512) DEFAULT '',
    "ref" VARCHAR(512) DEFAULT '',
    "description" TEXT DEFAULT '',
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  otherincomes: `CREATE TABLE IF NOT EXISTS "otherincomes" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "createdBy" VARCHAR(64),
    "category" VARCHAR(512) DEFAULT '',
    "date" TIMESTAMPTZ,
    "amount" NUMERIC(18,4),
    "method" VARCHAR(512) DEFAULT '',
    "ref" VARCHAR(512) DEFAULT '',
    "description" TEXT DEFAULT '',
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  suppliers: `CREATE TABLE IF NOT EXISTS "suppliers" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "createdBy" VARCHAR(64),
    "code" VARCHAR(64) DEFAULT '',
    "name" VARCHAR(512),
    "contact" VARCHAR(512) DEFAULT '',
    "phone" VARCHAR(512) DEFAULT '',
    "email" VARCHAR(512) DEFAULT '',
    "address" VARCHAR(512) DEFAULT '',
    "description" TEXT DEFAULT '',
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  supplierprices: `CREATE TABLE IF NOT EXISTS "supplierprices" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "createdBy" VARCHAR(64),
    "supplier" VARCHAR(64),
    "product" VARCHAR(64),
    "costPrice" NUMERIC(18,4) DEFAULT 0,
    "retailPrice" NUMERIC(18,4) DEFAULT 0,
    "description" TEXT DEFAULT '',
    "auditStatus" VARCHAR(512) DEFAULT 'approved',
    "reviewedBy" VARCHAR(64),
    "reviewedAt" TIMESTAMPTZ,
    "reviewNote" VARCHAR(512),
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  taxes: `CREATE TABLE IF NOT EXISTS "taxes" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "enabled" BOOLEAN DEFAULT true,
    "taxName" VARCHAR(512),
    "taxValue" VARCHAR(512),
    "isDefault" BOOLEAN DEFAULT false,
    "createdBy" VARCHAR(64),
    "created" TIMESTAMPTZ,
    "updated" TIMESTAMPTZ
  )`,

  pricechanges: `CREATE TABLE IF NOT EXISTS "pricechanges" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "createdBy" VARCHAR(64),
    "product" VARCHAR(64),
    "oldPrice" NUMERIC(18,4) DEFAULT 0,
    "newPrice" NUMERIC(18,4) DEFAULT 0,
    "reason" TEXT,
    "date" TIMESTAMPTZ,
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  /* 商机看板：CRM 侧从线索到赢单的阶段化记录 */
  opportunities: `CREATE TABLE IF NOT EXISTS "opportunities" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "createdBy" VARCHAR(64),
    "client" VARCHAR(64),
    "name" VARCHAR(512),
    "stage" VARCHAR(512) DEFAULT 'lead',
    "amount" NUMERIC(18,4) DEFAULT 0,
    "probability" NUMERIC(18,4) DEFAULT 0,
    "expectedDate" TIMESTAMPTZ,
    "owner" VARCHAR(512),
    "source" VARCHAR(512),
    "note" TEXT,
    "lostReason" TEXT,
    "stageChangedAt" TIMESTAMPTZ,
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  /* 商机跟进记录：每次沟通/推进留痕，供商机卡片与客户页时间轴读取 */
  opportunitynotes: `CREATE TABLE IF NOT EXISTS "opportunitynotes" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "createdBy" VARCHAR(64),
    "opportunity" VARCHAR(64),
    "client" VARCHAR(64),
    "type" VARCHAR(512) DEFAULT 'call',
    "content" TEXT,
    "result" VARCHAR(512),
    "nextAction" TEXT,
    "nextDate" TIMESTAMPTZ,
    "owner" VARCHAR(512),
    "date" TIMESTAMPTZ,
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  /* 数据库备份配置：单行记录（_id = 'backup-config'），密码字段 AES-256-GCM 加密存储 */
  backupconfigs: `CREATE TABLE IF NOT EXISTS "backupconfigs" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "enabled" BOOLEAN DEFAULT false,
    "sourceEngine" VARCHAR(64),
    "sourceHost" VARCHAR(512),
    "sourcePort" INTEGER DEFAULT 5432,
    "sourceDatabase" VARCHAR(512),
    "sourceUser" VARCHAR(512),
    "sourcePassword" TEXT,
    "sourceSsl" BOOLEAN DEFAULT true,
    "targetEngine" VARCHAR(64),
    "targetHost" VARCHAR(512),
    "targetPort" INTEGER DEFAULT 5432,
    "targetDatabase" VARCHAR(512),
    "targetUser" VARCHAR(512),
    "targetPassword" TEXT,
    "targetSsl" BOOLEAN DEFAULT true,
    "scheduleMode" VARCHAR(32) DEFAULT 'daily',
    "intervalHours" INTEGER DEFAULT 24,
    "weekday" INTEGER DEFAULT 1,
    "hour" INTEGER DEFAULT 2,
    "minute" INTEGER DEFAULT 30,
    "lastRunAt" TIMESTAMPTZ,
    "lastStatus" VARCHAR(32),
    "updatedBy" VARCHAR(64),
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ
  )`,

  /* 数据库备份执行记录：每次手动/定时备份一行 */
  backuprecords: `CREATE TABLE IF NOT EXISTS "backuprecords" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "removed" BOOLEAN DEFAULT false,
    "triggerType" VARCHAR(32) DEFAULT 'manual',
    "status" VARCHAR(32) DEFAULT 'running',
    "tables" INTEGER DEFAULT 0,
    "rows" INTEGER DEFAULT 0,
    "durationMs" INTEGER DEFAULT 0,
    "message" TEXT,
    "sourceHost" VARCHAR(512),
    "targetHost" VARCHAR(512),
    "startedAt" TIMESTAMPTZ,
    "finishedAt" TIMESTAMPTZ,
    "createdBy" VARCHAR(64),
    "created" TIMESTAMPTZ
  )`,

  /* 系统持久化配置：单行表，_id 固定为 'system'，value JSONB 存多模块配置
     - db_runtime: 服务端管理页保存的运行时数据库连接参数（密码 AES-256-GCM 加密）
     - 未来可扩展其他模块，如 backup 默认参数、系统主题等 */
  systemconfigs: `CREATE TABLE IF NOT EXISTS "systemconfigs" (
    "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
    "value" JSONB NOT NULL DEFAULT '{}',
    "updated" TIMESTAMPTZ,
    "created" TIMESTAMPTZ DEFAULT NOW()
  )`,
};
