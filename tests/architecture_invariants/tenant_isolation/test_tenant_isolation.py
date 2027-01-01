"""租户隔离：业务层 SQL 必须带 tenant_id，租户列必须真实存在且非空。

本组采用「棘轮（ratchet）」策略：
  - 存量缺口登记在 baseline.txt，不阻塞当前开发
  - 任何新增的越界 SQL 立即失败（不允许一边推进多租户一边扩大缺口）
  - 修好一条就把 baseline 对应行删掉，清单只减不增

对应风险：自定义 SQL 绕过 tenant_id，A 租户读到 B 租户的单据与统计。
"""
from __future__ import annotations

import re
import sys
import warnings
from pathlib import Path

import pytest

# 本组按目录分层，pytest 默认只加测试文件自身目录，这里显式把上级（含 _invariants.py）
# 加入 import 路径。注意不要用 conftest.py 做这件事：那会让 `import conftest` 命中
# 本目录而遮蔽 tests/conftest.py，导致其余用例 collection 失败。
_ROOT = Path(__file__).resolve().parents[1]
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

import _invariants as inv  # noqa: E402

pytestmark = [pytest.mark.invariants]

BASELINE = inv.Path(__file__).resolve().parent / "baseline.txt"


def _current_offenders() -> dict[str, tuple[str, int, list[str]]]:
    """key = `相对路径::语句指纹`，value = (路径, 行号, 涉及表)"""
    out: dict[str, tuple[str, int, list[str]]] = {}
    for file in sorted(inv.BUSINESS.glob("*.ts")):
        for line, sql in inv.sql_literals(file):
            tables = sorted(inv.tables_in_sql(sql) & inv.TENANT_TABLES)
            if not tables or inv.has_tenant_filter(sql):
                continue
            key = f"{inv.rel(file)}::{inv.statement_fingerprint(sql)}"
            out[key] = (inv.rel(file), line, tables)
    return out


def test_no_new_tenant_leaks():
    baseline = inv.load_baseline(BASELINE)
    offenders = _current_offenders()
    new = {k: v for k, v in offenders.items() if k not in baseline}
    if new:
        detail = "\n".join(f"  {path}:{line} 涉及 {','.join(tables)}" for path, line, tables in new.values())
        pytest.fail(
            f"新增 {len(new)} 处缺少 tenant_id 的业务 SQL（多租户边界被扩大）：\n{detail}\n"
            "修好后如需登记存量，请更新 baseline.txt"
        )


def test_baseline_is_curated():
    """baseline 只承载存量缺口：必须带头部说明，且不允许为空（清空即代表已全量收口）。"""
    baseline = inv.load_baseline(BASELINE)
    header = inv.read(BASELINE)
    assert "# tenant_isolation baseline" in header, "baseline 缺少头部说明"
    if not baseline:
        pytest.skip("baseline 为空：租户隔离已全量收口，删除本用例即可")


def test_tenant_columns_exist_and_not_null(db):
    """迁移 002 声明的表必须真的有 tenant_id，且不允许 NULL 破坏默认租户归属。"""
    rows = inv.fetch_all(
        db,
        """
        SELECT table_name, column_name, is_nullable, column_default
        FROM information_schema.columns
        WHERE column_name = 'tenant_id' AND table_schema = 'public'
        """,
    )
    # 只核对业务表；控制平面表的 tenant_id 是「授权对象」，由写接口显式赋值，不需要默认值
    business_rows = [row for row in rows if row["table_name"] in inv.TENANT_TABLES]
    present = {row["table_name"] for row in business_rows}
    missing = sorted(inv.TENANT_TABLES - present)
    assert not missing, f"这些表缺少 tenant_id 列：{missing}"

    nullable = [row["table_name"] for row in business_rows if row["is_nullable"] == "YES"]
    assert not nullable, f"tenant_id 允许 NULL 的表：{nullable}"

    no_default = [row["table_name"] for row in business_rows if not row["column_default"]]
    assert not no_default, f"tenant_id 无默认值的表（存量数据会失去归属）：{no_default}"


def test_no_null_tenant_rows(db):
    leaks = []
    for table in sorted(inv.TENANT_TABLES):
        if not inv.table_exists(db, table):
            continue
        value = inv.scalar(
            db, f'SELECT count(*) AS n FROM "{table}" WHERE "tenant_id" IS NULL'
        )
        if value:
            leaks.append(f"{table}: {value} 行")
    assert not leaks, f"存在 tenant_id 为空的历史数据：{leaks}"


def test_jwt_tenant_comes_from_admin_record():
    """租户标识必须来自登录时写入的 admins.tenant_id，不能直接信任客户端头。

    允许两种等价写法（只校验数据来源与清洗，不锁定代码排版）：
      tid: sanitizeTenant(admin.tenant_id)            内联
      const tenantId = sanitizeTenant(admin.tenant_id); tid: tenantId   经局部变量
    """
    source = inv.read(inv.BACKEND / "src" / "lib" / "auth" / "index.ts")
    inline = re.search(r"tid:\s*sanitizeTenant\(admin\.tenant_id\)", source)
    via_local = bool(
        re.search(r"const\s+tenantId\s*=\s*sanitizeTenant\(admin\.tenant_id\)", source)
        and re.search(r"tid:\s*tenantId\b", source)
    )
    assert inline or via_local, (
        "JWT 未把 sanitizeTenant(admins.tenant_id) 的结果写入 tid，"
        "租户解析会退化为请求头，存在越权风险"
    )


def test_tenant_sanitiser_rejects_unsafe_values():
    source = inv.read(inv.BACKEND / "src" / "lib" / "db" / "tenant.ts")
    assert "A-Za-z0-9_-" in source and "DEFAULT_TENANT" in source, "租户标识清洗规则缺失"
