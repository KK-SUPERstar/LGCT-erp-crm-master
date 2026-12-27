"""策略强制执行：控制平面只配置、不写业务库；写操作必须留审计；权限必须已注册。

对应风险（用户明确要求）：Control Plane 不得直接写业务表，需经 ERP 内部命令接口。
"""
from __future__ import annotations

import re

import pytest

import _invariants as inv

pytestmark = [pytest.mark.invariants]

SERVER_ADMIN_API = inv.API_ROOT / "server-admin"
BUSINESS_POOL_FNS = ("query", "queryOne", "execute", "withTransaction", "lockRow")


def _imported_pool_symbols(source: str) -> set[str]:
    symbols: set[str] = set()
    for match in re.finditer(r"import\s*\{([^}]*)\}\s*from\s*'@/lib/db/pool'", source):
        for raw in match.group(1).split(","):
            name = raw.strip().split(" as ")[0].strip()
            if name:
                symbols.add(name)
    return symbols


def test_control_plane_never_writes_business_tables():
    """控制平面对业务库最多做受限只读（schema_migrations 探测），写操作只允许落在 cp_* 表。"""
    write_re = re.compile(r"\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+\"([A-Za-z_][A-Za-z0-9_]*)\"", re.I)
    leaks = []
    for file in list(inv.POLICY.rglob("*.ts")):
        for line, sql in inv.sql_literals(file):
            for table in write_re.findall(sql):
                name = table[1].lower()
                if not name.startswith("cp_"):
                    leaks.append(f"{inv.rel(file)}:{line} 写业务表 {name}")
    assert not leaks, f"控制平面直接写业务表：{leaks}"


def test_control_plane_business_db_access_is_read_only():
    """允许引入 query/queryOne 做结构探测，但绝不引入 execute/withTransaction/lockRow。"""
    forbidden = {"execute", "withTransaction", "lockRow"}
    leaks = []
    for file in list(inv.POLICY.rglob("*.ts")):
        symbols = _imported_pool_symbols(inv.read(file))
        illegal = sorted(symbols & forbidden)
        if illegal:
            leaks.append(f"{inv.rel(file)} 引入 {illegal}")
        if symbols & {"query", "queryOne"}:
            source = inv.read(file)
            if "schema_migrations" not in source:
                leaks.append(f"{inv.rel(file)} 引入业务池查询但用途不是迁移探测")
    assert not leaks, f"控制平面越过只读边界：{leaks}"


def test_mutating_endpoints_are_audited():
    """每个 POST 处理函数都必须落运维审计，读写与成败都要留痕。"""
    leaks = []
    for file in sorted(SERVER_ADMIN_API.rglob("route.ts")):
        source = inv.read(file)
        handlers = list(
            re.finditer(r"export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE)\b", source)
        )
        for index, match in enumerate(handlers):
            method = match.group(1)
            if method == "GET":
                continue
            end = handlers[index + 1].start() if index + 1 < len(handlers) else len(source)
            if "recordServerAdminAudit(" not in source[match.start():end]:
                leaks.append(f"{method} {inv.api_route_path(file)}")
    assert not leaks, f"写接口缺少审计：{leaks}"


def test_permissions_registry_is_single_source():
    """能力契约里的模块/动作必须来自唯一权限源，否则门禁会放行不存在的权限。"""
    source = inv.read(inv.BACKEND / "src" / "lib" / "permissions" / "index.ts")
    modules_block = re.search(r"export const MODULES = \[([^\]]*)\]", source)
    actions_block = re.search(r"export const ACTIONS = \[([^\]]*)\]", source)
    assert modules_block and actions_block, "权限模型结构变化，需同步更新本条不变量"
    modules = set(re.findall(r"'([^']+)'", modules_block.group(1)))
    actions = set(re.findall(r"'([^']+)'", actions_block.group(1)))
    assert modules and actions, "权限模块/动作为空"


