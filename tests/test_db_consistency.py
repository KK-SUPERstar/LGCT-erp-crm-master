"""
数据库一致性校验（对应审计 B1 / B2 / B5 / B6）。

与接口测试互补：接口测试看「返回对不对」，DB 校验看「落库对不对」。
能抓到「接口 200 但数据坏了」这类问题。

需要 ERP_DATABASE 环境变量。
"""
from __future__ import annotations

import pytest

pytestmark = [pytest.mark.db]


def test_no_negative_stock(db_cursor):
    """B2：库存不得为负"""
    db_cursor.execute('SELECT COUNT(*) FROM "products" WHERE "removed" = false AND "stock" < 0')
    count = db_cursor.fetchone()[0]
    assert count == 0, f"存在 {count} 个负库存商品"


def test_sale_total_matches_items(db_cursor):
    """B5：单据合计必须等于明细金额之和（容差 0.01 吸收历史浮点尾差）"""
    db_cursor.execute(
        """
        SELECT s."_id", s."totalAmount",
               COALESCE(SUM((i->>'amount')::numeric), 0) AS items_sum
        FROM "sales" s
        LEFT JOIN LATERAL jsonb_array_elements(
            CASE WHEN jsonb_typeof(s."items") = 'array' THEN s."items" ELSE '[]'::jsonb END
        ) AS i ON true
        WHERE s."removed" = false
        GROUP BY s."_id", s."totalAmount"
        """
    )
    bad = []
    for sale_id, total, items_sum in db_cursor.fetchall():
        if abs(float(total or 0) - float(items_sum or 0)) > 0.01:
            bad.append((sale_id, float(total or 0), float(items_sum or 0)))
    assert not bad, f"合计与明细不符的单据（前 5 条）：{bad[:5]}"


def test_paid_amount_not_exceed_total(db_cursor):
    """B5：已收款不得超过应收（扣除退货冲减后）"""
    db_cursor.execute(
        """
        SELECT COUNT(*) FROM "sales"
        WHERE "removed" = false
          AND COALESCE("paidAmount", 0) > COALESCE("totalAmount", 0) - COALESCE("returnDeducted", 0) + 0.01
        """
    )
    count = db_cursor.fetchone()[0]
    assert count == 0, f"存在 {count} 条超收单据"


def test_no_orphan_inventory_flows(db_cursor):
    """B4：库存流水不得指向不存在的来源单据"""
    db_cursor.execute(
        """
        SELECT COUNT(*) FROM "inventories" inv
        WHERE inv."removed" = false
          AND inv."sourceType" IS NOT NULL
          AND inv."sourceId" IS NOT NULL
          AND (
            (inv."sourceType" IN ('sale','saleAudit') AND NOT EXISTS (
                SELECT 1 FROM "sales" s WHERE s."_id" = inv."sourceId"))
            OR (inv."sourceType" = 'purchase' AND NOT EXISTS (
                SELECT 1 FROM "purchases" p WHERE p."_id" = inv."sourceId"))
            OR (inv."sourceType" = 'saleReturn' AND NOT EXISTS (
                SELECT 1 FROM "salesreturns" r WHERE r."_id" = inv."sourceId"))
          )
        """
    )
    count = db_cursor.fetchone()[0]
    assert count == 0, f"存在 {count} 条孤儿库存流水（有流水无对应单据）"


def test_order_numbers_unique(db_cursor):
    """B6：单据号不得重复（部分唯一索引的兜底校验）"""
    for table in ("sales", "purchases"):
        db_cursor.execute(
            f"""
            SELECT COUNT(*) FROM (
                SELECT "number" FROM "{table}"
                WHERE "removed" = false AND "number" IS NOT NULL
                GROUP BY "number" HAVING COUNT(*) > 1
            ) dup
            """
        )
        count = db_cursor.fetchone()[0]
        assert count == 0, f"{table} 存在 {count} 组重复单号"


def test_sales_have_tenant(db_cursor):
    """H16：多租户地基——业务行必须带 tenant_id"""
    db_cursor.execute(
        """
        SELECT COUNT(*) FROM "sales"
        WHERE "removed" = false AND ("tenant_id" IS NULL OR "tenant_id" = '')
        """
    )
    count = db_cursor.fetchone()[0]
    assert count == 0, f"存在 {count} 条缺少 tenant_id 的销售单"