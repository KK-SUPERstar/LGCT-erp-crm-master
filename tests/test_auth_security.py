"""
认证与越权回归（对应审计 P0 四项）。

这些用例是「止血验证」：任何一条失败都意味着系统重新打开了接管入口。
"""
from __future__ import annotations

import pytest

pytestmark = [pytest.mark.security, pytest.mark.core]


def test_resetpassword_endpoint_disabled(client):
    """C1：自助重置端点必须停用（历史实现无 token 校验即可改任意账号密码）"""
    resp = client.post(
        "/resetpassword",
        json={"email": "someone@example.com", "token": "whatever", "password": "hacked123"},
    )
    assert resp.status_code == 410, f"重置端点应返回 410，实际 {resp.status_code}：{resp.text}"
    assert resp.json().get("success") is False


def test_password_update_requires_auth(client):
    """C2：未认证调用 password-update 必须 401"""
    resp = client.patch(
        "/admin/password-update/000000000000000000000000",
        json={"password": "hacked123"},
    )
    assert resp.status_code == 401, resp.text


def test_login_rejects_missing_fields(client):
    resp = client.post("/login", json={})
    assert resp.status_code == 400, resp.text


def test_login_error_message_is_uniform(client):
    """H2：账号不存在与密码错误必须同一文案，避免账号枚举"""
    resp = client.post(
        "/login",
        json={"email": "definitely-not-exist@example.com", "password": "wrong-password"},
    )
    assert resp.status_code == 401, f"应为 401，实际 {resp.status_code}：{resp.text}"
    message = resp.json().get("message", "")
    assert "账号或密码错误" in message, f"文案未统一，实际：{message}"
    # 不能泄漏「账号不存在」这类可用于枚举的信息
    assert "不存在" not in message
    assert "not been registered" not in message.lower()


def test_protected_entity_requires_auth(client):
    """未认证访问业务实体必须 401"""
    resp = client.get("/sale/list")
    assert resp.status_code == 401, resp.text


def test_unknown_entity_is_404(admin_client):
    resp = admin_client.get("/not_a_real_entity/list")
    assert resp.status_code == 404, resp.text


def test_search_fields_are_whitelisted(admin_client):
    """C4：search 的 fields 参数必须与实体 searchable 求交集，不能注入"""
    resp = admin_client.get(
        "/product/search",
        params={"q": "x", "fields": 'name") OR 1=1 --'},
    )
    # 非法字段被过滤后应回空列表或 200，绝不能 500
    assert resp.status_code in (200, 400), resp.text
    if resp.status_code == 200:
        assert resp.json().get("success") is True


def test_cors_not_reflected_for_unknown_origin(client):
    """H1：任意 Origin 不得被反射 + 允许凭证"""
    resp = client.get("/sale/list", headers={"Origin": "https://evil.example.com"})
    allow = resp.headers.get("access-control-allow-origin")
    assert allow != "https://evil.example.com", "CORS 反射了任意 Origin"
    assert resp.headers.get("access-control-allow-credentials") != "true" or allow is None