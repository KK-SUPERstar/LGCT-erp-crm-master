"""向前兼容：已发布版本不可原地改，租户不会同时启用同一能力的两个版本。

对应风险：控制平面独立升级后改动了已发布契约，ERP 按旧契约执行、前端按新契约渲染。
"""
from __future__ import annotations

import re

import pytest

import _invariants as inv

pytestmark = [pytest.mark.invariants]


def test_contract_versions_are_semver(cp_db):
    rows = inv.fetch_all(
        cp_db,
        'SELECT "version", "contract" FROM "cp_capability_versions"',
    )
    broken = []
    for row in rows:
        if not inv.SEMVER_RE.match(str(row["version"])):
            broken.append(f"版本号 {row['version']}")
        compatibility = (row["contract"] or {}).get("compatibility") or {}
        frontend = (row["contract"] or {}).get("frontend") or {}
        for field, value in (
            ("compatibility.minBackendVersion", compatibility.get("minBackendVersion")),
            ("frontend.minFrontendVersion", frontend.get("minFrontendVersion")),
        ):
            if value is None or not inv.SEMVER_RE.match(str(value)):
                broken.append(f"{row['version']} 的 {field}={value}")
    assert not broken, f"兼容性声明不合规：{broken}"


def test_published_contract_frozen_by_code():
    """发布后原地改契约必须在代码层被拒绝（409），不能只靠流程约束。"""
    source = inv.read(inv.POLICY / "capabilityRegistry.ts")
    assert "该版本已发布，不能原地修改" in source, "缺少「已发布版本不可修改」的硬拦截"
    guard = re.search(
        r"if\s*\([^)]*published_at[^)]*\)\s*\{\s*throw Object\.assign\(new Error\('该版本已发布",
        source,
    )
    assert guard, "拦截存在但不是在写入前判断 published_at，可能被绕过"


def test_published_version_keeps_gate_snapshot(cp_db):
    rows = inv.fetch_all(
        cp_db,
        'SELECT "version", "published_at", "gate_result" FROM "cp_capability_versions" '
        'WHERE "published_at" IS NOT NULL',
    )
    broken = [
        row["version"]
        for row in rows
        if not (row["gate_result"] or [])
        or any(not item.get("passed") for item in row["gate_result"])
    ]
    assert not broken, f"已发布版本的門禁快照缺失或有未通过项：{broken}"


def test_single_enabled_version_per_tenant(cp_db):
    """同一租户同一能力不允许两个版本同时启用，否则行为不确定。"""
    rows = inv.fetch_all(
        cp_db,
        """
        SELECT c."code", a."tenant_id", array_agg(v."version" ORDER BY v."version") AS versions
        FROM "cp_capability_activations" a
        JOIN "cp_capability_versions" v ON v."_id" = a."capability_version_id"
        JOIN "cp_capabilities" c ON c."_id" = v."capability_id"
        WHERE a."status" = 'active'
        GROUP BY 1, 2
        HAVING count(*) > 1
        """,
    )
    conflicts = [f"{row['code']} @ {row['tenant_id']}: {row['versions']}" for row in rows]
    assert not conflicts, f"租户存在并行启用的能力版本：{conflicts}"


def test_backward_version_comparison_is_numeric():
    """版本比较必须按数值分段，字符串比较会把 10.0.0 判成小于 9.9.9。"""
    source = inv.read(inv.POLICY / "capabilityRegistry.ts")
    assert "export function compareVersions" in source, "未找到 compareVersions"
    assert "Number(" in source or "parseInt(" in source, "版本比较未做数值化"
    assert inv.compare_versions("10.0.0", "9.9.9") == 1
    assert inv.compare_versions("1.0.0", "1.0.0") == 0
    assert inv.compare_versions("1.0", "1.0.1") == -1


def test_registry_fails_closed_without_route_inventory():
    """读不到路由清单时必须判定失败，而不是放行。"""
    source = inv.read(inv.POLICY / "capabilityRegistry.ts")
    assert "existsSync(API_ROOT)" in source, "路由清单纯打包部署时无兜底判断，存在 fail-open 风险"
    assert "api 清单" in source or "无法核对" in source or "missing" in source, "缺少不可达时的失败文案"


# ---------------------------------------------------------------- 租户流程版本

def test_published_workflow_frozen_by_code():
    """流程版本发布后不可原地改，否则已绑定租户的流程会被静默改写。"""
    source = inv.read(inv.POLICY / "workflowRegistry.ts")
    assert "该流程版本已发布，不能原地修改" in source, "缺少流程版本冻结拦截"


def test_publish_does_not_migrate_bindings():
    """平台发布新流程版本不得自动迁移租户绑定：导入新版本必须显式 bind。"""
    source = inv.read(inv.POLICY / "workflowRegistry.ts")
    publish_block = source.split("export async function publishWorkflowVersion")[1]
    publish_block = publish_block.split("export async function bindWorkflow")[0]
    assert "cp_workflow_bindings" not in publish_block, "发布流程时改动了租户绑定，违反「不自动迁移」"


def test_binding_is_pinned_per_tenant(cp_db):
    """同一模板下每个租户只有一个生效绑定，且必须唯一指向一个版本。"""
    dupes = inv.fetch_all(
        cp_db,
        """
        SELECT "template_code","tenant_id", count(*) AS n
        FROM "cp_workflow_bindings"
        GROUP BY 1,2 HAVING count(*) > 1
        """,
    )
    assert not dupes, f"租户存在多条流程绑定：{dupes}"
    rows = inv.fetch_all(cp_db, 'SELECT "template_code","tenant_id","status" FROM "cp_workflow_bindings"')
    bad_status = [r for r in rows if r["status"] not in ("active", "disabled")]
    assert not bad_status, f"绑定状态非法：{bad_status}"


def test_tenant_version_not_auto_upgraded(cp_db):
    """模板有更新版本时，已绑定租户仍应停在原版本（除非显式重新绑定）。"""
    rows = inv.fetch_all(
        cp_db,
        """
        SELECT b."template_code", b."tenant_id", v."version" AS bound_version,
               (SELECT max(w."version") FROM "cp_workflow_versions" w
                WHERE w."template_code" = b."template_code" AND w."published_at" IS NOT NULL) AS latest
        FROM "cp_workflow_bindings" b
        JOIN "cp_workflow_versions" v ON v."_id" = b."workflow_version_id"
        """,
    )
    expected_rows = inv.scalar(cp_db, 'SELECT count(*) FROM "cp_workflow_bindings"')
    assert len(rows) == expected_rows, "绑定与版本无法一一对应（存在悬空绑定）"
    drifted = []
    for row in rows:
        try:
            if row["latest"] and inv.compare_versions(row["bound_version"], row["latest"]) > 0:
                drifted.append(f"{row['template_code']}@{row['tenant_id']} 绑定版本高于最新发布版")
        except (TypeError, ValueError):
            drifted.append(f"{row['template_code']} 版本号不可比较")
    assert not drifted, f"绑定版本异常：{drifted}"
