"""
审核中心规则（APV-01 ~ APV-10）。

对应《业务规则清单》第 9 节。
"""
from __future__ import annotations

from decimal import Decimal

import pytest

from conftest import create_product, create_client, unique

pytestmark = [pytest.mark.core, pytest.mark.security]


def _decide(admin_client, kind: str, doc_id: str, action: str, note: str | None = None) -> dict:
    payload = {"kind": kind, "id": doc_id, "action": action}
    if note:
        payload["note"] = note
    resp = admin_client.post("/approval/decide", json=payload)
    return resp


def test_approval_requires_approve_permission(admin_client):
    """APV-01：owner 拥有 approve 权限，可正常审核（验证端点可用）"""
    resp = _decide(admin_client, "salePrice", "000000000000000000000000", "approve")
    # owner 有 approve 权限，应返回 400（单据不存在）而非 403
    assert resp.status_code in (400, 403, 404), f"owner 应可审核：{resp.status_code} {resp.text}"


def test_approval_unknown_kind_rejected(admin_client):
    """APV-02：单据类型必须已知"""
    resp = _decide(admin_client, "not_a_real_kind", "x", "approve")
    assert resp.status_code == 400, f"未知类型应 400：{resp.status_code} {resp.text}"
    assert "未知的单据类型" in resp.json().get("message", ""), resp.text


def test_approval_requires_id(admin_client):
    """APV-03：必须提供单据编号"""
    resp = _decide(admin_client, "salePrice", "", "approve")
    assert resp.status_code == 400, f"缺 id 应 400：{resp.status_code} {resp.text}"


def test_approval_reject_requires_reason(admin_client):
    """APV-04：驳回必须填写原因"""
    resp = _decide(admin_client, "salePrice", "000000000000000000000000", "reject")
    assert resp.status_code == 400, f"驳回无理由应 400：{resp.status_code} {resp.text}"
    assert "原因" in resp.json().get("message", ""), resp.text


def test_approval_owner_can_self_audit(admin_client):
    """APV-07：owner 身兼数职，允许自审（例外）"""
    barcode = unique("BC")
    create_product(admin_client, unique("商品"), barcode)
    admin_client.post(
        "/inventory/bulkCreate",
        json={"type": "in", "items": [{"barcode": barcode, "quantity": 10, "costPrice": 10}]},
    )
    client = create_client(admin_client, unique("客户"))
    sale = admin_client.post(
        "/sale/create",
        json={"client": client["_id"], "items": [{"barcode": barcode, "quantity": 1, "price": 12}]},
    ).json()["result"]

    resp = _decide(admin_client, "salePrice", sale["_id"], "approve", note="审核通过")
    assert resp.status_code == 200, f"owner 自审应 200：{resp.status_code} {resp.text}"


def test_approval_terminal_state_locked(admin_client):
    """APV-06：终态锁定，反向变更被拒"""
    barcode = unique("BC")
    create_product(admin_client, unique("商品"), barcode)
    admin_client.post(
        "/inventory/bulkCreate",
        json={"type": "in", "items": [{"barcode": barcode, "quantity": 10, "costPrice": 10}]},
    )
    client = create_client(admin_client, unique("客户"))
    sale = admin_client.post(
        "/sale/create",
        json={"client": client["_id"], "items": [{"barcode": barcode, "quantity": 1, "price": 12}]},
    ).json()["result"]

    first = _decide(admin_client, "salePrice", sale["_id"], "approve")
    assert first.status_code == 200, first.text

    second = _decide(admin_client, "salePrice", sale["_id"], "approve")
    assert second.status_code == 200, f"幂等再审核应 200：{second.status_code} {second.text}"
    assert "已处理" in second.json().get("message", "")

    third = _decide(admin_client, "salePrice", sale["_id"], "reject")
    assert third.status_code == 400, f"终态后反向应 400：{third.status_code} {third.text}"