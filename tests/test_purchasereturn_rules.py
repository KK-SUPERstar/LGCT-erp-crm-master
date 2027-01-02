"""
采购退货规则（PRET-01 ~ PRET-07）。

对应《业务规则清单》第 5 节。
"""
from __future__ import annotations

import pytest

from conftest import unique

pytestmark = [pytest.mark.core]


def _received_purchase(admin_client, qty: float = 10) -> dict:
    supplier = admin_client.post("/supplier/create", json={"name": unique("供应商")}).json()["result"]
    product = admin_client.post(
        "/product/create",
        json={"name": unique("商品"), "barcode": unique("BC"), "costPrice": 10, "retailPrice": 12},
    ).json()["result"]

    purchase = admin_client.post(
        "/purchase/create",
        json={
            "supplier": supplier["_id"],
            "items": [{"product": product["_id"], "quantity": qty, "costPrice": 10}],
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


def test_purchase_return_requires_linked_purchase(admin_client):
    """PRET-01：采购退货必须关联采购单"""
    resp = admin_client.post(
        "/purchasereturn/create",
        json={"supplier": "x", "items": [{"quantity": 1}]},
    )
    assert resp.status_code == 400, f"未关联采购单应 400：{resp.status_code} {resp.text}"


def test_purchase_return_requires_supplier(admin_client):
    """PRET-07：必须选择供应商"""
    purchase = _received_purchase(admin_client)
    product_id = purchase["items"][0]["product"]

    resp = admin_client.post(
        "/purchasereturn/create",
        json={"purchase": purchase["_id"], "items": [{"product": product_id, "quantity": 1}]},
    )
    assert resp.status_code == 400, f"缺供应商应 400：{resp.status_code} {resp.text}"


def test_purchase_return_exceeds_quality_rejected(admin_client):
    """PRET-03：可退数量不得超过采购数量"""
    purchase = _received_purchase(admin_client, qty=2)
    product_id = purchase["items"][0]["product"]
    supplier_id = purchase["supplier"] if isinstance(purchase.get("supplier"), str) else purchase["supplier"]["_id"]

    resp = admin_client.post(
        "/purchasereturn/create",
        json={
            "purchase": purchase["_id"],
            "supplier": supplier_id,
            "items": [{"product": product_id, "quantity": 99}],
        },
    )
    assert resp.status_code == 400, f"超量退货应 400：{resp.status_code} {resp.text}"
    assert "可退数量" in resp.json().get("message", ""), resp.text


def test_purchase_return_stock_is_reduced(admin_client):
    """采购退货应扣减库存"""
    purchase = _received_purchase(admin_client, qty=10)
    product_id = purchase["items"][0]["product"]
    supplier_id = purchase["supplier"] if isinstance(purchase.get("supplier"), str) else purchase["supplier"]["_id"]

    before = float(admin_client.get(f"/product/read/{product_id}").json()["result"].get("stock") or 0)

    resp = admin_client.post(
        "/purchasereturn/create",
        json={
            "purchase": purchase["_id"],
            "supplier": supplier_id,
            "items": [{"product": product_id, "quantity": 3}],
        },
    )
    assert resp.status_code == 200, resp.text

    after = float(admin_client.get(f"/product/read/{product_id}").json()["result"].get("stock") or 0)
    assert abs(after - (before - 3)) < 0.0001, f"库存未扣减：{before} -> {after}"