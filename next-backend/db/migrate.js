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
    version: '003_server_admin_audit',
    label: '独立服务器运维操作审计表',
    sqls: [
      `CREATE TABLE IF NOT EXISTS "server_admin_audit_logs" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "action" VARCHAR(64) NOT NULL,
        "status" VARCHAR(16) NOT NULL,
        "actor_id" VARCHAR(128),
        "actor_name" VARCHAR(128),
        "actor_email" VARCHAR(256),
        "actor_via" VARCHAR(16),
        "ip" VARCHAR(64),
        "user_agent" VARCHAR(512),
        "message" VARCHAR(1024),
        "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb
      )`,
      `CREATE INDEX IF NOT EXISTS "idx_server_admin_audit_created"
       ON "server_admin_audit_logs" ("created_at" DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_server_admin_audit_action"
       ON "server_admin_audit_logs" ("action", "created_at" DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_server_admin_audit_actor"
       ON "server_admin_audit_logs" ("actor_email", "created_at" DESC)`,
    ],
  },
  {
    version: '004_capability_registry',
    label: '能力注册中心：能力、版本契约、前端注册、租户启用',
    sqls: [
      `CREATE TABLE IF NOT EXISTS "cp_capabilities" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "code" VARCHAR(128) NOT NULL UNIQUE,
        "name" VARCHAR(128) NOT NULL,
        "kind" VARCHAR(32) NOT NULL DEFAULT 'policy_pack',
        "description" VARCHAR(512) NOT NULL DEFAULT '',
        "status" VARCHAR(16) NOT NULL DEFAULT 'draft',
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE IF NOT EXISTS "cp_capability_versions" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "capability_id" VARCHAR(64) NOT NULL REFERENCES "cp_capabilities" ("_id") ON DELETE CASCADE,
        "version" VARCHAR(32) NOT NULL,
        "contract" JSONB NOT NULL,
        "gate_passed" BOOLEAN NOT NULL DEFAULT false,
        "gate_result" JSONB NOT NULL DEFAULT '[]'::jsonb,
        "published_at" TIMESTAMPTZ,
        "created_by" VARCHAR(128),
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "uq_cp_capability_version" UNIQUE ("capability_id", "version")
      )`,
      `CREATE TABLE IF NOT EXISTS "cp_frontend_registries" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "app_version" VARCHAR(32) NOT NULL,
        "components" JSONB NOT NULL DEFAULT '[]'::jsonb,
        "reporter" VARCHAR(128),
        "reported_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE IF NOT EXISTS "cp_capability_activations" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "capability_version_id" VARCHAR(64) NOT NULL
          REFERENCES "cp_capability_versions" ("_id") ON DELETE CASCADE,
        "tenant_id" VARCHAR(64) NOT NULL,
        "status" VARCHAR(16) NOT NULL DEFAULT 'active',
        "activated_by" VARCHAR(128),
        "activated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "note" VARCHAR(512),
        CONSTRAINT "uq_cp_activation_tenant" UNIQUE ("capability_version_id", "tenant_id")
      )`,
      `CREATE INDEX IF NOT EXISTS "idx_cp_versions_capability"
       ON "cp_capability_versions" ("capability_id", "created_at" DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_cp_activations_tenant"
       ON "cp_capability_activations" ("tenant_id", "status")`,
      `CREATE INDEX IF NOT EXISTS "idx_cp_frontend_reported"
       ON "cp_frontend_registries" ("reported_at" DESC)`,
    ],
  },
  {
    version: '005_workflow_orchestration',
    label: '租户流程编排：原子能力目录、流程版本、租户绑定',
    sqls: [
      `CREATE TABLE IF NOT EXISTS "cp_actions" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "code" VARCHAR(128) NOT NULL UNIQUE,
        "name" VARCHAR(128) NOT NULL,
        "module" VARCHAR(32) NOT NULL,
        "kind" VARCHAR(16) NOT NULL DEFAULT 'command',
        "entry_api" VARCHAR(256) NOT NULL DEFAULT '',
        "permission_module" VARCHAR(32),
        "permission_action" VARCHAR(32),
        "description" VARCHAR(512) NOT NULL DEFAULT '',
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )`,
      // 平台内置的原子能力目录：流程编排只能引用已登记动作，避免租户流程指向不存在的实现
      `INSERT INTO "cp_actions" ("_id","code","name","module","kind") VALUES
        ('act-purchase-create-request','purchase.create_request','创建采购申请','purchase','command'),
        ('act-purchase-approve','purchase.approve','审核采购申请','purchase','decision'),
        ('act-purchase-create-order','purchase.create_order','创建采购订单','purchase','command'),
        ('act-supplier-check-credit','supplier.check_credit','检查供应商额度','purchase','guard'),
        ('act-quality-inspect','quality.inspect','执行质量检查','purchase','command'),
        ('act-inventory-receive','inventory.receive','确认收货','inventory','command'),
        ('act-inventory-post','inventory.post','库存入账','inventory','guard'),
        ('act-finance-create-payable','finance.create_payable','生成应付账款','finance','command'),
        ('act-sale-create-order','sale.create_order','创建销售订单','sale','command'),
        ('act-sale-approve','sale.approve','销售审批','sale','decision'),
        ('act-sale-check-credit','sale.check_credit','客户信用校验','sale','guard'),
        ('act-finance-create-receivable','finance.create_receivable','生成应收账款','finance','command')
       ON CONFLICT ("code") DO NOTHING`,
      `CREATE TABLE IF NOT EXISTS "cp_workflow_versions" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "template_code" VARCHAR(128) NOT NULL,
        "module" VARCHAR(32) NOT NULL,
        "version" VARCHAR(32) NOT NULL,
        "definition" JSONB NOT NULL,
        "gate_passed" BOOLEAN NOT NULL DEFAULT false,
        "gate_result" JSONB NOT NULL DEFAULT '[]'::jsonb,
        "published_at" TIMESTAMPTZ,
        "created_by" VARCHAR(128),
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "uq_cp_workflow_version" UNIQUE ("template_code", "version")
      )`,
      `CREATE TABLE IF NOT EXISTS "cp_workflow_bindings" (
        "_id" VARCHAR(64) NOT NULL PRIMARY KEY,
        "template_code" VARCHAR(128) NOT NULL,
        "workflow_version_id" VARCHAR(64) NOT NULL
          REFERENCES "cp_workflow_versions" ("_id") ON DELETE CASCADE,
        "tenant_id" VARCHAR(64) NOT NULL,
        "status" VARCHAR(16) NOT NULL DEFAULT 'active',
        "bound_by" VARCHAR(128),
        "bound_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "note" VARCHAR(512),
        CONSTRAINT "uq_cp_workflow_binding" UNIQUE ("template_code", "tenant_id")
      )`,
      `CREATE INDEX IF NOT EXISTS "idx_cp_workflow_template"
       ON "cp_workflow_versions" ("template_code", "created_at" DESC)`,
      `CREATE INDEX IF NOT EXISTS "idx_cp_workflow_bind_tenant"
       ON "cp_workflow_bindings" ("tenant_id", "status")`,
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
    database: (u.pathname || '/idurar_erp').replace(/^\//, '') || 'idurar_erp',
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
      password: process.env.PGPASSWORD || '',
      database: 'idurar_erp',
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