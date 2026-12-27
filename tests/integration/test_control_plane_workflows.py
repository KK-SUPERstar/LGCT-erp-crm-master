"""integration 层：租户流程编排的真实 HTTP 链路。

与 architecture_invariants 的分工：
  - 不变量层校验「结构上永远成立」（门禁项齐全、发布必过门禁、绑定必指向已发布版本）
  - 集成层校验「一次完整的租户流程发布确实按核心约束执行」

关键三条业务规则在这里验证：
  1. 缺少库存/财务底线动作的流程不能发布、更不能绑定；
  2. 顺序颠倒（先落账再入账）被拦；
  3. 模板升级新版本时，已绑定租户仍停在原版本。

环境变量同 test_control_plane_capabilities.py。
"""
from __future__ import annotations

import os
import uuid

import httpx
import pytest

pytestmark = [pytest.mark.integration]

BASE_URL = os.environ.get("ERP_OPS_BASE_URL", "http://127.0.0.1:8890").rstrip("/")
OPS_USER = os.environ.get("ERP_OPS_USER", "")
OPS_PASSWORD = os.environ.get("ERP_OPS_PASSWORD", "")


@pytest.fixture(scope="module")
def ops_client():
    if not OPS_USER or not OPS_PASSWORD:
        pytest.skip("需要 ERP_OPS_USER / ERP_OPS_PASSWORD 才能执行流程编排集成用例")
    try:
        client = httpx.Client(base_url=BASE_URL, timeout=30.0)
        health = client.get("/api/health")
    except Exception as exc:  # noqa: BLE001
        pytest.skip(f"控制平面不可达 {BASE_URL}: {exc}")
    if health.status_code >= 500:
        pytest.skip(f"控制平面健康检查失败：{health.status_code}")

    login = client.post(
        "/api/server-admin/env-login",
        json={"username": OPS_USER, "password": OPS_PASSWORD},
    )
    if login.status_code != 200:
        pytest.skip(f"运维登录失败（{login.status_code}），可能触发限流或凭据不符")
    token = (login.json().get("result") or {}).get("token")
    assert token, "运维登录未返回 token"
    client.headers["Authorization"] = f"Bearer {token}"
    yield client
    client.close()


@pytest.fixture(scope="module")
def template_code():
    """唯一模板编码，避免与真实租户流程互相污染。"""
    return f"it.workflow.{uuid.uuid4().hex[:8]}"


def _steps(*pairs):
    return [{"key": key, "action": action} for key, action in pairs]


FULL_FLOW = _steps(
    ("req", "purchase.create_request"),
    ("appr", "purchase.approve"),
    ("order", "purchase.create_order"),
    ("recv", "inventory.receive"),
    ("post", "inventory.post"),
    ("pay", "finance.create_payable"),
)


def _declare(client, template_code, version, steps, module="purchase"):
    return client.post(
        "/api/server-admin/workflows",
        json={
            "templateCode": template_code,
            "module": module,
            "version": version,
            "definition": {"steps": steps},
        },
    )


def test_unauthenticated_is_rejected():
    if not OPS_USER:
        pytest.skip("需要 ERP_OPS_USER 才能验证鉴权")
    with httpx.Client(base_url=BASE_URL, timeout=15.0) as c:
        resp = c.get("/api/server-admin/workflows")
    assert resp.status_code == 401


def test_action_catalog_is_seeded(ops_client):
    resp = ops_client.get("/api/server-admin/actions")
    assert resp.status_code == 200, resp.text
    codes = {item["code"] for item in resp.json()["result"]["items"]}
    for required in ("inventory.receive", "inventory.post", "finance.create_payable", "sale.check_credit"):
        assert required in codes, f"原子能力目录缺少 {required}"


def test_missing_guardrail_blocks_publish(ops_client, template_code):
    """只有申请 + 下单，没有入库与财务：可存草稿，不能发布。"""
    resp = _declare(
        ops_client,
        template_code,
        "0.9.0",
        _steps(("req", "purchase.create_request"), ("order", "purchase.create_order")),
    )
    assert resp.status_code == 200, resp.text
    result = resp.json()["result"]
    assert result["gatePassed"] is False
    failed = {item["key"] for item in result["gate"] if not item["passed"]}
    assert "guardrails-present" in failed, failed

    published = ops_client.post(
        "/api/server-admin/workflows/publish",
        json={"templateCode": template_code, "version": "0.9.0"},
    )
    assert published.status_code == 409, f"缺底线动作仍可发布：{published.status_code}"

    bound = ops_client.post(
        "/api/server-admin/workflows/bind",
        json={"templateCode": template_code, "version": "0.9.0", "tenantId": "it-tenant"},
    )
    assert bound.status_code == 409, f"草稿版本可绑定：{bound.status_code}"


