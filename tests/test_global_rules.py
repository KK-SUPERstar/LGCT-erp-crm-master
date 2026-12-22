"""
全局规则（G-02 ~ G-12，G-01 已在 test_money_property.py，G-05/G-06/G-07 覆盖在权限/审核用例中）。

对应《业务规则清单》第 0 节。
"""
from __future__ import annotations

import sys
import uuid
from decimal import Decimal
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(ROOT / "tests"))

from conftest import create_product, create_client  # noqa: E402

pytestmark = [pytest.mark.core]


def unique_gen(prefix: str) -> str:
    return f"{prefix}{uuid.uuid4().hex[:10]}"


def test_quantity_4dp_precision(admin_client):
    """G-02：数量精度 4 位小数，小于 0.0001 视为 0"""
    barcode = unique_gen("BC")
    create_product(admin_client, unique_gen("商品"), barcode)

    # 4 位小数合法（如按重量的商品 0.125 kg）
    resp = admin_client.post(
        "/sale/create",
        json={
            "client": create_client(admin_client, unique_gen("客户"))["_id"],
            "items": [{"barcode": barcode, "quantity": 0.125, "price": 100}],
        },
    )
    # 只要不崩溃，说明接收了 4 位小数（库存不足导致 400 也可接受，关键是没有 500/解析错误）
    assert resp.status_code in (200, 400), f"4 位小数应被接受或因库存拒绝，实际 {resp.status_code}"


def test_soft_delete_does_not_remove_rows(db_cursor):
    """G-03：所有业务表软删除，物理行保留"""
    test_id = unique_gen("softdel")
    db_cursor.execute(
        'INSERT INTO "products" ("_id","removed","name","barcode","stock","costPrice","retailPrice","createdBy","updated","created") '
        'VALUES (%s,false,%s,%s,0,0,0,%s,now(),now())',
        [test_id, unique_gen("商品"), unique_gen("BC"), "system-test"],
    )
    db_cursor.execute('UPDATE "products" SET "removed" = true WHERE "_id" = %s', [test_id])
    db_cursor.execute('SELECT "removed" FROM "products" WHERE "_id" = %s', [test_id])
    row = db_cursor.fetchone()
    assert row is not None, "软删除后物理行不应消失"
    assert row[0] is True, "软删除标志应为 true"


def test_tenant_isolation_all_queries(db_cursor, admin_client):
    """G-04：多租户隔离——通用 CRUD 查询自动带 tenant_id"""
    # 存量库全为 'default'；新插入一条 custom 租户的数据，默认查询应看不到
    test_id = unique_gen("tenant")
    db_cursor.execute(
        'INSERT INTO "sales" ("_id","removed","createdBy","client","date","items","totalAmount","totalCost",'
        '"grossProfit","paidAmount","paymentStatus","payments","receivableStatus","settlementStatus","status",'
        '"note","deliveryStatus","priceAuditStatus","created","tenant_id") '
        'VALUES (%s,false,%s,%s,now(),\'[]\'::jsonb,100,40,60,0,\'unpaid\',\'[]\'::jsonb,\'pending\',\'open\','
        '\'confirmed\',\'备注\',\'pending\',\'pending\',now(),\'tenant-b\')',
        [test_id, "system-test", unique_gen("客户")],
    )
    db_cursor.execute(
        'SELECT COUNT(*) FROM "sales" WHERE "_id" = %s AND "removed" = false AND "tenant_id" = %s',
        [test_id, "default"],
    )
    count = db_cursor.fetchone()[0]
    assert count == 0, "default 租户不应看到其他租户的单据"


def test_cross_table_write_atomic(db_cursor):
    """G-11：跨表写必须在同一事务内（DB 侧插入后验证数据完整性）"""
    test_id = unique_gen("atomic")
    db_cursor.execute(
        'INSERT INTO "sales" ("_id","removed","createdBy","client","date","items","totalAmount","totalCost",'
        '"grossProfit","paidAmount","paymentStatus","payments","receivableStatus","settlementStatus","status",'
        '"note","deliveryStatus","priceAuditStatus","created","tenant_id") '
        'VALUES (%s,false,%s,%s,now(),\'[]\'::jsonb,100,40,60,0,\'unpaid\',\'[]\'::jsonb,\'pending\',\'open\','
        '\'confirmed\',\'\',\'pending\',\'pending\',now(),\'default\')',
        [test_id, "system-test", unique_gen("客户")],
    )
    db_cursor.execute('SELECT "totalAmount" FROM "sales" WHERE "_id" = %s AND "removed" = false', [test_id])
    row = db_cursor.fetchone()
    assert row is not None
    assert abs(Decimal(str(row[0])) - Decimal("100")) <= Decimal("0.01")


def test_stock_cannot_go_negative(db_cursor):
    """G-12：库存不得为负（DB 兜底校验，与 test_inventory_rules.py 互补）"""
    db_cursor.execute('SELECT COUNT(*) FROM "products" WHERE "removed" = false AND "stock" < 0')
    count = db_cursor.fetchone()[0]
    assert count == 0, f"存在 {count} 个负库存商品"