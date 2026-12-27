"""integration 层：能力注册中心的真实 HTTP 链路。

与 architecture_invariants 的分工：
  - 不变量层校验「结构上永远成立」
  - 集成层校验「一次完整发布流程确实按门禁执行」

环境变量：
  ERP_OPS_BASE_URL   控制平面后端，默认 http://127.0.0.1:8890
  ERP_OPS_USER       运维账号（OPS_ADMIN_USER）
  ERP_OPS_PASSWORD   运维口令
  ERP_DATABASE       用于收尾清理测试数据；未设置时保留数据并标注唯一 code

未配置时 skip，不 fail：本地无服务也能跑通静态不变量。
"""
from __future__ import annotations

import os
import time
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
        pytest.skip("需要 ERP_OPS_USER / ERP_OPS_PASSWORD 才能执行控制平面集成用例")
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
def scratch_capability():
    """唯一能力编码，避免与真实登记互相污染。"""
    return f"it.capability.{uuid.uuid4().hex[:8]}"


CONTRACT_OK = {
    "backend": {"apiPaths": ["/api/approval/list"], "requiresMigration": "002_tenant_isolation"},
    "frontend": {
        "minFrontendVersion": "1.0.0",
        "components": ["cap.it.dynamic-table"],
        "pageSchemaKey": "it.capability",
    },
    "permission": {"module": "finance", "action": "approve"},
    "compatibility": {"minBackendVersion": "0.0.1"},
}


def _declare(client, code, contract, version="1.0.0"):
    return client.post(
        "/api/server-admin/capabilities",
        json={"code": code, "name": "集成测试能力", "kind": "business", "version": version, "contract": contract},
    )


def test_unauthenticated_is_rejected():
    """无 token 访问登记表必须 401。"""
    if not OPS_USER:
        pytest.skip("需要 ERP_OPS_USER 才能验证鉴权")
    with httpx.Client(base_url=BASE_URL, timeout=15.0) as c:
        resp = c.get("/api/server-admin/capabilities")
    assert resp.status_code == 401, f"期望 401，实际 {resp.status_code}"


def test_gate_blocks_until_frontend_reports(ops_client, scratch_capability):
    """前端未上报时：门禁失败 → 不能发布 → 不能启用。"""
    declared = _declare(ops_client, scratch_capability, CONTRACT_OK)
    assert declared.status_code == 200, declared.text
    result = declared.json()["result"]
    assert result["gatePassed"] is False, "前端未上报时门禁不应通过"

    failed = {item["key"] for item in result["gate"] if not item["passed"]}
    assert "frontend-version" in failed or "frontend-components" in failed, failed

    published = ops_client.post(
        "/api/server-admin/capabilities/publish",
        json={"capabilityId": result["capabilityId"], "version": "1.0.0"},
    )
    assert published.status_code == 409, f"门禁未过仍可发布：{published.status_code}"

    activated = ops_client.post(
        "/api/server-admin/capabilities/activate",
        json={"capabilityId": result["capabilityId"], "version": "1.0.0", "tenantId": "it-tenant"},
    )
    assert activated.status_code in (404, 409), f"未发布版本可启用：{activated.status_code}"


def test_full_flow_after_registry_report(ops_client, scratch_capability):
    """补齐前端上报后：门禁全过 → 发布 → 租户启用。"""
    report = ops_client.post(
        "/api/server-admin/frontend-registry",
        json={"appVersion": "1.0.0", "components": ["cap.it.dynamic-table"], "reporter": "pytest"},
    )
    assert report.status_code == 200, report.text

    declared = _declare(ops_client, scratch_capability, CONTRACT_OK)
    assert declared.status_code == 200, declared.text
    result = declared.json()["result"]
    assert result["gatePassed"] is True, result["gate"]
    capability_id = result["capabilityId"]

    published = ops_client.post(
        "/api/server-admin/capabilities/publish",
        json={"capabilityId": capability_id, "version": "1.0.0"},
    )
    assert published.status_code == 200, published.text
    assert published.json()["result"]["alreadyPublished"] is False

    again = ops_client.post(
        "/api/server-admin/capabilities/publish",
        json={"capabilityId": capability_id, "version": "1.0.0"},
    )
    assert again.status_code == 200 and again.json()["result"]["alreadyPublished"] is True, again.text

    activated = ops_client.post(
        "/api/server-admin/capabilities/activate",
        json={"capabilityId": capability_id, "version": "1.0.0", "tenantId": "it-tenant"},
    )
    assert activated.status_code == 200, activated.text
    assert activated.json()["result"]["enabled"] is True


def test_illegal_tenant_is_rejected(ops_client, scratch_capability):
    """租户标识必须可安全落地，非法值直接 400。"""
    listed = ops_client.get("/api/server-admin/capabilities").json()["result"]["items"]
    mine = next((item for item in listed if item["code"] == scratch_capability), None)
    if not mine:
        pytest.skip("上一条用例未成功登记能力，跳过")

    resp = ops_client.post(
        "/api/server-admin/capabilities/activate",
        json={"capabilityId": mine["id"], "version": "1.0.0", "tenantId": "bad tenant!"},
    )
    assert resp.status_code == 400, f"非法租户未被拒绝：{resp.status_code}"


def test_published_contract_is_frozen(ops_client, scratch_capability):
    """已发布版本原地改契约必须 409。"""
    listed = ops_client.get("/api/server-admin/capabilities").json()["result"]["items"]
    mine = next((item for item in listed if item["code"] == scratch_capability), None)
    if not mine:
        pytest.skip("上一条用例未成功登记能力，跳过")

    changed = dict(CONTRACT_OK)
    changed["compatibility"] = {"minBackendVersion": "9.9.9"}
    resp = _declare(ops_client, scratch_capability, changed)
    assert resp.status_code == 409, f"已发布契约被原地修改：{resp.status_code}"
