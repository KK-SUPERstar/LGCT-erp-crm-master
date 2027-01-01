/**
 * 租户侧业务完整性只读视图（B-066）。
 *
 * 与管理平面 /api/server-admin/integrity 的职责分界：这里是租户业务视角——
 * 本租户自己的总账凭证链（fin_vouchers）、违规审计（bi_audit_violations）、对账运行
 * （bi_reconciliation_runs）三张只读切片；注册表/策略/对账触发等治理能力只属于管理平面。
 * 租户隔离：所有查询强制 tenant_id = 当前登录租户，跨租户数据不可见。
 * 权限：登录即可读自己的财务凭证与违规记录（只读、无个人敏感字段），与应收台账等财务页同受众。
 */
import { authenticate } from '@/lib/auth';
import { query } from '@/lib/db/pool';
import { resolveTenant } from '@/lib/db/tenant';
import { ok, fail, unauthorized } from '@/lib/http/response';
import { assertSafeTenantId } from '@/lib/business-integrity/domain-invariants/tenant';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const admin = await authenticate(req);
  if (!admin) return unauthorized();
  const tenant = assertSafeTenantId(resolveTenant(admin?.tenantId, req));
  const view = new URL(req.url).searchParams.get('view') || 'vouchers';

  try {
    switch (view) {
      case 'vouchers': {
        const vouchers = await query(
          `SELECT v."_id", v."voucher_no", v."voucher_date", v."period", v."status",
                  v."source_type", v."source_id", v."memo", v."posted_at",
                  COALESCE((SELECT SUM(l."debit") FROM "fin_voucher_lines" l WHERE l."voucher_id" = v."_id"), 0)::numeric AS "debit",
                  COALESCE((SELECT SUM(l."credit") FROM "fin_voucher_lines" l WHERE l."voucher_id" = v."_id"), 0)::numeric AS "credit"
             FROM "fin_vouchers" v
            WHERE v."tenant_id" = $1
            ORDER BY v."voucher_date" DESC, v."created_at" DESC
            LIMIT 200`,
          [tenant]
        );
        const lines = await query(
          `SELECT l."_id", l."voucher_id", l."line_no", l."account_code", l."account_name",
                  l."debit", l."credit", l."memo"
             FROM "fin_voucher_lines" l
            WHERE l."tenant_id" = $1
              AND l."voucher_id" IN (SELECT "_id" FROM "fin_vouchers" WHERE "tenant_id" = $1 LIMIT 200)
            ORDER BY l."voucher_id", l."line_no"`,
          [tenant]
        );
        const byVoucher = new Map<string, any[]>();
        for (const line of lines as any[]) {
          const list = byVoucher.get(line.voucher_id) || [];
          list.push(line);
          byVoucher.set(line.voucher_id, list);
        }
        return ok(
          (vouchers as any[]).map((v) => ({ ...v, lines: byVoucher.get(v._id) || [] })),
          'ok'
        );
      }
      case 'violations': {
        const rows = await query(
          `SELECT "id" AS "_id", "invariant_code", "entity", "action", "actor_id", "request_id",
                  "message", "detail", "created_at"
             FROM "bi_audit_violations"
            WHERE "tenant_id" = $1
            ORDER BY "created_at" DESC
            LIMIT 200`,
          [tenant]
        );
        return ok(rows, 'ok');
      }
      case 'reconciliations': {
        const rows = await query(
          `SELECT "_id" AS "run_id", "status", "findings", "started_at", "finished_at"
             FROM "bi_reconciliation_runs"
            WHERE "tenant_id" = $1
            ORDER BY "started_at" DESC
            LIMIT 50`,
          [tenant]
        );
        return ok(rows, 'ok');
      }
      default:
        return fail('未知视图：' + view + '（可用：vouchers|violations|reconciliations）', 400);
    }
  } catch (err: any) {
    return fail(err?.message || '读取业务完整性数据失败', 500);
  }
}
