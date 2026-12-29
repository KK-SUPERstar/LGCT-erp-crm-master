/**
 * Next.js 进程启动钩子：密钥自检 + 数据库 schema 自检 + 注册进程内定时备份（仅 Node.js 运行时）。
 *
 * 密钥自检放在最前面：JWT_SECRET 缺失或强度不足时直接抛错让进程启动失败，
 * 避免带着公开字面量密钥上线（可伪造任意身份令牌）。
 *
 * schema 自检：要求核心迁移已应用到数据库（schema_migrations 含全部必需版本），
 * 否则 fail-fast 报错并提示执行 npm run db:migrate —— 防止「源码修复了但运行库没跑迁移」
 * 的源码/运行态漂移（历史事故：tenant_id 列缺失导致核心 CRUD 全线 500）。
 */
const REQUIRED_MIGRATIONS = [
  '000_baseline',
  '001_order_number_unique',
  '002_tenant_isolation',
  '003_receivablesettlements_tenant',
  '004_multi_currency',
  '005_multi_warehouse',
  '006_allocation_reservations',
  '007_batch_fefo',
  '008_batch_fifo_cost',
  '009_reservation_audit',
  '010_credit_limit',
  '011_supplier_invoice',
  '012_purchase_lead_time',
  '013_ncr',
  '014_quality_inspect',
  '015_credit_note',
  '016_credit_terms',
  '017_batch_priority',
  '018_demand_priority',
  '019_min_max_replenish',
  '020_reorder_point',
  '021_purchase_order',
  '022_sale_cancel',
];

async function assertSchemaReady(): Promise<void> {
  const { query } = await import('@/lib/db/pool');
  let rows: any[];
  try {
    rows = await query('SELECT "version" FROM "schema_migrations"');
  } catch (err: any) {
    throw new Error(
      `数据库 schema 自检失败（无法读取 schema_migrations，请先执行 npm run db:migrate）：${err?.message || err}`
    );
  }
  const applied = new Set(rows.map((r: any) => String(r.version)));
  const missing = REQUIRED_MIGRATIONS.filter((v) => !applied.has(v));
  if (missing.length) {
    throw new Error(
      `数据库迁移未完成（缺少版本：${missing.join(', ')}），请先执行 npm run db:migrate 再启动服务`
    );
  }
}

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  const { assertSecretsConfigured } = await import('@/lib/auth/secret');
  assertSecretsConfigured();

  await assertSchemaReady();

  const { startBackupScheduler } = await import('@/lib/db/backup-scheduler');
  startBackupScheduler();
}