def test_capability_permissions_are_registered(cp_db):
    source = inv.read(inv.BACKEND / "src" / "lib" / "permissions" / "index.ts")
    modules = set(
        re.findall(r"'([^']+)'", re.search(r"export const MODULES = \[([^\]]*)\]", source).group(1))
    )
    actions = set(
        re.findall(r"'([^']+)'", re.search(r"export const ACTIONS = \[([^\]]*)\]", source).group(1))
    )
    rows = inv.fetch_all(cp_db, 'SELECT "version", "contract" FROM "cp_capability_versions"')
    broken = []
    for row in rows:
        permission = (row["contract"] or {}).get("permission") or {}
        module, action = permission.get("module"), permission.get("action")
        if module not in modules or (action and action not in actions):
            broken.append(f"{row['version']} → {module}/{action}")
    assert not broken, f"契约声明了未注册的权限：{broken}"


def test_publish_recomputes_gate():
    """发布必须现场重算门禁，不能只信任声明时留下的结果。"""
    source = inv.read(inv.POLICY / "capabilityRegistry.ts")
    publish = source[source.find("export async function publishCapabilityVersion") :]
    assert publish, "未找到 publishCapabilityVersion"
    publish = publish[: publish.find("\nexport ") if "\nexport " in publish else len(publish)]
    assert "evaluateGate(" in publish, "发布未重算门禁"


def test_registry_uses_parameterised_sql():
    """策略内核不允许拼接外部输入到 SQL。"""
    source = inv.read(inv.POLICY / "capabilityRegistry.ts")
    suspicious = re.findall(r"(?:WHERE|VALUES)[^`]*\$\{", source)
    assert not suspicious, f"发现字符串拼接进 SQL 的痕迹：{suspicious[:3]}"


# ---------------------------------------------------------------- 流程编排核心约束

def test_guardrails_keep_core_constraints():
    """库存入账与财务落账是底线，任何模块的核心约束都必须包含它们。"""
    guardrails = inv.workflow_guardrails()
    assert guardrails, "未解析到 WORKFLOW_GUARDRAILS"
    for module, required in inv.CORE_MANDATORY.items():
        actual = guardrails.get(module, set())
        missing = sorted(required - actual)
        assert not missing, f"{module} 核心约束缺失：{missing}"


def test_guardrail_order_enforced():
    """顺序约束必须真实写在实现里：收货→入账、入账→应付/应收。"""
    source = inv.read(inv.POLICY / "workflowRegistry.ts")
    for pair in (
        "['inventory.receive', 'inventory.post']",
        "['inventory.post', 'finance.create_payable']",
        "['inventory.post', 'finance.create_receivable']",
    ):
        assert pair in source, f"缺少顺序约束：{pair}"
    assert "guardrail-order" in source and "indexOf" in source, "顺序约束未做实际比较"


def test_workflow_publish_blocks_failed_gate():
    source = inv.read(inv.POLICY / "workflowRegistry.ts")
    assert "发布门禁未通过" in source, "发布路径缺少门禁拦截文案"
    assert '"cp_workflow_versions" SET "published_at"' in source, "未见发布落库语句"
    # 发布时必须现场重算，而不是复用声明时的结论
    publish_block = source.split("export async function publishWorkflowVersion")[1][:2200]
    assert "evaluateWorkflowGate" in publish_block, "发布时未重算门禁，草稿期变化会被漏检"


def test_workflow_bind_requires_published_and_gate():
    source = inv.read(inv.POLICY / "workflowRegistry.ts")
    bind_block = source.split("export async function bindWorkflow")[1][:1600]
    assert "尚未发布" in bind_block, "绑定未校验发布状态"
    assert "未通过门禁" in bind_block, "绑定未校验门禁结论"
    assert "ON CONFLICT" in bind_block, "同租户重复绑定未做幂等更新"


def test_declared_action_must_use_registered_permission():
    """动作声明的权限模块/动作必须在代码里的权限模型内，否则权限校验永远放行。"""
    source = inv.read(inv.POLICY / "workflowRegistry.ts")
    assert "MODULES as readonly string[]" in source and "ACTIONS as readonly string[]" in source
    assert "权限模块未注册" in source and "权限动作未注册" in source
