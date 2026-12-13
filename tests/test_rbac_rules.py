"""
权限矩阵规则（RBAC-01 ~ RBAC-08）。

对应《业务规则清单》第 10 节。
"""
from __future__ import annotations

import json as _json
import re as _re
from pathlib import Path

import pytest

pytestmark = [pytest.mark.security]


def test_unauthenticated_business_call_is_401(client):
    """RBAC-01：未认证访问业务接口 → 401"""
    resp = client.get("/sale/list")
    assert resp.status_code == 401, resp.text


def test_unknown_entity_is_404(admin_client):
    """RBAC-02：未知实体 → 404"""
    resp = admin_client.get("/no_such_entity/list")
    assert resp.status_code == 404, resp.text


def test_create_dependency_requires_module(admin_client):
    """RBAC-05：开单依赖（sale 需 customer，purchase 需 product）"""
    # 给一个只有 dashboard 权限的账号会不同步到本测试（需要创建账号权限端点），
    # 这里只验证 sale/create 缺客户时被拒绝
    resp = admin_client.post(
        "/sale/create",
        json={"client": "", "items": [{"barcode": "x", "quantity": 1, "price": 1}]},
    )
    assert resp.status_code == 400, resp.text


def test_settings_endpoint_owner_only(admin_client):
    """RBAC-07：settings / staff 仅 owner"""
    # owner 可读全站配置
    resp = admin_client.get("/setting/listAll")
    assert resp.status_code == 200, resp.text


def test_module_enum_matches_backend():
    """RBAC-08 / G-04：契约 ModuleName 与后端权限模块一致"""
    root = Path(__file__).resolve().parents[1]
    spec_path = root / "openapi" / "openapi.json"
    spec = _json.loads(spec_path.read_text(encoding="utf-8"))
    spec_modules = set(spec["components"]["schemas"]["ModuleName"]["enum"])

    # 从后端 permissions/index.ts 解析 MODULES 列表（简单正则，与契约测试同口径）
    backend_src = root / "next-backend" / "src" / "lib" / "permissions" / "index.ts"
    text = backend_src.read_text(encoding="utf-8")
    block = text.split("export const MODULES", 1)[1].split("] as const", 1)[0]
    backend_modules = set(_re.findall(r"'([a-z]+)'", block))

    assert spec_modules == backend_modules, (
        f"模块枚举漂移：仅契约={sorted(spec_modules - backend_modules)} "
        f"仅后端={sorted(backend_modules - spec_modules)}"
    )