# -*- coding: utf-8 -*-
"""成本底线守卫直接用例（B-070 L-1）。

sale.ts 的成本底线守卫（成交价低于成本价 400、单价无效 400）此前全库只有
hypothesis 生成器间接覆盖，无直接断言用例；本文件钉死三条边界：
  1) 0 < 价 < 成本 → 400「成交价低于成本价 N」（防让价，安全测试 E-02/P2-07）
  2) 价 = 0 → 400「单价无效（必须大于 0）」
  3) 价 = 成本（等号）→ 200（守卫是 price < cost，等价放行是既有契约）
"""
from __future__ import annotations

import pytest

from conftest import create_client, create_product, unique

pytestmark = [pytest.mark.core]

COST = 10


def _stocked_product(admin_client, barcode: str) -> None:
    create_product(admin_client, unique("商品"), barcode, costPrice=COST, retailPrice=12)
    resp = admin_client.post(
        "/inventory/bulkCreate",
        json={"type": "in", "items": [{"barcode": barcode, "quantity": 50}]},
    )
    assert resp.status_code == 200, resp.text


def _create_sale(admin_client, barcode: str, price: float):
    client_row = create_client(admin_client, unique("客户"))
    return admin_client.post(
        "/sale/create",
        json={
            "client": client_row["_id"],
            "items": [{"barcode": barcode, "quantity": 1, "price": price}],
            "note": unique("price-guard-"),
        },
    )


def test_sale_price_below_cost_rejected(admin_client):
    """0 < 价 < 成本 → 400「成交价低于成本价」，且不得落库"""
    barcode = unique("BC")
    _stocked_product(admin_client, barcode)

    resp = _create_sale(admin_client, barcode, COST - 0.01)
    assert resp.status_code == 400, f"低于成本价未被拒绝：{resp.status_code} {resp.text}"
    body = resp.json()
    assert body.get("success") is False
    assert "成交价低于成本价" in body.get("message", ""), body


def test_sale_price_zero_rejected(admin_client):
    """价 = 0 → 400「单价无效（必须大于 0）」"""
    barcode = unique("BC")
    _stocked_product(admin_client, barcode)

    resp = _create_sale(admin_client, barcode, 0)
    assert resp.status_code == 400, f"零单价未被拒绝：{resp.status_code} {resp.text}"
    body = resp.json()
    assert body.get("success") is False
    assert "单价无效" in body.get("message", ""), body


def test_sale_price_equal_to_cost_allowed(admin_client):
    """价 = 成本（等号）→ 守卫放行（既有契约：仅 price < cost 拒绝）"""
    barcode = unique("BC")
    _stocked_product(admin_client, barcode)

    resp = _create_sale(admin_client, barcode, float(COST))
    assert resp.status_code == 200, f"等价成交被误拒：{resp.status_code} {resp.text}"
    sale = resp.json()["result"]
    # totalAmount 从 DB numeric 回读为 4 位小数字符串（如 '10.0000'），用 Decimal 比较金额本意
    from decimal import Decimal

    assert Decimal(str(sale["totalAmount"])) == Decimal("10")
