"""架构不变量测试的公共工具。

只读扫描源码 + 只读查询数据库，不做业务写入；任何环境缺失都走 skip，
保证「无服务、无数据库」的机器上也能跑完静态不变量。
"""
from __future__ import annotations

import hashlib
import os
import re
from pathlib import Path
from typing import Iterable

REPO = Path(__file__).resolve().parents[2]
BACKEND = REPO / "next-backend"
API_ROOT = BACKEND / "src" / "app" / "api"
BUSINESS = BACKEND / "src" / "lib" / "business"
POLICY = BACKEND / "src" / "lib" / "policy"
SERVER_ADMIN_API = API_ROOT / "server-admin"

# 迁移 002_tenant_isolation 声明纳入租户隔离的业务表（与 db/migrate.js 保持一致）
TENANT_TABLES = frozenset(
    {
        "admins", "clients", "suppliers", "supplierprices", "paymentmodes", "taxes",
        "pricechanges", "expenses", "otherincomes", "products", "inventories", "invoices",
        "payments", "paymentouts", "quotes", "purchases", "purchasereturns", "sales",
        "salesreturns", "opportunities", "opportunitynotes",
    }
)

# 能力契约四类声明与七项门禁：登记中心与测试共用的口径
CONTRACT_SECTIONS = ("backend", "frontend", "permission", "compatibility")
GATE_KEYS = (
    "contract", "api", "permission", "migration",
    "frontend-version", "frontend-components", "backend-version",
)

SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+$")
MIGRATION_RE = re.compile(r"^\d{3}_[a-z0-9_]+$")

# 流程编排门禁口径（与 workflowRegistry.evaluateWorkflowGate 一致）
WORKFLOW_GATE_KEYS = (
    "definition-shape", "module-known", "actions-registered",
    "guardrails-present", "guardrail-order", "permissions-registered",
)

# 核心业务约束：任何租户流程都不能绕过的底线动作（按模块）
CORE_MANDATORY = {
    "purchase": {"inventory.receive", "inventory.post", "finance.create_payable"},
    "sale": {"inventory.post", "finance.create_receivable"},
}

CP_WORKFLOW_TABLES = ("cp_actions", "cp_workflow_versions", "cp_workflow_bindings")

_GUARDRAIL_BLOCK_RE = re.compile(r"^\s{2}(\w+):\s*\{", re.M)
_MANDATORY_RE = re.compile(r"mandatory:\s*\[([^\]]*)\]", re.S)


def workflow_guardrails() -> dict[str, set[str]]:
    """从 workflowRegistry.ts 源码解析 guardrails，避免测试与实现各写一份口径。"""
    source = read(POLICY / "workflowRegistry.ts")
    out: dict[str, set[str]] = {}
    for match in _GUARDRAIL_BLOCK_RE.finditer(source):
        module = match.group(1)
        if module in ("mandatory", "order"):
            continue
        block = source[match.end(): match.end() + 800]
        mandatory = _MANDATORY_RE.search(block)
        if not mandatory:
            continue
        out[module] = set(re.findall(r"'([a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)'", mandatory.group(1)))
    return out


def migration_seed_actions() -> set[str]:
    """迁移 005 里播种的原子能力码。"""
    source = read(BACKEND / "db" / "migrate.js")
    return set(re.findall(r"'((?:[a-z]+)\.[a-z_]+)','", source))


_SQL_KEYWORD_RE = re.compile(r"\b(SELECT|INSERT|UPDATE|DELETE)\b", re.I)
_TABLE_RE = re.compile(r'\b(?:FROM|JOIN|INTO|UPDATE)\s+"([A-Za-z_][A-Za-z0-9_]*)"', re.I)
_BACKTICK_RE = re.compile(r"`([^`]*)`", re.S)


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace")


def rel(path: Path) -> str:
    return path.relative_to(REPO).as_posix()


def backend_sources(*subtrees: str) -> list[Path]:
    roots = [BACKEND / s for s in subtrees] if subtrees else [BACKEND / "src"]
    files: list[Path] = []
    for root in roots:
        if not root.exists():
            continue
        files.extend(p for p in root.rglob("*.ts") if "node_modules" not in p.parts)
    return sorted(files)


