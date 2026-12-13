"""
发票与报价规则（DOC-01 ~ DOC-05）。

对应《业务规则清单》第 7 节。公式已由用户确认：
    subTotal = Σ(quantity × price)
    taxTotal = subTotal × taxRate / 100
    discount = subTotal × discount% / 100   （存百分比，计算时折算金额）
    total    = subTotal + taxTotal − 折扣金额
"""
from __future__ import annotations

from decimal import Decimal

import pytest

from conftest import create_client, unique

pytestmark = [pytest.mark.core]

# 已确认：发票状态初始为 draft，付款态初始为 unpaid
INVOICE_STATUS = {"draft", "sent", "paid", "partially", "cancelled", "refunded"}
PAYMENT_STATUS = {"unpaid", "partially", "paid"}


def _create_invoice(admin_client, items, tax_rate=0, discount=0, **extra):
    client_row = create_client(admin_client, unique("客户"))
    return admin_client.post(
        "/invoice/create",
        json={"client": client_row["_id"], "items": items, "taxRate": tax_rate, "discount": discount, **extra},
    )


def test_invoice_requires_client_and_items(admin_client):
    """DOC-01：发票必须选择客户 + 明细非空"""
    no_client = admin_client.post("/invoice/create", json={"items": [{"quantity": 1, "price": 1}]})
    assert no_client.status_code == 400, no_client.text

    client_row = create_client(admin_client, unique("客户"))
    no_items = admin_client.post("/invoice/create", json={"client": client_row["_id"], "items": []})
    assert no_items.status_code == 400, no_items.text


def test_invoice_total_formula(admin_client):
    """DOC-02：total = subTotal + taxTotal − 折扣金额（折扣按百分比）"""
    items = [{"quantity": 2, "price": 100}, {"quantity": 1, "price": 50}]
    resp = _create_invoice(admin_client, items, tax_rate=13, discount=10)
    assert resp.status_code == 200, resp.text

    inv = resp.json()["result"]
    sub_total = Decimal("250.00")          # 2*100 + 1*50
    tax_total = (sub_total * Decimal("13") / 100).quantize(Decimal("0.01"))   # 32.50
    discount_amount = (sub_total * Decimal("10") / 100).quantize(Decimal("0.01"))  # 25.00
    expected_total = sub_total + tax_total - discount_amount                  # 257.50

    assert Decimal(str(inv["subTotal"])) == sub_total, f"subTotal={inv['subTotal']}"
    assert Decimal(str(inv["taxTotal"])) == tax_total, f"taxTotal={inv['taxTotal']}"
    assert abs(Decimal(str(inv["total"])) - expected_total) <= Decimal("0.01"), (
        f"total 不符：期望 {expected_total}，实际 {inv['total']}"
    )


def test_invoice_initial_status(admin_client):
    """DOC-05：新建发票 status=draft、paymentStatus=unpaid"""
    resp = _create_invoice(admin_client, [{"quantity": 1, "price": 10}])
    assert resp.status_code == 200, resp.text
    inv = resp.json()["result"]

    assert inv.get("status") in INVOICE_STATUS, f"未知发票状态：{inv.get('status')}"
    assert inv.get("status") == "draft", f"新建发票应为 draft，实际 {inv.get('status')}"
    assert inv.get("paymentStatus") in PAYMENT_STATUS
    assert inv.get("paymentStatus") == "unpaid", f"新建发票付款态应为 unpaid，实际 {inv.get('paymentStatus')}"


def test_invoice_update_recalculates(admin_client):
    """DOC-02 补充：改税率/折扣/明细必须重算金额"""
    created = _create_invoice(admin_client, [{"quantity": 1, "price": 100}], tax_rate=0, discount=0)
    assert created.status_code == 200, created.text
    inv = created.json()["result"]

    resp = admin_client.patch(
        f"/invoice/update/{inv['_id']}",
        json={"taxRate": 10, "discount": 0},
    )
    assert resp.status_code == 200, resp.text
    updated = resp.json()["result"]

    assert Decimal(str(updated["subTotal"])) == Decimal("100.00")
    assert Decimal(str(updated["taxTotal"])) == Decimal("10.00")
    assert Decimal(str(updated["total"])) == Decimal("110.00"), (
        f"改税率后 total 未重算：{updated['total']}"
    )


def test_quote_requires_client_and_items(admin_client):
    """DOC-03：报价必须选择客户 + 明细非空"""
    no_client = admin_client.post("/quote/create", json={"items": [{"quantity": 1, "price": 1}]})
    assert no_client.status_code == 400, no_client.text

    client_row = create_client(admin_client, unique("客户"))
    no_items = admin_client.post("/quote/create", json={"client": client_row["_id"], "items": []})
    assert no_items.status_code == 400, no_items.text


def test_quote_initial_status_pending(admin_client):
    """DOC-03 补充：新建报价单 status=pending"""
    client_row = create_client(admin_client, unique("客户"))
    resp = admin_client.post(
        "/quote/create",
        json={"client": client_row["_id"], "items": [{"quantity": 1, "price": 99}]},
    )
    assert resp.status_code == 200, resp.text
    quote = resp.json()["result"]
    assert quote.get("status") == "pending", f"新建报价应为 pending，实际 {quote.get('status')}"
    assert Decimal(str(quote["totalAmount"])) == Decimal("99.00")