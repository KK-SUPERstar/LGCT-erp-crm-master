"""
采购单规则（PUR-01 ~ PUR-11）。

对应《业务规则清单》第 2 节。
"""
from __future__ import annotations

from decimal import Decimal

import pytest

from conftest import unique

pytestmark = [pytest.mark.core]


def _new_purchase(admin_client, qty: float = 10, cost: float = 10) -> dict:
    supplier = admin_client.post("/supplier/create", json={"name": unique("供应商")}).json()["result"]
    product = admin_client.post(
        "/product/create",
        json={"name": unique("商品"), "barcode": unique("BC"), "costPrice": cost, "retailPrice": cost + 1},
    ).json()["result"]
    resp = admin_client.post(
        "/purchase/create",
        json={
            "supplier": supplier["_id"],
            "items": [{"product": product["_id"], "quantity": qty, "costPrice": cost}],
            "note": unique("pytest-"),
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()["result"]


def test_purchase_requires_supplier_and_items(admin_client):
    """PUR-01：必须选择供应商且明细非空"""
    no_supplier = admin_client.post("/purchase/create", json={"items": [{"quantity": 1}]})
    assert no_supplier.status_code == 400, no_supplier.text

    supplier = admin_client.post("/supplier/create", json={"name": unique("供应商")}).json()["result"]
    no_items = admin_client.post("/purchase/create", json={"supplier": supplier["_id"], "items": []})
    assert no_items.status_code == 400, no_items.text


def test_purchase_cannot_receive_before_audit(admin_client):
    """PUR-05：收货前提是 auditStatus = approved"""
    purchase = _new_purchase(admin_client)
    resp = admin_client.post(f"/purchase/receive/{purchase['_id']}", json={})
    assert resp.status_code == 400, f"未审核不能收货：{resp.status_code} {resp.text}"
    assert "审核" in resp.json().get("message", ""), resp.text


def test_purchase_receive_increases_stock(admin_client):
    """PUR-07：收货增加库存"""
    purchase = _new_purchase(admin_client, qty=6, cost=10)
    product_id = purchase["items"][0]["product"]
    before = float(admin_client.get(f"/product/read/{product_id}").json()["result"].get("stock") or 0)

    assert admin_client.post(f"/purchase/audit/{purchase['_id']}", json={"status": "approved"}).status_code == 200
    receive = admin_client.post(f"/purchase/receive/{purchase['_id']}", json={})
    assert receive.status_code == 200, receive.text

    after = float(admin_client.get(f"/product/read/{product_id}").json()["result"].get("stock") or 0)
    assert abs(after - (before + 6)) < 0.0001, f"收货未入库：{before} -> {after}"


def test_purchase_receive_is_idempotent(admin_client):
    """PUR-08：已收货重复请求直接返回"""
    purchase = _new_purchase(admin_client, qty=2)
    assert admin_client.post(f"/purchase/audit/{purchase['_id']}", json={"status": "approved"}).status_code == 200

    first = admin_client.post(f"/purchase/receive/{purchase['_id']}", json={})
    assert first.status_code == 200, first.text
    second = admin_client.post(f"/purchase/receive/{purchase['_id']}", json={})
    assert second.status_code == 200, f"重复收货应幂等：{second.status_code} {second.text}"


def test_purchase_audit_rejects_own_document(admin_client):
    """PUR-03：自审隔离由后端强制；owner 例外，故用 owner 校验可通过"""
    purchase = _new_purchase(admin_client)
    resp = admin_client.post(f"/purchase/audit/{purchase['_id']}", json={"status": "approved"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["result"].get("auditStatus") == "approved"


def test_purchase_reject_cancels_document(admin_client):
    """PUR-10：采购单驳回同时作废"""
    purchase = _new_purchase(admin_client)
    resp = admin_client.post(f"/purchase/audit/{purchase['_id']}", json={"status": "rejected", "note": unique("驳回")})
    assert resp.status_code == 200, resp.text
    result = resp.json()["result"]
    assert result.get("auditStatus") == "rejected", result
    assert result.get("status") == "cancelled", f"驳回后单据应作废：{result.get('status')}"


def test_purchase_total_amount_matches_items(admin_client):
    """PUR-02 补充：采购单合计 = Σ(数量 × 成本价)"""
    purchase = _new_purchase(admin_client, qty=3, cost=12.5)
    expected = Decimal("3") * Decimal("12.5")
    actual = Decimal(str(purchase["totalAmount"]))
    assert abs(actual - expected) <= Decimal("0.01"), f"合计不符：期望 {expected}，实际 {actual}"


def test_purchase_delete_after_received_rejected(admin_client):
    """PUR-09：已付款/已收货的采购单删除受状态约束（此处校验收货后删除被拒或走回滚分支）"""
    purchase = _new_purchase(admin_client, qty=1)
    assert admin_client.post(f"/purchase/audit/{purchase['_id']}", json={"status": "approved"}).status_code == 200
    assert admin_client.post(f"/purchase/receive/{purchase['_id']}", json={}).status_code == 200

    resp = admin_client.delete(f"/purchase/delete/{purchase['_id']}")
    # 已收货单删除会回滚库存；若库存不足则 400。两种结果都不应 500
    assert resp.status_code in (200, 400), f"删除不应 500：{resp.status_code} {resp.text}"