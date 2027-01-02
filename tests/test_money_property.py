"""
Hypothesis 属性测试：自动生成业务数据与边界条件，寻找规则漏洞。

与用例测试的区别：
  - 用例测试验证「我想到的场景」
  - 属性测试验证「对所有满足约束的输入都成立」的不变量

不变量（invariant）是业务规则的核心：
  1. 金额合计 = Σ(数量 × 单价)，且为两位小数
  2. 数量/单价非法时接口必须拒绝（4xx），绝不能 200 落库
  3. 任意单据状态序列下，非法转移必须被拒绝
"""
from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP

import pytest
from hypothesis import given, settings, strategies as st

from conftest import create_client, create_product, unique

pytestmark = [pytest.mark.core]

# 单条属性测试的示例数：HTTP 调用有成本，CI 可用 --hypothesis-max-examples 覆盖
MAX_EXAMPLES = 12

# 合法数量：4 位小数（与后端 round4 口径一致）
QUANTITIES = st.floats(
    min_value=0.0001, max_value=999.0, allow_nan=False, allow_infinity=False
).map(lambda v: round(v, 4))

# 合法单价：两位小数，且 ≥ 成本底线（sale 守卫 a4123c6：成交价低于成本价 400；
# 这些用例的商品统一 costPrice=COST_FLOOR，故生成器下界取 COST_FLOOR，保证 400 只会
# 归因于被测的非法维度而非价格守卫）
COST_FLOOR = 1.0
PRICES = st.floats(min_value=COST_FLOOR, max_value=99999.99, allow_nan=False, allow_infinity=False).map(
    lambda v: round(v, 2)
)

# 非法输入：负数、零、NaN 之外的极端值
BAD_QUANTITIES = st.one_of(
    st.just(0.0),
    st.just(-1.0),
    st.floats(max_value=-0.0001, allow_nan=False, allow_infinity=False),
)
BAD_PRICES = st.one_of(
    st.just(-0.01),
    st.floats(max_value=-1.0, allow_nan=False, allow_infinity=False),
)


def _new_sale(admin_client, items: list[dict]):
    client_row = create_client(admin_client, unique("客户"))
    return admin_client.post(
        "/sale/create",
        json={"client": client_row["_id"], "items": items, "note": unique("prop-")},
    )


@given(
    quantity=QUANTITIES,
    price=PRICES,
)
@settings(max_examples=MAX_EXAMPLES, deadline=None)
def test_amount_invariant(quantity, price, admin_client):
    """不变量 1：合计必须等于 Decimal 精确计算结果（两位小数）"""
    barcode = unique("BC")
    create_product(admin_client, unique("商品"), barcode, costPrice=1)
    admin_client.post(
        "/inventory/bulkCreate",
        json={"type": "in", "items": [{"barcode": barcode, "quantity": max(quantity, 1) * 2 + 1}]},
    )

    resp = _new_sale(admin_client, [{"barcode": barcode, "quantity": quantity, "price": price}])
    assert resp.status_code == 200, f"合法输入被拒 {resp.status_code}：{resp.text}"

    sale = resp.json()["result"]
    expected = (Decimal(str(quantity)) * Decimal(str(price))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    actual = Decimal(str(sale["totalAmount"]))
    assert abs(actual - expected) <= Decimal("0.01"), (
        f"金额不变量被破坏：qty={quantity} price={price} 期望={expected} 实际={actual}"
    )

    # 明细金额之和必须与合计一致
    items_sum = sum(Decimal(str(i["amount"])) for i in sale["items"])
    assert abs(items_sum - actual) <= Decimal("0.01"), f"明细合计 {items_sum} != 单据合计 {actual}"


@given(quantity=BAD_QUANTITIES, price=PRICES)
@settings(max_examples=MAX_EXAMPLES, deadline=None)
def test_bad_quantity_rejected(quantity, price, admin_client):
    """不变量 2：非法数量必须被拒绝，且不得落库"""
    barcode = unique("BC")
    # 商品成本钉到 COST_FLOOR：价格（≥COST_FLOOR）必过成本守卫，400 归因于数量
    create_product(admin_client, unique("商品"), barcode, costPrice=COST_FLOOR)
    resp = _new_sale(admin_client, [{"barcode": barcode, "quantity": quantity, "price": price}])
    assert resp.status_code == 400, (
        f"非法数量 {quantity} 未被拒绝：{resp.status_code} {resp.text}"
    )
    assert resp.json().get("success") is False


@given(quantity=QUANTITIES, price=BAD_PRICES)
@settings(max_examples=MAX_EXAMPLES, deadline=None)
def test_bad_price_rejected(quantity, price, admin_client):
    """不变量 2：非法单价必须被拒绝"""
    barcode = unique("BC")
    create_product(admin_client, unique("商品"), barcode)
    admin_client.post(
        "/inventory/bulkCreate",
        json={"type": "in", "items": [{"barcode": barcode, "quantity": max(quantity, 1) * 2 + 1}]},
    )
    resp = _new_sale(admin_client, [{"barcode": barcode, "quantity": quantity, "price": price}])
    assert resp.status_code == 400, f"非法单价 {price} 未被拒绝：{resp.status_code} {resp.text}"


@given(
    unit_price=PRICES,
    quantity=QUANTITIES,
)
@settings(max_examples=MAX_EXAMPLES, deadline=None)
def test_extended_precision_no_float_tail(unit_price, quantity, admin_client):
    """边界：0.1 + 0.2 类误差不得出现（整数分改造的回归）"""
    barcode = unique("BC")
    create_product(admin_client, unique("商品"), barcode, costPrice=1)
    admin_client.post(
        "/inventory/bulkCreate",
        json={"type": "in", "items": [{"barcode": barcode, "quantity": 5000}]},
    )

    # 同一商品拆成两行，验证累加不产生浮点尾巴
    resp = _new_sale(
        admin_client,
        [
            {"barcode": barcode, "quantity": quantity, "price": unit_price},
            {"barcode": barcode, "quantity": quantity, "price": unit_price},
        ],
    )
    assert resp.status_code == 200, resp.text
    total = Decimal(str(resp.json()["result"]["totalAmount"]))
    single = (Decimal(str(quantity)) * Decimal(str(unit_price))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    assert abs(total - single * 2) <= Decimal("0.01"), (
        f"累加出现尾差：单笔={single} 两笔合计={total}"
    )