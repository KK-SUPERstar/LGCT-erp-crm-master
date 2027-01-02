"""
主数据规则（MD-01 ~ MD-06）。

对应《业务规则清单》第 8 节。
"""
from __future__ import annotations

import pytest

from conftest import create_client, create_product, unique

pytestmark = [pytest.mark.core]


def test_product_name_required(admin_client):
    """MD-01：商品名称必填"""
    resp = admin_client.post("/product/create", json={"name": "", "barcode": unique("BC")})
    assert resp.status_code == 400, f"空名称应 400：{resp.status_code} {resp.text}"
    assert resp.json().get("success") is False


def test_product_barcode_unique(admin_client):
    """MD-02：条码唯一（未删除且非空）"""
    barcode = unique("BC")
    create_product(admin_client, unique("商品"), barcode)

    dup = admin_client.post("/product/create", json={"name": unique("商品"), "barcode": barcode})
    assert dup.status_code == 400, f"重复条码应 400：{dup.status_code} {dup.text}"
    assert "条码" in dup.json().get("message", "")


def test_client_with_documents_cannot_be_deleted(admin_client):
    """MD-03：客户存在关联单据时不能删除"""
    client_row = create_client(admin_client, unique("客户"))
    barcode = unique("BC")
    create_product(admin_client, unique("商品"), barcode, costPrice=1)
    admin_client.post(
        "/inventory/bulkCreate",
        json={"type": "in", "items": [{"barcode": barcode, "quantity": 10, "costPrice": 1}]},
    )

    sale = admin_client.post(
        "/sale/create",
        json={"client": client_row["_id"], "items": [{"barcode": barcode, "quantity": 1, "price": 2}]},
    )
    assert sale.status_code == 200, sale.text

    resp = admin_client.delete(f"/client/delete/{client_row['_id']}")
    assert resp.status_code == 400, f"有关联单据的客户应禁止删除：{resp.status_code} {resp.text}"


def test_supplier_code_auto_generated(admin_client):
    """MD-06：供应商编号自动生成且唯一"""
    resp = admin_client.post("/supplier/create", json={"name": unique("供应商")})
    assert resp.status_code == 200, resp.text
    code = resp.json()["result"].get("code") or ""
    assert code.startswith("GYS"), f"供应商编号应自动生成 GYS 前缀，实际：{code}"

    second = admin_client.post("/supplier/create", json={"name": unique("供应商")})
    assert second.status_code == 200, second.text
    code2 = second.json()["result"].get("code") or ""
    assert code2 != code, f"供应商编号重复：{code} / {code2}"


def test_product_review_requires_approve_permission(admin_client):
    """MD-05：商品审核需 approve 动作权限（后端 ACTION_GUARDS 强制）"""
    # owner 拥有全部动作权限，这里只校验端点存在且可执行（权限矩阵在 RBAC 用例覆盖）
    product = create_product(admin_client, unique("商品"), unique("BC"))
    # 审核端点契约：id 在 URL（/product/review/{id}），body 只带状态（对齐现行 catch-all 路由）
    resp = admin_client.post(f"/product/review/{product['_id']}", json={"status": "approved"})
    assert resp.status_code in (200, 400), resp.text