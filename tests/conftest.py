"""
pytest 公共夹具。

设计原则：
  - 所有测试只通过「真实 HTTP 接口」与「真实数据库」验证，不 mock 业务逻辑
  - 环境缺失时 skip 而非 fail，保证本地无服务也能跑静态用例
  - Cookie 会话由 httpx.Client 自动维护（对应后端 HttpOnly Cookie 改造）

环境变量：
  ERP_BASE_URL   后端地址，默认 http://127.0.0.1:8890
  ERP_EMAIL      登录账号（owner）
  ERP_PASSWORD   登录密码
  ERP_DATABASE   PostgreSQL 连接串（用于 DB 校验，如 postgresql://user:pass@host:5432/erp）
"""
from __future__ import annotations

import os
import sys
import uuid
from pathlib import Path
from typing import Iterator

import httpx
import pytest

# 架构不变量测试共用 tools 模块（tests/architecture_invariants/_invariants.py）
sys.path.insert(0, str(Path(__file__).resolve().parent / "architecture_invariants"))

BASE_URL = os.environ.get("ERP_BASE_URL", "http://127.0.0.1:8890").rstrip("/")
EMAIL = os.environ.get("ERP_EMAIL", "")
PASSWORD = os.environ.get("ERP_PASSWORD", "")
DATABASE = os.environ.get("ERP_DATABASE", "")

# 登录限流：单 IP 15 分钟 20 次（见 backend/src/app/api/login/route.ts）
# 会话级 fixture 只登录一次，避免测试自身触发限流
LOGIN_BUDGET = 20


@pytest.fixture(scope="session")
def api_base() -> str:
    return BASE_URL


@pytest.fixture(scope="session")
def client() -> Iterator[httpx.Client]:
    """未认证客户端（独立实例，不与 admin_client 共享 Cookie）。后端不可达时 skip。"""
    import socket

    host = "127.0.0.1"
    port = 8890
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.settimeout(2)
    reachable = sock.connect_ex((host, port)) == 0
    sock.close()
    if not reachable:
        pytest.skip(f"后端不可达 {BASE_URL}，请先启动 next-backend (npm run dev)")

    with httpx.Client(base_url=f"{BASE_URL}/api", timeout=30.0, follow_redirects=False) as c:
        yield c


@pytest.fixture(scope="session")
def admin_client() -> Iterator[httpx.Client]:
    """已登录的 owner 会话（独立实例，Cookie + Bearer 双通道）"""
    if not EMAIL or not PASSWORD:
        pytest.skip("需要设置 ERP_EMAIL / ERP_PASSWORD 才能执行需要登录态的用例")

    import socket

    host = "127.0.0.1"
    port = 8890
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.settimeout(2)
    reachable = sock.connect_ex((host, port)) == 0
    sock.close()
    if not reachable:
        pytest.skip(f"后端不可达 {BASE_URL}")

    with httpx.Client(base_url=f"{BASE_URL}/api", timeout=30.0, follow_redirects=False) as c:
        resp = c.post("/login", json={"email": EMAIL, "password": PASSWORD, "remember": False})
        assert resp.status_code == 200, f"登录失败：{resp.status_code} {resp.text}"

        token = resp.json().get("result", {}).get("token")
        if token:
            c.headers["Authorization"] = f"Bearer {token}"
        yield c


@pytest.fixture(scope="session")
def db():
    """数据库连接（用于账实一致性校验）"""
    if not DATABASE:
        pytest.skip("需要设置 ERP_DATABASE 才能执行 DB 校验用例")
    psycopg2 = pytest.importorskip("psycopg2")
    conn = psycopg2.connect(DATABASE)
    yield conn
    conn.close()


@pytest.fixture(scope="session")
def db_cursor(db):
    cur = db.cursor()
    yield cur
    cur.close()


@pytest.fixture(scope="session")
def cp_db(db):
    """控制平面表就绪的连接：迁移未应用时 skip，而不是把不变量测试判红。"""
    import _invariants  # noqa: WPS433

    missing = _invariants.missing_cp_tables(db)
    if missing:
        pytest.skip(f"控制平面表未创建（{', '.join(missing)}），先跑 npm run db:migrate")
    return db



def unique(prefix: str) -> str:
    """生成唯一后缀，避免测试数据互相污染"""
    return f"{prefix}{uuid.uuid4().hex[:10]}"


def create_product(client: httpx.Client, name: str, barcode: str, **extra) -> dict:
    """建商品并返回创建结果"""
    payload = {
        "name": name,
        "barcode": barcode,
        "unit": "个",
        "costPrice": 10,
        "retailPrice": 12,
        **extra,
    }
    resp = client.post("/product/create", json=payload)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body.get("success") is True, body
    return body["result"]


def create_client(client: httpx.Client, name: str) -> dict:
    resp = client.post("/client/create", json={"name": name, "enabled": True})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body.get("success") is True, body
    return body["result"]