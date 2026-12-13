"""
销售退货规则（SRET-01 ~ SRET-10）。

对应《业务规则清单》第 4 节。
"""
from __future__ import annotations

from decimal import Decimal

import pytest

from conftest import create_client, create_product, unique

pytestmark = [pytest.mark.core]


def _sale_with_stock(admin_client, qty: float = 5, price: float = 12) -> dict:
    """建商品 + 垫库存 + 建销售单"""
    barcode = unique("BC")
    create_product(admin_client, unique("商品"), barcode, costPrice=10)
    admin_client.post(
        "/inventory/bulkCreate",
        json={"type": "in", "items": [{"barcode": barcode, "quantity": 100, "costPrice": 10}]},
    )
    client_row = create_client(admin_client, unique("客户"))
    resp = admin_client.post(
        "/sale/create",
        json={"client": client_row["_id"], "items": [{"barcode": barcode, "quantity": qty, "price": price}]},
    )
    assert resp.status_code == 200, resp.text
    sale = resp.json()["result"]
    return {"sale": sale, "barcode": barcode, "client": client_row, "price": price}


def test_sales_return_requires_sale(admin_client):
    """SRET-01：必须关联原销售单"""
    client_row = create_client(admin_client, unique("客户"))
    resp = admin_client.post(
        "/salesreturn/create",
        json={"client": client_row["_id"], "items": [{"quantity": 1, "price": 12}]},
    )
    assert resp.status_code == 400, f"缺原单应 400：{resp.status_code} {resp.text}"
    assert "原销售单" in resp.json().get("message", ""), resp.text


def test_sales_return_exceeds_sold_rejected(admin_client):
    """SRET-03：退货数量不得超过可退数量"""
    ctx = _sale_with_stock(admin_client, qty=2)
    resp = admin_client.post(
        "/salesreturn/create",
        json={
            "sale": ctx["sale"]["_id"],
            "client": ctx["client"]["_id"],
            "items": [{"barcode": ctx["barcode"], "quantity": 99, "price": ctx["price"]}],
        },
    )
    assert resp.status_code == 400, f"超量退货应 400：{resp.status_code} {resp.text}"


def test_sales_return_price_locked_to_original(admin_client):
    """SRET-04：退货单价锁定原单加权平均单价，不接受前端改价"""
    ctx = _sale_with_stock(admin_client, qty=2, price=12)
    resp = admin_client.post(
        "/salesreturn/create",
        json={
            "sale": ctx["sale"]["_id"],
            "client": ctx["client"]["_id"],
            "items": [{"barcode": ctx["barcode"], "quantity": 1, "price": 999}],
        },
    )
    assert resp.status_code == 200, resp.text
    item = resp.json()["result"]["items"][0]
    assert Decimal(str(item["price"])) == Decimal("12.00"), (
        f"退货单价未锁定原单：期望 12.00，实际 {item['price']}"
    )


def test_sales_return_amount_capped(admin_client):
    """SRET-06：退货金额不得超过原单可退余额"""
    ctx = _sale_with_stock(admin_client, qty=2, price=12)
    resp = admin_client.post(
        "/salesreturn/create",
        json={
            "sale": ctx["sale"]["_id"],
            "client": ctx["client"]["_id"],
            "items": [{"barcode": ctx["barcode"], "quantity": 2, "price": 12}],
        },
    )
    assert resp.status_code == 200, resp.text
    total = Decimal(str(resp.json()["result"]["totalAmount"]))
    assert total == Decimal("24.00"), f"退货金额不符：{total}"


def test_sales_return_initial_status(admin_client):
    """SRET-09：新建退货单 financeStatus/status 均为 pending"""
    ctx = _sale_with_stock(admin_client, qty=2)
    resp = admin_client.post(
        "/salesreturn/create",
        json={
            "sale": ctx["sale"]["_id"],
            "client": ctx["client"]["_id"],
            "items": [{"barcode": ctx["barcode"], "quantity": 1, "price": 12}],
        },
    )
    assert resp.status_code == 200, resp.text
    ret = resp.json()["result"]
    assert ret.get("financeStatus") == "pending", ret
    assert ret.get("status") == "pending", ret


def test_sales_return_restores_stock(admin_client):
    """SRET-10：退货回补库存"""
    ctx = _sale_with_stock(admin_client, qty=2)
    product_id = ctx["sale"]["items"][0]["product"]
    before = float(admin_client.get(f"/product/read/{product_id}").json()["result"].get("stock") or 0)

    resp = admin_client.post(
        "/salesreturn/create",
        json={
            "sale": ctx["sale"]["_id"],
            "client": ctx["client"]["_id"],
            "items": [{"barcode": ctx["barcode"], "quantity": 1, "price": 12}],
        },
    )
    assert resp.status_code == 200, resp.text

    after = float(admin_client.get(f"/product/read/{product_id}").json()["result"].get("stock") or 0)
    assert abs(after - (before + 1)) < 0.0001, f"退货未回补库存：{before} -> {after}"


def test_sales_return_cost_from_original_snapshot(admin_client):
    """SRET-05：退货成本取原单快照（10），不受当前成本变动影响"""
    ctx = _sale_with_stock(admin_client, qty=2)
    product_id = ctx["sale"]["items"][0]["product"]

    # 采购调价，把当前成本改成 20
    admin_client.post(
        "/inventory/create",
        json={"product": product_id, "type": "in", "quantity": 1, "unitCost": 20},
    )

    resp = admin_client.post(
        "/salesreturn/create",
        json={
            "sale": ctx["sale"]["_id"],
            "client": ctx["client"]["_id"],
            "items": [{"barcode": ctx["barcode"], "quantity": 1, "price": 12}],
        },
    )
    assert resp.status_code == 200, resp.text
    cost = Decimal(str(resp.json()["result"]["items"][0]["costPrice"]))
    assert abs(cost - Decimal("10.00")) <= Decimal("0.01"), (
        f"退货成本未用原单快照：期望 10.00，实际 {cost}"
    )