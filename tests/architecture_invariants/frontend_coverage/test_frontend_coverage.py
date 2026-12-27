"""前端覆盖：已发布能力所需的组件与版本，必须被前端真实上报覆盖。

对应风险：后端把能力发布给租户，前端 bundle 里没有对应组件，页面渲染空白。
"""
from __future__ import annotations

import pytest

import _invariants as inv

pytestmark = [pytest.mark.invariants]


def _latest_registry(conn) -> dict | None:
    rows = inv.fetch_all(
        conn,
        'SELECT "app_version", "components", "reported_at" FROM "cp_frontend_registries" '
        'ORDER BY "reported_at" DESC LIMIT 1',
    )
    return rows[0] if rows else None


def test_frontend_registry_values_are_sane(cp_db):
    rows = inv.fetch_all(
        cp_db, 'SELECT "app_version", "components" FROM "cp_frontend_registries"'
    )
    broken = []
    for row in rows:
        version = str(row["app_version"])
        if not inv.SEMVER_RE.match(version):
            broken.append(f"{version} 不是 x.y.z")
        components = row["components"]
        if not isinstance(components, list) or not components:
            broken.append(f"{version} 组件清单为空")
    assert not broken, f"前端上报数据不合法：{broken}"


def _published_versions(conn) -> list[dict]:
    return inv.fetch_all(
        conn,
        'SELECT "version", "contract" FROM "cp_capability_versions" WHERE "published_at" IS NOT NULL',
    )


def test_published_capability_components_are_registered(cp_db):
    published = _published_versions(cp_db)
    if not published:
        pytest.skip("尚无已发布能力：没有前端覆盖义务需要核对")
    registry = _latest_registry(cp_db)
    assert registry is not None, "存在已发布能力，但前端从未上报版本，能力应处于未开放状态"
    registered = set(registry["components"] or [])

    missing = []
    for row in published:
        components = ((row["contract"] or {}).get("frontend") or {}).get("components") or []
        gap = [c for c in components if c not in registered]
        if gap:
            missing.append(f"{row['version']} 缺 {gap}")
    assert not missing, f"已发布能力所需组件未被前端上报：{missing}"


def test_published_capability_frontend_version_satisfied(cp_db):
    published = _published_versions(cp_db)
    if not published:
        pytest.skip("尚无已发布能力")
    registry = _latest_registry(cp_db)
    assert registry is not None, "存在已发布能力，但前端从未上报版本"

    outdated = []
    for row in published:
        need = ((row["contract"] or {}).get("frontend") or {}).get("minFrontendVersion")
        if need and inv.compare_versions(str(registry["app_version"]), str(need)) < 0:
            outdated.append(f"{row['version']} 需要 {need}，前端 {registry['app_version']}")
    assert not outdated, f"前端版本低于已发布能力要求：{outdated}"


def test_registry_endpoint_validates_semver():
    """上报接口不能什么都收，否则门禁的版本比较失去意义。"""
    source = inv.read(inv.SERVER_ADMIN_API / "frontend-registry" / "route.ts")
    assert "VERSION_RE" in source and "test(appVersion)" in source, "上报接口未校验 x.y.z 版本格式"
