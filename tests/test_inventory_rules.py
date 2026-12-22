"""
库存规则（对应审计 B1 / B2 / B8）。

覆盖：负库存、可用库存口径、批量导入部分成功语义。
"""
from __future__ import annotations

import pytest

from conftest import create_product, unique

pytestmark = [pytest.mark.core]


def test_manual_outbound_cannot_go_negative(admin_client):
    """B2：手工出库不得把库存扣成负数"""
    barcode = unique("BC")
    product = create_product(admin_client, unique("商品"), barcode, costPrice=10)
    stock = float(product.get("stock") or 0)
    assert stock == 0, f"新建商品库存应为 0，实际 {stock}"

    resp = admin_client.post(
        "/inventory/create",
        json={"product": product["_id"], "type": "out", "quantity": 1, "unitCost": 10},
    )
    assert resp.status_code == 202, f"超量出库应 202，实际 {resp.status_code}：{resp.text}"
    assert resp.json().get("success") is False


def test_bulk_import_reports_partial_success(admin_client):
    """B8：批量导入部分失败必须显式标记 partial，不能一律报成功"""
    good = unique("BC-GOOD")
    create_product(admin_client, unique("商品"), good, costPrice=10)

    # 第二条：条码不存在且无商品名称 → 必然失败
    resp = admin_client.post(
        "/inventory/bulkCreate",
        json={
            "type": "in",
            "items": [
                {"barcode": good, "quantity": 5, "costPrice": 10},
                {"barcode": unique("BC-REAL-MISSING"), "quantity": 5},
            ],
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    result = body.get("result", {})

    assert result.get("failCount", 0) >= 1, f"应至少 1 条失败：{result}"
    assert result.get("successCount", 0) >= 1, f"应至少 1 条成功：{result}"
    # 部分成功必须打标（前端据此给 warning 而非 success）
    assert result.get("partial") is True or body.get("partial") is True, f"缺少 partial 标记：{body}"
    assert "部分成功" in body.get("message", ""), f"文案未体现部分成功：{body.get('message')}"


def test_manual_inbound_increases_stock(admin_client):
    barcode = unique("BC")
    product = create_product(admin_client, unique("商品"), barcode, costPrice=10)
    before = float(product.get("stock") or 0)

    resp = admin_client.post(
        "/inventory/create",
        json={"product": product["_id"], "type": "in", "quantity": 7, "unitCost": 10},
    )
    assert resp.status_code == 200, resp.text

    after = admin_client.get(f"/product/read/{product['_id']}")
    assert after.status_code == 200, after.text
    new_stock = float(after.json()["result"].get("stock") or 0)
    assert abs(new_stock - (before + 7)) < 0.0001, f"入库后库存不符：{before} -> {new_stock}"


def test_outbound_uses_stock_only_not_reserved(admin_client):
    """B1：可用库存统一口径为 stock（reserved 已停用），不应因 reserved 误判"""
    barcode = unique("BC")
    product = create_product(admin_client, unique("商品"), barcode, costPrice=10)
    pid = product["_id"]

    admin_client.post(
        "/inventory/create",
        json={"product": pid, "type": "in", "quantity": 3, "unitCost": 10},
    )
    # 连续出库 3 次应全部成功（每次 1 件），第 4 次失败
    for _ in range(3):
        ok = admin_client.post(
            "/inventory/create",
            json={"product": pid, "type": "out", "quantity": 1, "unitCost": 10},
        )
        assert ok.status_code == 200, f"第 1-3 次出库应成功：{ok.status_code} {ok.text}"

    fourth = admin_client.post(
        "/inventory/create",
        json={"product": pid, "type": "out", "quantity": 1, "unitCost": 10},
    )
    assert fourth.status_code == 202, f"第 4 次出库应失败：{fourth.status_code} {fourth.text}"