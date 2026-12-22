"""
契约一致性（对应审计 H15）。

契约漂移是「三端各写一遍」的直接后果：后端加了字段，前端不知道；
后端改了枚举，桌面端还在发旧值。这里把契约变成可执行断言。
"""
from __future__ import annotations

import json
import pathlib
import re
import subprocess

import pytest

pytestmark = [pytest.mark.contract]

ROOT = pathlib.Path(__file__).resolve().parents[1]
SPEC_PATH = ROOT / "openapi" / "openapi.json"
ENTITIES_TS = ROOT / "next-backend" / "src" / "lib" / "entities.ts"
MODULES_TS = ROOT / "next-backend" / "src" / "lib" / "permissions" / "index.ts"


@pytest.fixture(scope="module")
def spec() -> dict:
    assert SPEC_PATH.exists(), f"缺少契约文件：{SPEC_PATH}"
    return json.loads(SPEC_PATH.read_text(encoding="utf-8"))


def test_spec_is_valid_openapi(spec):
    assert spec.get("openapi", "").startswith("3."), "必须是 OpenAPI 3.x"
    assert spec.get("info", {}).get("title")
    assert spec.get("paths"), "契约不能没有端点"


def test_every_operation_has_responses(spec):
    """每个操作都必须声明响应，否则契约不完整"""
    missing = []
    for path, item in spec["paths"].items():
        for method, op in item.items():
            if method not in ("get", "post", "put", "patch", "delete"):
                continue
            if not op.get("responses"):
                missing.append(f"{method.upper()} {path}")
    assert not missing, f"以下操作缺少 responses：{missing}"


def test_error_envelope_is_consistent(spec):
    """错误响应统一为 { success:false, message }"""
    schema = spec["components"]["schemas"]["ErrorResponse"]
    assert schema["required"] == ["success", "message"] or set(schema["required"]) == {
        "success",
        "message",
    }
    assert "message" in schema["properties"]


def test_entity_enum_matches_backend(spec):
    """契约里的实体枚举必须与后端 entities.ts 一致"""
    source = ENTITIES_TS.read_text(encoding="utf-8")
    block = source.split("export const ENTITIES", 1)[1]
    backend_entities = set(re.findall(r"^\s{2}([a-zA-Z]+):\s*\{", block, flags=re.MULTILINE))
    spec_entities = set(spec["components"]["schemas"]["EntityName"]["enum"])

    assert backend_entities, "未能从 entities.ts 解析出实体"
    only_backend = backend_entities - spec_entities
    only_spec = spec_entities - backend_entities
    assert not only_backend, f"后端有但契约缺失的实体：{sorted(only_backend)}"
    assert not only_spec, f"契约有但后端不存在的实体：{sorted(only_spec)}"


def test_module_enum_matches_permissions(spec):
    """契约里的模块枚举必须与后端权限模块一致"""
    source = MODULES_TS.read_text(encoding="utf-8")
    block = source.split("export const MODULES", 1)[1].split("] as const", 1)[0]
    backend_modules = set(re.findall(r"'([a-z]+)'", block))
    spec_modules = set(spec["components"]["schemas"]["ModuleName"]["enum"])

    assert backend_modules, "未能从 permissions/index.ts 解析出模块"
    assert backend_modules == spec_modules, (
        f"模块枚举漂移：仅后端={sorted(backend_modules - spec_modules)} "
        f"仅契约={sorted(spec_modules - backend_modules)}"
    )


def test_generated_types_match_spec():
    """生成的三端类型必须与契约同步（CI 里跑 --check）"""
    node = ROOT / "scripts" / "gen-types.js"
    if not node.exists():
        pytest.skip("缺少生成器脚本")
    result = subprocess.run(
        ["node", str(node), "--check"],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, (
        f"类型产物与契约不一致，请运行 node scripts/gen-types.js\n{result.stdout}\n{result.stderr}"
    )


def test_auth_cookie_name_matches_contract(spec):
    """契约声明的 Cookie 名必须和后端一致（H6）"""
    cookie_scheme = spec["components"]["securitySchemes"]["cookieAuth"]
    assert cookie_scheme["name"] == "erp_token", "Cookie 名与后端 AUTH_COOKIE 不一致"