def api_route_files() -> list[Path]:
    if not API_ROOT.exists():
        return []
    return sorted(API_ROOT.rglob("route.ts"))


def api_route_path(file: Path) -> str:
    """`src/app/api/server-admin/audit/route.ts` → `/api/server-admin/audit`"""
    rel_dir = file.parent.relative_to(API_ROOT).as_posix()
    return "/api" if rel_dir == "." else f"/api/{rel_dir}"


def is_api_path_known(target: str, known: Iterable[str]) -> bool:
    """业务接口多由 `/api/[...path]` 承接：精确命中或落在 catch-all 前缀内都算已注册。"""
    known_list = list(known)
    clean = target.strip().rstrip("/")
    if not clean.startswith("/api"):
        return False
    if clean in known_list:
        return True
    for route in known_list:
        match = re.match(r"^(.+)/\[(\.\.\.)?[^\]]+\]$", route)
        if not match:
            continue
        prefix = match.group(1)
        if clean == prefix or clean.startswith(prefix + "/"):
            return True
    return False


def sql_literals(path: Path) -> list[tuple[int, str]]:
    """抽取模板字符串里的 SQL 片段，返回 (起始行号, 语句文本)。"""
    text = read(path)
    out: list[tuple[int, str]] = []
    for match in _BACKTICK_RE.finditer(text):
        sql = match.group(1)
        if not _SQL_KEYWORD_RE.search(sql):
            continue
        line = text.count("\n", 0, match.start()) + 1
        out.append((line, sql))
    return out


def tables_in_sql(sql: str) -> set[str]:
    return {name.lower() for name in _TABLE_RE.findall(sql)}


def has_tenant_filter(sql: str) -> bool:
    return re.search(r'"?tenant_id"?', sql, re.I) is not None


def statement_fingerprint(sql: str) -> str:
    normalised = re.sub(r"\s+", " ", sql).strip()
    return hashlib.sha1(normalised.encode("utf-8")).hexdigest()[:12]


def exported_handlers(source: str) -> list[str]:
    """路由文件里导出的 HTTP 方法名（大写 GET/POST/...）。"""
    return re.findall(
        r"export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b", source
    )


def load_baseline(path: Path) -> set[str]:
    if not path.exists():
        return set()
    return {
        line.strip()
        for line in read(path).splitlines()
        if line.strip() and not line.strip().startswith("#")
    }


def env_database() -> str:
    return os.environ.get("ERP_DATABASE", "").strip()


# ---------------------------------------------------------------- 数据库只读

CP_TABLES = ("cp_capabilities", "cp_capability_versions", "cp_frontend_registries",
             "cp_capability_activations")


def fetch_all(conn, sql: str, params: tuple | None = None) -> list[dict]:
    """只读查询，返回 dict 列表；查询失败时回滚，避免污染会话级连接的后续用例。"""
    try:
        with conn.cursor() as cur:
            cur.execute(sql, params or ())
            if cur.description is None:
                return []
            cols = [d[0] for d in cur.description]
            return [dict(zip(cols, row)) for row in cur.fetchall()]
    except Exception:
        conn.rollback()
        raise


def scalar(conn, sql: str, params: tuple | None = None):
    rows = fetch_all(conn, sql, params)
    return next(iter(rows[0].values())) if rows else None


def table_exists(conn, name: str) -> bool:
    rows = fetch_all(conn, "SELECT to_regclass(%s) AS regclass", (f'public."{name}"',))
    return bool(rows and rows[0]["regclass"])


def missing_cp_tables(conn) -> list[str]:
    return [t for t in CP_TABLES if not table_exists(conn, t)]


def compare_versions(left: str, right: str) -> int:
    """与 capabilityRegistry.compareVersions 同口径：逐段数值比较。"""
    a = [int(x) for x in left.strip().lstrip("v").split(".")[:3]]
    b = [int(x) for x in right.strip().lstrip("v").split(".")[:3]]
    a += [0] * (3 - len(a))
    b += [0] * (3 - len(b))
    return (a > b) - (a < b)
