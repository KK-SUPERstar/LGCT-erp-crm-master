"""接口契约：控制平面接口必须鉴权，能力声明的 API 必须真实存在。

对应风险：管理端声明了一个后端根本没有（或已被重命名）的接口，前端照配置渲染后 404。
"""
from __future__ import annotations

import re

import pytest

import _invariants as inv

pytestmark = [pytest.mark.invariants]

SERVER_ADMIN_API = inv.API_ROOT / "server-admin"


def _handlers_with_bodies(source: str) -> list[tuple[str, str]]:
    """切出每个导出的 HTTP handler 及其函数体，用于逐个校验鉴权。"""
    matches = list(
        re.finditer(r"export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b", source)
    )
    out: list[tuple[str, str]] = []
    for index, match in enumerate(matches):
        end = matches[index + 1].start() if index + 1 < len(matches) else len(source)
        out.append((match.group(1), source[match.start():end]))
    return out


def test_server_admin_routes_all_require_auth():
    files = sorted(SERVER_ADMIN_API.rglob("route.ts"))
    assert files, "未发现 /api/server-admin 路由"

    # 登录类入口本身是签发凭证的，鉴权由用户名口令 + 限流承担
    public_entries = {"env-login", "login"}
    leaks = []
    for file in files:
        route = inv.api_route_path(file)
        if route.rsplit("/", 1)[-1] in public_entries:
            continue
        source = inv.read(file)
        handlers = _handlers_with_bodies(source)
        if not handlers:
            leaks.append(f"{route}: 未识别到 handler")
            continue
        for method, body in handlers:
            if "requireServerAdmin(" not in body:
                leaks.append(f"{method} {route}")
    assert not leaks, f"控制平面接口缺少运维鉴权：{leaks}"


def test_route_inventory_not_empty():
    routes = [inv.api_route_path(file) for file in inv.api_route_files()]
    assert len(routes) > 10, f"路由清单异常（{len(routes)} 条），门禁会 fail-closed"


def test_catch_all_business_route_exists():
    """业务接口由 /api/[...path] 承接；它消失意味着能力契约的前缀匹配全部失效。"""
    routes = {inv.api_route_path(file) for file in inv.api_route_files()}
    assert "/api/[...path]" in routes, f"未找到业务 catch-all 路由，现有 {sorted(routes)[:5]}…"


def test_declared_api_paths_exist(cp_db):
    known = [inv.api_route_path(file) for file in inv.api_route_files()]
    rows = inv.fetch_all(cp_db, 'SELECT "version", "contract" FROM "cp_capability_versions"')
    broken = []
    for row in rows:
        paths = ((row["contract"] or {}).get("backend") or {}).get("apiPaths") or []
        missing = [p for p in paths if not inv.is_api_path_known(str(p), known)]
        if missing:
            broken.append(f"{row['version']} → {missing}")
    assert not broken, f"契约声明了不存在的接口：{broken}"


def test_declared_migrations_are_real(cp_db):
    migrate = inv.read(inv.BACKEND / "db" / "migrate.js")
    declared = set(re.findall(r"version:\s*'([0-9]{3}_[a-z0-9_]+)'", migrate))
    rows = inv.fetch_all(cp_db, 'SELECT "version", "contract" FROM "cp_capability_versions"')
    broken = []
    for row in rows:
        required = ((row["contract"] or {}).get("backend") or {}).get("requiresMigration")
        if required and required not in declared:
            broken.append(f"{row['version']} → {required}")
    assert not broken, f"契约依赖了代码中不存在的迁移：{broken}"
