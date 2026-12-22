"""
Hypothesis 状态机测试：自动生成操作序列，寻找规则漏洞。

业务单据是状态机（pending → confirmed → delivered → paid / cancelled）。
属性测试的价值在于：人工很难穷举「审核 → 出库 → 退货 → 收款 → 作废」的所有交错顺序，
而攻击者/误操作会。

不变量：
  1. 任意操作序列都不得产生 5xx（服务端异常 = 潜在数据不一致）
  2. 已作废单据的后续业务动作必须被拒绝
  3. 收款不得超过应收
"""
from __future__ import annotations

import pytest
from hypothesis import given, settings, strategies as st

from conftest import create_client, create_product, unique

pytestmark = [pytest.mark.core, pytest.mark.slow]

MAX_EXAMPLES = 6

ACTIONS = ["audit", "delivery", "pay", "return", "cancel"]


def _setup(admin_client) -> tuple[str, str]:
    """建商品 + 垫库存 + 建客户，返回 (barcode, client_id)"""
    barcode = unique("BC")
    create_product(admin_client, unique("商品"), barcode, costPrice=10)
    admin_client.post(
        "/inventory/bulkCreate",
        json={"type": "in", "items": [{"barcode": barcode, "quantity": 100, "costPrice": 10}]},
    )
    client_row = create_client(admin_client, unique("客户"))
    return barcode, client_row["_id"]


def _apply(admin_client, action: str, ctx: dict) -> int:
    """执行一个动作，返回 HTTP 状态码；ctx 保存单据状态"""
    if action == "audit":
        resp = admin_client.post(
            "/sale/create",
            json={
                "client": ctx["client_id"],
                "items": [{"barcode": ctx["barcode"], "quantity": 1, "price": 12}],
            },
        )
        if resp.status_code == 200:
            ctx["sale_id"] = resp.json()["result"]["_id"]
            ctx["total"] = resp.json()["result"]["totalAmount"]
        return resp.status_code

    sale_id = ctx.get("sale_id")
    if not sale_id:
        return 404  # 没有单据，动作无对象

    if action == "delivery":
        return admin_client.patch(f"/sale/delivery/{sale_id}").status_code
    if action == "pay":
        return admin_client.post(
            "/payment/create",
            json={"sale": sale_id, "client": ctx["client_id"], "amount": 1},
        ).status_code
    if action == "return":
        return admin_client.post(
            "/salesreturn/create",
            json={
                "sale": sale_id,
                "client": ctx["client_id"],
                "items": [{"barcode": ctx["barcode"], "quantity": 1, "price": 12}],
            },
        ).status_code
    if action == "cancel":
        return admin_client.delete(f"/sale/delete/{sale_id}").status_code
    return 400


@given(actions=st.lists(st.sampled_from(ACTIONS), min_size=1, max_size=5))
@settings(max_examples=MAX_EXAMPLES, deadline=None)
def test_no_server_error_for_any_sequence(actions, admin_client):
    """不变量 1：任意操作序列都不得 5xx"""
    barcode, client_id = _setup(admin_client)
    ctx = {"barcode": barcode, "client_id": client_id}

    codes = [_apply(admin_client, a, ctx) for a in actions]
    unexpected = [c for c in codes if c >= 500]
    assert not unexpected, (
        f"操作序列 {actions} 触发服务端异常：{codes}（服务端 500 通常意味着事务/约束漏洞）"
    )


@given(extra=st.lists(st.sampled_from(ACTIONS), min_size=1, max_size=3))
@settings(max_examples=MAX_EXAMPLES, deadline=None)
def test_cancelled_sale_rejects_delivery(extra, admin_client):
    """不变量 2：作废后的出库/收款必须被拒绝"""
    barcode, client_id = _setup(admin_client)
    ctx = {"barcode": barcode, "client_id": client_id}
    assert _apply(admin_client, "audit", ctx) == 200
    assert _apply(admin_client, "cancel", ctx) == 200

    for action in extra:
        if action in ("audit", "cancel"):
            continue  # audit 会创建新单，cancel 会再次删除，跳过
        code = _apply(admin_client, action, ctx)
        if action in ("delivery", "pay", "return"):
            assert code in (400, 404), (
                f"已作废单据的 {action} 未被拒绝：{code}"
            )


@given(amount=st.floats(min_value=1.0, max_value=1e6, allow_nan=False, allow_infinity=False))
@settings(max_examples=MAX_EXAMPLES, deadline=None)
def test_overpayment_rejected(amount, admin_client):
    """不变量 3：收款不得超过应收"""
    barcode, client_id = _setup(admin_client)
    ctx = {"barcode": barcode, "client_id": client_id}
    assert _apply(admin_client, "audit", ctx) == 200

    resp = admin_client.post(
        "/payment/create",
        json={"sale": ctx["sale_id"], "client": client_id, "amount": round(amount, 2)},
    )
    # 首笔收款若金额大于应收（12）必须拒绝
    if amount > 12.01:
        assert resp.status_code == 400, (
            f"超收 {amount} 未被拒绝：{resp.status_code} {resp.text}"
        )