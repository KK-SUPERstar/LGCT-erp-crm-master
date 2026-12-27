"""能力完整性：每个能力版本都必须是「四类契约 + 七项门禁」的完整快照。

对应规范：每一个新增业务能力，必须同时具备后端执行契约、前端呈现契约、
权限契约及版本兼容声明，才能正式向租户发布。
"""
from __future__ import annotations

import pytest

import _invariants as inv

pytestmark = [pytest.mark.invariants]


def test_registry_implements_all_gate_keys():
    """登记中心必须真的实现七项门禁，而不是文档里写着。"""
    source = inv.read(inv.POLICY / "capabilityRegistry.ts")
    missing = [key for key in inv.GATE_KEYS if f"key: '{key}'" not in source]
    assert not missing, f"门禁缺项：{missing}"


def test_registry_declares_four_contract_sections():
    source = inv.read(inv.POLICY / "capabilityRegistry.ts")
    missing = [s for s in inv.CONTRACT_SECTIONS if f"contract?.{s}" not in source and f"c.{s}" not in source]
    assert not missing, f"契约校验缺少声明段：{missing}"


def test_every_version_keeps_full_contract(cp_db):
    rows = inv.fetch_all(cp_db, 'SELECT "_id", "version", "contract" FROM "cp_capability_versions"')
    if not rows:
        pytest.skip("尚无能力版本登记：先声明一条能力再回来验证契约完整性")
    broken = []
    for row in rows:
        contract = row["contract"] or {}
        missing = [s for s in inv.CONTRACT_SECTIONS if not contract.get(s)]
        if missing:
            broken.append(f"{row['version']} 缺 {missing}")
    assert not broken, f"契约不完整：{broken}"


def test_gate_result_is_seven_checks(cp_db):
    rows = inv.fetch_all(
        cp_db, 'SELECT "version", "gate_result" FROM "cp_capability_versions"'
    )
    broken = []
    for row in rows:
        gate = row["gate_result"] or []
        keys = {item.get("key") for item in gate}
        if keys != set(inv.GATE_KEYS):
            broken.append(f"{row['version']} 门禁项为 {sorted(keys)}")
    assert not broken, f"门禁结果与规范不一致：{broken}"


def test_published_version_must_pass_gate(cp_db):
    rows = inv.fetch_all(
        cp_db,
        'SELECT "version", "gate_passed" FROM "cp_capability_versions" WHERE "published_at" IS NOT NULL',
    )
    leaked = [row["version"] for row in rows if row["gate_passed"] is not True]
    assert not leaked, f"未通过门禁却已发布：{leaked}"


def test_activation_must_target_published_version(cp_db):
    rows = inv.fetch_all(
        cp_db,
        """
        SELECT a."tenant_id", v."version", v."published_at", v."gate_passed"
        FROM "cp_capability_activations" a
        JOIN "cp_capability_versions" v ON v."_id" = a."capability_version_id"
        """,
    )
    broken = [
        f"{row['tenant_id']} → {row['version']}"
        for row in rows
        if row["published_at"] is None or row["gate_passed"] is not True
    ]
    assert not broken, f"存在指向未发布/未过门禁版本的启停记录：{broken}"


# ---------------------------------------------------------------- 流程编排

@pytest.mark.parametrize("key", inv.WORKFLOW_GATE_KEYS)
def test_workflow_registry_implements_gate_key(key):
    """租户流程编排的六项门禁必须真的写在注册中心里。"""
    source = inv.read(inv.POLICY / "workflowRegistry.ts")
    assert f"key: '{key}'" in source, f"流程编排门禁缺项：{key}"


def test_workflow_gate_result_keeps_all_keys(cp_db):
    rows = inv.fetch_all(cp_db, 'SELECT "template_code","version","gate_result" FROM "cp_workflow_versions"')
    broken = []
    for row in rows:
        keys = {item.get("key") for item in (row["gate_result"] or [])}
        if keys != set(inv.WORKFLOW_GATE_KEYS):
            broken.append(f"{row['template_code']}@{row['version']} 门禁项 {sorted(keys)}")
    assert not broken, f"流程门禁快照不完整：{broken}"


def test_every_workflow_step_uses_registered_action(cp_db):
    """已发布的流程只能引用 cp_actions 里登记过的原子能力，否则运行时必然 500。

    草稿允许不完整（等于能力的 draft 契约），但一旦发布就必须全部可解析。
    """
    known = {row["code"] for row in inv.fetch_all(cp_db, 'SELECT "code" FROM "cp_actions"')}
    rows = inv.fetch_all(
        cp_db,
        'SELECT "template_code","version","definition" FROM "cp_workflow_versions" '
        'WHERE "published_at" IS NOT NULL',
    )
    ghosts = []
    for row in rows:
        for step in (row["definition"] or {}).get("steps") or []:
            action = step.get("action")
            if action not in known:
                ghosts.append(f"{row['template_code']}@{row['version']} → {action}")
    assert not ghosts, f"流程引用了未登记动作：{ghosts}"


def test_published_workflow_passed_gate(cp_db):
    rows = inv.fetch_all(
        cp_db,
        'SELECT "template_code","version","gate_passed" FROM "cp_workflow_versions" WHERE "published_at" IS NOT NULL',
    )
    leaked = [f"{r['template_code']}@{r['version']}" for r in rows if r["gate_passed"] is not True]
    assert not leaked, f"未通过门禁却已发布的流程：{leaked}"


def test_workflow_binding_targets_published_version(cp_db):
    rows = inv.fetch_all(
        cp_db,
        """
        SELECT b."tenant_id", b."template_code", v."version", v."published_at", v."gate_passed"
        FROM "cp_workflow_bindings" b
        JOIN "cp_workflow_versions" v ON v."_id" = b."workflow_version_id"
        """,
    )
    broken = [
        f"{r['tenant_id']} → {r['template_code']}@{r['version']}"
        for r in rows
        if r["published_at"] is None or r["gate_passed"] is not True
    ]
    assert not broken, f"存在绑定到未发布/未过门禁流程的记录：{broken}"


def test_guardrail_actions_are_seeded():
    """核心约束要求的动作必须由平台内置种子保证存在，不能依赖租户自行登记。"""
    seeded = inv.migration_seed_actions()
    required = set().union(*inv.CORE_MANDATORY.values())
    missing = sorted(required - seeded)
    assert not missing, f"核心约束动作未随迁移播种：{missing}"
