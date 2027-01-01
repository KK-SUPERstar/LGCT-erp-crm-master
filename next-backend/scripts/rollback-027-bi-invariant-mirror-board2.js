// 027_bi_invariant_mirror_board2 回滚脚本：把 7 条不变量镜像恢复到 024 板块一口径（事务包裹，失败整体回滚）。
// 用法：DATABASE=postgresql://... node scripts/rollback-027-bi-invariant-mirror-board2.js
'use strict';
const { Pool } = require('pg');

const BASELINE = [
  ['FIN-01','1.0.0','["service.check","db.trigger","reconciliation"]','["sale"]','partial','总账凭证模型已上线：销售链路实线（出库过账/删除冲销 + 触发器兜底 + 提交前核对 + 周期对账）；采购/收付款/发票/退货的凭证接线在后续板块。'],
  ['FIN-02','1.0.0','["db.trigger","reversal-voucher"]','["sale"]','partial','触发器与反向凭证冲销已上线（销售链路实线）；其余模块凭证接线在后续板块。'],
  ['FIN-03','1.0.0','["service.check","db.trigger"]','["sale"]','partial','服务检查 + 触发器已上线（销售链路实线）；其余模块凭证接线在后续板块。'],
  ['PUR-01','1.0.0','["precheck","state-machine","row-lock"]','["purchase","purchasereturn"]','partial','main 既有收货/退货前置校验继续生效；内核事务接线在后续板块。'],
  ['DOC-01','1.0.0','["state-machine","row-lock","audit"]','["sale"]','partial','sale 全路径状态机已接线；purchase/invoice/payment/paymentout/salesreturn/approval 接线在后续板块。'],
  ['CON-01','1.0.0','["idempotency-table","transactional-response-cache","unique-key","tenant-policy.requiredIn"]','["sale","inventory"]','partial','幂等统一走 023 平台层（不另建 bi_idempotency_keys 双表）；sale/inventory 已在内核事务级接入；其余模块与前端自动注入在后续板块。'],
  ['WF-01','1.0.0','["workflow-guard","state-machine","row-lock"]','["purchase","sale"]','partial','采购收货强制审核门禁由 main 既有校验生效；销售流程模板 mandatory 动作运行期强制与内核接线在后续板块。'],
];

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const [code, version, layers, scope, status, gap] of BASELINE) {
      await client.query(
        `UPDATE "bi_invariants"
            SET "version" = $2, "enforcement_layers" = $3::jsonb, "scope_modules" = $4::jsonb,
                "status" = $5, "gap_reason" = $6
          WHERE "code" = $1`,
        [code, version, layers, scope, status, gap]
      );
    }
    await client.query(`DELETE FROM "bi_invariant_versions" WHERE "published_by" = 'migration-027'`);
    await client.query(`DELETE FROM "schema_migrations" WHERE "version" = '027_bi_invariant_mirror_board2'`);
    await client.query('COMMIT');
    console.log('✓ 不变量镜像已恢复板块一口径（事务提交）');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('回滚失败（已整体回滚，镜像未变弱）:', err && err.message ? err.message : err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => { console.error('回滚失败:', err && err.message ? err.message : err); process.exit(1); });
