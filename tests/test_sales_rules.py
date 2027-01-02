"""
销售单业务规则（对应审计 B2 / B3 / B5）。

覆盖：库存不足、超卖、金额精度、出库幂等、退货可退量。
"""
from __future__ import annotations

from decimal import Decimal

import pytest

from conftest import create_client, create_product, unique

pytestmark = [pytest.mark.core]


def _ensure_stock(admin_client, barcode: str, qty: float, cost: float = 10) -> dict:
    """通过批量入库把库存垫到 qty"""
    resp = admin_client.post(
        "/inventory/bulkCreate",
        json={"type": "in", "items": [{"barcode": barcode, "quantity": qty, "costPrice": cost}]},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body.get("success") is True, body
    return body["result"]


def _create_sale(admin_client, client_name: str, items: list[dict]) -> tuple[int, dict]:
    client_row = create_client(admin_client, client_name)
    resp = admin_client.post(
        "/sale/create",
        json={"client": client_row["_id"], "items": items, "note": unique("pytest-")},
    )
    return resp.status_code, (resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {})


def test_sale_rejects_insufficient_stock(admin_client):
    """库存为 0 时不得建单（B2：不得出现负库存）"""
    barcode = unique("BC")
    create_product(admin_client, unique("商品"), barcode)
    status, body = _create_sale(
        admin_client,
        unique("客户"),
        [{"barcode": barcode, "quantity": 1, "price": 12}],
    )
    assert status == 400, f"库存不足应 400，实际 {status}：{body}"
    assert body.get("success") is False


def test_sale_total_amount_matches_items(admin_client):
    """B5：totalAmount 必须等于明细金额之和（整数分口径，误差 ≤ 0.01）"""
    barcode = unique("BC")
    create_product(admin_client, unique("商品"), barcode, costPrice=10)
    _ensure_stock(admin_client, barcode, 100)

    items = [
        {"barcode": barcode, "quantity": 3, "price": 12.5},
        {"barcode": barcode, "quantity": 2, "price": 10.01},
    ]
    status, body = _create_sale(admin_client, unique("客户"), items)
    assert status == 200, f"建单失败 {status}：{body}"

    sale = body["result"]
    expected = sum(Decimal(str(i["quantity"])) * Decimal(str(i["price"])) for i in items)
    actual = Decimal(str(sale["totalAmount"]))
    assert abs(actual - expected) <= Decimal("0.01"), f"合计不符：期望 {expected}，实际 {actual}"


def test_delivery_is_idempotent(admin_client):
    """B7：重复出库确认应幂等，不报错也不重复变更"""
    barcode = unique("BC")
    create_product(admin_client, unique("商品"), barcode, costPrice=10)
    _ensure_stock(admin_client, barcode, 50)

    status, body = _create_sale(
        admin_client, unique("客户"), [{"barcode": barcode, "quantity": 1, "price": 12}]
    )
    assert status == 200, body
    sale_id = body["result"]["_id"]

    first = admin_client.patch(f"/sale/delivery/{sale_id}")
    assert first.status_code == 200, first.text
    second = admin_client.patch(f"/sale/delivery/{sale_id}")
    assert second.status_code == 200, f"重复出库应幂等，实际 {second.status_code}：{second.text}"


def test_sales_return_cannot_exceed_sold(admin_client):
    """B3：退货数量不得超过原单可退量"""
    barcode = unique("BC")
    create_product(admin_client, unique("商品"), barcode, costPrice=10)
    _ensure_stock(admin_client, barcode, 50)

    status, body = _create_sale(
        admin_client, unique("客户"), [{"barcode": barcode, "quantity": 2, "price": 12}]
    )
    assert status == 200, body
    sale = body["result"]

    resp = admin_client.post(
        "/salesreturn/create",
        json={
            "sale": sale["_id"],
            "client": sale["client"],
            "items": [{"barcode": barcode, "quantity": 99, "price": 12}],
        },
    )
    assert resp.status_code == 400, f"超量退货应 400，实际 {resp.status_code}：{resp.text}"


def test_negative_price_rejected(admin_client):
    barcode = unique("BC")
    create_product(admin_client, unique("商品"), barcode)
    _ensure_stock(admin_client, barcode, 10)
    status, body = _create_sale(
        admin_client, unique("客户"), [{"barcode": barcode, "quantity": 1, "price": -5}]
    )
    assert status == 400, f"负价应 400，实际 {status}：{body}"