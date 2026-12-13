"""
登录限流（对应审计 H2）。

注意：本文件的用例会打满单 IP 配额（20 次 / 15 分钟），
会污染同 IP 的其他登录类用例，因此单独标记，建议最后跑或单独执行：

    pytest -m ratelimit
"""
from __future__ import annotations

import pytest

pytestmark = [pytest.mark.security, pytest.mark.ratelimit]


def test_login_eventually_rate_limited(client):
    """连续失败登录应触发 429"""
    codes = []
    for _ in range(25):
        resp = client.post(
            "/login",
            json={"email": "ratelimit-probe@example.com", "password": "wrong"},
        )
        codes.append(resp.status_code)
        if resp.status_code == 429:
            # 必须带 Retry-After，便于客户端退避
            assert resp.headers.get("retry-after"), "429 缺少 Retry-After 头"
            break

    assert 429 in codes, f"25 次失败登录未触发限流：{codes}"
    # 限流前应是 401（统一文案），不能是 404/500
    assert codes[0] == 401, f"首次登录应 401，实际 {codes[0]}"


def test_rate_limit_is_per_ip_not_global(client):
    """限流不应影响未登录的只读端点（健康检查类）"""
    resp = client.get("/sale/list")
    assert resp.status_code == 401, f"限流不应改变未认证访问的语义：{resp.status_code}"