"""
付款规则（FIN-08 / FIN-09）。

对应《业务规则清单》第 6 节。
"""
from __future__ import annotations

from decimal import Decimal

import pytest

from conftest import unique

pytestmark = [pytest.mark.core]


def _received_purchase(admin_client) -> dict:
    """建采购单 → 审核 → 收货，返回采购单"""
    supplier = admin_client.post("/supplier/create", json={"name": unique("供应商")}).json()["result"]
    product = admin_client.post(
        "/product/create",
        json={"name": unique("商品"), "barcode": unique("BC"), "costPrice": 10, "retailPrice": 12},
    ).json()["result"]

    purchase = admin_client.post(
        "/purchase/create",
        json={
            "supplier": supplier["_id"],
            "items": [{"product": product["_id"], "quantity": 5, "costPrice": 10}],
            "note": unique("pytest-"),
        },
    )
    assert purchase.status_code == 200, purchase.text
    pid = purchase.json()["result"]["_id"]

    audit = admin_client.post(f"/purchase/audit/{pid}", json={"status": "approved"})
    assert audit.status_code == 200, audit.text

    receive = admin_client.post(f"/purchase/receive/{pid}", json={})
    assert receive.status_code == 200, receive.text
    return receive.json()["result"]


def test_paymentout_amount_must_be_positive(admin_client):
    """FIN-08：付款金额必须大于 0"""
    resp = admin_client.post(
        "/paymentout/create",
        json={"supplier": "x", "amount": 0},
    )
    assert resp.status_code == 400, f"零金额应 400：{resp.status_code} {resp.text}"


def test_paymentout_requires_target(admin_client):
    """FIN-08：必须指定供应商或关联采购单"""
    resp = admin_client.post("/paymentout/create", json={"amount": 10})
    assert resp.status_code == 400, f"未指定对象应 400：{resp.status_code} {resp.text}"


def test_paymentout_cannot_overpay(admin_client):
    """FIN-09：付款不得超过应付余额"""
    purchase = _received_purchase(admin_client)

    resp = admin_client.post(
        "/paymentout/create",
        json={"purchase": purchase["_id"], "amount": 99999},
    )
    assert resp.status_code == 400, f"超付应 400：{resp.status_code} {resp.text}"
    assert "最多可付款" in resp.json().get("message", ""), resp.text


def test_paymentout_received_amount_increases(admin_client):
    purchase = _received_purchase(admin_client)
    before = Decimal(str(purchase.get("paidAmount") or 0))

    resp = admin_client.post(
        "/paymentout/create",
        json={"purchase": purchase["_id"], "amount": 50},
    )
    assert resp.status_code == 200, resp.text

    after = admin_client.get(f"/purchase/read/{purchase['_id']}")
    assert after.status_code == 200, after.text
    paid = Decimal(str(after.json()["result"].get("paidAmount") or 0))
    assert paid - before == Decimal("50.00"), f"已付金额未累加：{before} -> {paid}"