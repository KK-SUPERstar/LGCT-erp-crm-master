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