def test_wrong_order_is_rejected(ops_client, template_code):
    """先落应付再入库，属于账实不一致，必须拦。"""
    resp = _declare(
        ops_client,
        template_code,
        "0.9.1",
        _steps(
            ("req", "purchase.create_request"),
            ("pay", "finance.create_payable"),
            ("post", "inventory.post"),
            ("recv", "inventory.receive"),
        ),
    )
    assert resp.status_code == 200, resp.text
    failed = {item["key"] for item in resp.json()["result"]["gate"] if not item["passed"]}
    assert "guardrail-order" in failed, failed


def test_unknown_action_is_rejected(ops_client, template_code):
    resp = _declare(
        ops_client,
        template_code,
        "0.9.2",
        FULL_FLOW + [{"key": "ghost", "action": "purchase.not_implemented"}],
    )
    assert resp.status_code == 200, resp.text
    failed = {item["key"] for item in resp.json()["result"]["gate"] if not item["passed"]}
    assert "actions-registered" in failed, failed


def test_full_flow_publish_and_bind(ops_client, template_code):
    """合规流程：门禁全绿 → 发布 → 绑定租户 → 运行时解析到同一版本。"""
    resp = _declare(ops_client, template_code, "1.0.0", FULL_FLOW)
    assert resp.status_code == 200, resp.text
    assert resp.json()["result"]["gatePassed"] is True, resp.json()["result"]["gate"]

    published = ops_client.post(
        "/api/server-admin/workflows/publish",
        json={"templateCode": template_code, "version": "1.0.0"},
    )
    assert published.status_code == 200, published.text
    assert published.json()["result"]["alreadyPublished"] is False

    bound = ops_client.post(
        "/api/server-admin/workflows/bind",
        json={"templateCode": template_code, "version": "1.0.0", "tenantId": "it-tenant"},
    )
    assert bound.status_code == 200, bound.text

    resolved = ops_client.get(
        "/api/server-admin/workflows/bind",
        params={"templateCode": template_code, "tenantId": "it-tenant"},
    )
    assert resolved.status_code == 200, resolved.text
    body = resolved.json()["result"]
    assert body["version"] == "1.0.0"
    assert len(body["definition"]["steps"]) == len(FULL_FLOW)


def test_new_version_does_not_move_existing_binding(ops_client, template_code):
    """平台发布 2.0.0 后，已绑定租户仍然停在 1.0.0。"""
    shorter = _steps(
        ("req", "purchase.create_request"),
        ("recv", "inventory.receive"),
        ("post", "inventory.post"),
        ("pay", "finance.create_payable"),
    )
    resp = _declare(ops_client, template_code, "2.0.0", shorter)
    assert resp.status_code == 200, resp.text
    assert resp.json()["result"]["gatePassed"] is True
    published = ops_client.post(
        "/api/server-admin/workflows/publish",
        json={"templateCode": template_code, "version": "2.0.0"},
    )
    assert published.status_code == 200, published.text

    resolved = ops_client.get(
        "/api/server-admin/workflows/bind",
        params={"templateCode": template_code, "tenantId": "it-tenant"},
    )
    assert resolved.json()["result"]["version"] == "1.0.0", "新版本自动改写了租户绑定"


def test_published_version_is_frozen(ops_client, template_code):
    """已发布版本原地改定义必须 409，避免静默篡改在途流程。"""
    resp = _declare(ops_client, template_code, "1.0.0", FULL_FLOW)
    assert resp.status_code == 409, resp.text


def test_unbound_tenant_returns_404(ops_client, template_code):
    resp = ops_client.get(
        "/api/server-admin/workflows/bind",
        params={"templateCode": template_code, "tenantId": "it-tenant-unknown"},
    )
    assert resp.status_code == 404
