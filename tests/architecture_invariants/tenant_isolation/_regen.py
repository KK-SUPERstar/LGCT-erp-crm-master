"""重新生成 tenant_isolation/baseline.txt。

只用于「确认某条存量缺口已修复、需要把清单缩短」的场景。
禁止用它把新出现的缺口批量写进基线——那等于关掉棘轮。
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import _invariants as inv  # noqa: E402

BASELINE = Path(__file__).resolve().parent / "baseline.txt"


def collect() -> dict[str, tuple[str, int, list[str]]]:
    offenders: dict[str, tuple[str, int, list[str]]] = {}
    for file in sorted(inv.BUSINESS.glob("*.ts")):
        for line, sql in inv.sql_literals(file):
            tables = sorted(inv.tables_in_sql(sql) & inv.TENANT_TABLES)
            if not tables or inv.has_tenant_filter(sql):
                continue
            key = f"{inv.rel(file)}::{inv.statement_fingerprint(sql)}"
            offenders[key] = (inv.rel(file), line, tables)
    return offenders


def main() -> int:
    old = inv.load_baseline(BASELINE)
    offenders = collect()
    new = sorted(set(offenders) - old)
    if new:
        print(f"拒绝写入：出现 {len(new)} 条新缺口，请先修代码：")
        for key in new:
            path, line, tables = offenders[key]
            print(f"  {path}:{line} 涉及 {','.join(tables)}")
        return 1

    lines = [
        "# tenant_isolation baseline",
        "#",
        "# 用途：登记「业务层 SQL 尚未带 tenant_id」的存量缺口，形成只减不增的棘轮。",
        "# 规则：新增缺口必须直接修代码，不允许往这里追加；修好一条就删掉对应行。",
        "# 生成：python tests/architecture_invariants/tenant_isolation/_regen.py",
        f"# 条目数：{len(offenders)}",
        "",
    ]
    lines += sorted(offenders)
    BASELINE.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print(f"已写入 {len(offenders)} 条（原 {len(old)} 条）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
