/**
 * 数据库 DDL 迁移：建表 + 索引，与旧版 mongoose-pg 生成的表结构保持一致。
 * 独立脚本（CommonJS），直接依赖 pg，不经过 TS 编译。
 *
 * 运行：npm run db:migrate          （实际执行）
 *       npm run db:migrate:dry      （dry-run，只打印不执行）
 */
'use strict';

const { Pool } = require('pg');

const TABLES = require('./tables');

const INDEXES = [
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

/**
 * 幂等列级修正：只调整默认值/约束，不重建表。
 * 2026-11-19：销售退货财务态默认改为 pending，避免走通用 CRUD 时绕过财务确认。
 */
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
 * 重复执行安全：去重后无重复，UPDATE 影响 0 行。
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
    // 2026-11-21：为历史供应商补编号（按创建时间从 GYS0001 起排序）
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
    // 序列对齐到当前最大编号，防止回填后新建供应商重号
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

async function main() {
  loadEnv();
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
      database: 'idurar_erp',
    }),
    ...(ssl ? { ssl } : {}),
  });

  const dryRun = process.argv.includes('--dry-run');
  let created = 0;
  let indexed = 0;

  for (const [table, sql] of Object.entries(TABLES)) {
    if (dryRun) {
      console.log(`[dry-run] CREATE TABLE ${table}`);
    } else {
      await pool.query(sql);
      created++;
      console.log(`  ✓ ${table}`);
    }
  }

  // 列级修正先行：补列后数据修复与索引才有依赖的字段
  for (const sql of ALTERS) {
    if (dryRun) {
      console.log(`[dry-run] ALTER ${sql.slice(0, 70)}...`);
    } else {
      await pool.query(sql);
      console.log(`  ✓ 列修正：${sql.slice(0, 60)}…`);
    }
  }

  for (const sql of SEQUENCES) {
    if (dryRun) {
      console.log(`[dry-run] SEQUENCE ${sql.slice(0, 70)}...`);
    } else {
      await pool.query(sql);
      console.log(`  ✓ 序列就绪：${sql.slice(0, 60)}…`);
    }
  }

  // 数据修复（幂等）：建唯一索引前先去重，避免历史重复条码导致建索引失败
  for (const fix of DATA_FIXES) {
    if (dryRun) {
      console.log(`[dry-run] DATA-FIX ${fix.label}`);
    } else {
      const r = await pool.query(fix.sql);
      console.log(`  ✓ 数据修复：${fix.label}影响 ${r.rowCount ?? 0} 行`);
    }
  }

  for (const sql of INDEXES) {
    if (dryRun) {
      console.log(`[dry-run] INDEX ${sql.slice(0, 70)}...`);
    } else {
      await pool.query(sql);
      indexed++;
    }
  }

  await pool.end();
  if (dryRun) {
    console.log('dry-run 完成（未实际执行）');
  } else {
    console.log(`\n✓ 完成：建表 ${created} 张，索引 ${indexed} 条`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('迁移失败:', err);
    process.exit(1);
  });
