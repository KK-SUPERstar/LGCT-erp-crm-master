"""
Business Integrity Kernel 真实集成验收（HTTP + PostgreSQL）。

覆盖：
  - 不变量注册表 / 管理接入 API / 核心策略不可关闭
  - 数据库约束（CHECK NOT VALID）与总账触发器（FIN-01 / FIN-02 / FIN-03）
  - 正常业务链路提交前校验（INV-01 / INV-02 / PUR-01 / SAL-01 / DOC-01 / WF-01 / TEN-01 / CON-01）
  - 并发扣减、故障回滚、幂等重放、跨租户访问拒绝
  - 销售退货 / 采购退货凭证与数量边界
  - 周期对账发现脏账并留下运行记录

所有断言均基于真实 HTTP 响应与真实 PostgreSQL 查询，不使用模拟结果。
"""
from __future__ import annotations

import os
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor

import httpx
import psycopg2
import pytest

from conftest import BASE_URL, DATABASE, EMAIL, PASSWORD, create_client, create_product, unique

pytestmark = [pytest.mark.core, pytest.mark.db]

API = f"{BASE_URL}/api"


def _require_env():
    if not DATABASE:
        pytest.skip("需要设置 ERP_DATABASE 才能执行真实数据库验收")
    if not EMAIL or not PASSWORD:
        pytest.skip("需要设置 ERP_EMAIL / ERP_PASSWORD 才能执行真实 HTTP 验收")


@pytest.fixture
def pg():
    """独立自动提交连接：用于测试自己的 SQL 断言/设置，不污染 conftest 的 db_cursor。"""
    _require_env()
    psycopg2 = pytest.importorskip("psycopg2")
    conn = psycopg2.connect(DATABASE)
    conn.autocommit = True
    yield conn
    conn.close()


@pytest.fixture(scope="module")
def srv_client():
    """服务端管理登录会话（只登录一次，避免触发管理登录限流）。"""
    _require_env()
    with httpx.Client(base_url=API, timeout=30.0) as c:
        r = c.post("/server-admin/login", json={"username": EMAIL, "password": PASSWORD})
        assert r.status_code == 200, f"服务端管理登录失败：{r.status_code} {r.text}"
        result = r.json().get("result") or {}
        token = result.get("token") or result.get("accessToken")
        assert token, f"管理登录未返回令牌：{r.text}"
        c.headers["Authorization"] = f"Bearer {token}"
        yield c


def _q1(conn, sql: str, params=()):
    cur = conn.cursor()
    cur.execute(sql, params)
    row = cur.fetchone()
    cur.close()
    return row


def _qa(conn, sql: str, params=()):
    cur = conn.cursor()
    cur.execute(sql, params)
    rows = cur.fetchall()
    cur.close()
    return rows


def _stock(conn, product_id: str) -> float:
    row = _q1(conn, 'SELECT COALESCE("stock",0)::numeric FROM "products" WHERE "_id" = %s', (product_id,))
    return float(row[0]) if row else 0.0


def _tenant_of(conn, table: str, row_id: str) -> str:
    """main 的租户是登录租户（非 'default'）：断言用租户一律从数据行反查。"""
    row = _q1(conn, f'SELECT "tenant_id" FROM "{table}" WHERE "_id" = %s', (row_id,))
    assert row, f"{table} 行不存在：{row_id}"
    return row[0]


def _make_stock(client: httpx.Client, qty: float, cost: float = 10.0):
    barcode = unique("BC-BI")
    product = create_product(client, unique("BI商品"), barcode, costPrice=cost)
    r = client.post(
        "/inventory/bulkCreate",
        json={"type": "in", "items": [{"barcode": barcode, "quantity": qty, "costPrice": cost}]},
    )
    assert r.status_code == 200, r.text
    result = r.json().get("result") or {}
    assert result.get("successCount", 0) >= 1, f"入库失败：{r.text}"
    return product, barcode


def _create_sale(client: httpx.Client, client_id: str, barcode: str, qty: float, price: float, **extra):
    payload = {"client": client_id, "items": [{"barcode": barcode, "quantity": qty, "price": price}], **extra}
    return client.post("/sale/create", json=payload)


def _voucher(conn, tenant: str, source_type: str, source_id: str):
    rows = _qa(
        conn,
        """SELECT "_id", "status", "voucher_no", "period"
             FROM "fin_vouchers"
            WHERE "tenant_id" = %s AND "source_type" = %s AND "source_id" = %s
            ORDER BY "created_at" DESC LIMIT 1""",
        (tenant, source_type, source_id),
    )
    return rows[0] if rows else None


def _voucher_totals(conn, voucher_id: str):
    row = _q1(
        conn,
        """SELECT COALESCE(SUM("debit"),0)::numeric, COALESCE(SUM("credit"),0)::numeric
             FROM "fin_voucher_lines" WHERE "voucher_id" = %s""",
        (voucher_id,),
    )
    return float(row[0]), float(row[1])


# ---------------------------------------------------------------------------
# 1. 注册表 / 管理 API / 核心策略保护
# ---------------------------------------------------------------------------


def test_registry_and_management_api(srv_client, pg):
    r = srv_client.get("/server-admin/integrity")
    assert r.status_code == 200, r.text
    data = r.json()["result"]
    assert data["coverage"]["total"] == 13
    codes = {x["code"] for x in data["registry"]}
    assert codes == {"INV-01", "INV-02", "FIN-01", "FIN-02", "FIN-03", "PUR-01", "SAL-01", "DOC-01", "MFG-01", "QMS-01", "TEN-01", "CON-01", "WF-01"}
    by_code = {x["code"]: x for x in data["registry"]}
    # 诚实标注：当前分支没有生产/质检模块，不伪造 enforced
    assert by_code["MFG-01"]["status"] == "gap"
    assert by_code["QMS-01"]["status"] == "gap"
    assert by_code["CON-01"]["status"] == "partial"
    assert by_code["WF-01"]["status"] == "partial"
    # 诚实口径（B-063 一期 + B-064 板块二）：sale/inventory/payment/purchase/purchasereturn/
    # salesreturn/invoice 内核实线后，PUR-01/FIN-02/FIN-03 升级 enforced；
    # FIN-01/DOC-01/CON-01/WF-01 的剩余模块接线如实标注 partial，不虚报 enforced
    assert data["coverage"]["enforced"] == 7
    assert data["coverage"]["partial"] == 4
    assert data["coverage"]["gap"] == 2
    for enforced_code in ("INV-01", "INV-02", "SAL-01", "TEN-01", "PUR-01", "FIN-02", "FIN-03"):
        assert by_code[enforced_code]["status"] == "enforced", f"{enforced_code} 应为 enforced：{by_code[enforced_code]}"
    for partial_code in ("FIN-01", "DOC-01", "CON-01", "WF-01"):
        assert by_code[partial_code]["status"] == "partial", f"{partial_code} 应为 partial：{by_code[partial_code]}"
    for key in ("violations", "reconciliations", "migrationIssues", "idempotencyStats", "voucherStats", "executionStats"):
        assert key in data

    # main 管理视图无独立 coverage 视图（覆盖率在 overview 内返回）；policies 视图必须携带 tenantId
    any_tenant = _q1(pg, 'SELECT "tenant_id" FROM "products" WHERE "removed" = false LIMIT 1')[0]
    for view in ("overview", "registry", "versions", "policies", "violations", "reconciliations", "migration_issues"):
        extra = f"&tenantId={any_tenant}" if view == "policies" else ""
        vr = srv_client.get(f"/server-admin/integrity?view={view}{extra}")
        assert vr.status_code == 200, f"{view}: {vr.status_code} {vr.text}"

    # 核心不变量不可被租户策略关闭（HTTP 403 + DB 触发器兜底）
    close = srv_client.post(
        "/server-admin/integrity",
        json={"action": "set_policy", "tenantId": "default", "invariantCode": "INV-01", "enabled": False},
    )
    assert close.status_code == 403, close.text
    assert "不允许" in close.json().get("message", "")

    allow = srv_client.post(
        "/server-admin/integrity",
        json={"action": "set_policy", "tenantId": "default", "invariantCode": "CON-01", "enabled": True, "config": {"requiredIn": []}},
    )
    assert allow.status_code == 200, allow.text
    assert allow.json()["result"]["enabled"] is True
    # 非法 requiredIn 必须在保存策略前拒绝
    bad_policy = srv_client.post(
        "/server-admin/integrity",
        json={"action": "set_policy", "tenantId": "default", "invariantCode": "CON-01", "enabled": True, "config": {"requiredIn": "sale"}},
    )
    assert bad_policy.status_code == 400, bad_policy.text
    assert "requiredIn" in bad_policy.json().get("message", "")

    # 触发真实对账，并确认运行记录落库
    rec = srv_client.post("/server-admin/integrity", json={"action": "reconcile", "tenantId": "default"})
    assert rec.status_code == 200, rec.text
    result = rec.json()["result"]
    assert result["status"] in ("passed", "failed")
    assert result["runId"]
    assert _q1(pg, 'SELECT COUNT(*) FROM "bi_reconciliation_runs" WHERE "_id" = %s', (result["runId"],))[0] == 1


def test_integrity_control_plane_service_token_scope():
    """独立控制平面服务令牌只能访问业务完整性接口，不能调用其他运维接口。"""
    token = os.environ.get("ERP_INTEGRITY_CONTROL_PLANE_TOKEN", "").strip()
    if not token:
        pytest.skip("需要 ERP_INTEGRITY_CONTROL_PLANE_TOKEN 才能验证控制平面服务令牌")
    with httpx.Client(base_url=API, timeout=30.0) as c:
        # 不带令牌 / 错误令牌均拒绝
        assert c.get("/server-admin/integrity").status_code == 401
        c.headers["X-Control-Plane-Token"] = "x" * max(32, len(token))
        assert c.get("/server-admin/integrity").status_code == 401

        # 正确服务令牌可读取注册表/覆盖率
        c.headers["X-Control-Plane-Token"] = token
        r = c.get("/server-admin/integrity?view=coverage")
        assert r.status_code == 200, r.text
        assert r.json()["result"]["total"] == 13

        # 同一令牌不能访问非完整性运维接口（最小权限）
        denied = c.get("/server-admin/config")
        assert denied.status_code == 401, denied.text


# ---------------------------------------------------------------------------
# 2. 数据库约束与总账触发器（FIN-01 / FIN-02）
# ---------------------------------------------------------------------------


def test_db_constraints_and_ledger_triggers(admin_client, pg):
    _require_env()
    product, barcode = _make_stock(admin_client, 5, cost=10)
    client = create_client(admin_client, unique("BI客户"))
    sale_resp = _create_sale(admin_client, client["_id"], barcode, 1, 12)
    assert sale_resp.status_code == 200, sale_resp.text
    sale_id = sale_resp.json()["result"]["_id"]

    # main 口径（CAP-GAP-025）：建单只承诺（软预留），出库确认（delivery）时点才实扣库存并过账凭证
    tenant = _tenant_of(pg, "products", product["_id"])
    delivery_resp = admin_client.patch(f"/sale/delivery/{sale_id}", json={})
    assert delivery_resp.status_code == 200, delivery_resp.text

    v = _voucher(pg, tenant, "sale", sale_id)
    assert v and v[1] == "posted", f"销售单未生成已过账凭证：{v}"
    debit, credit = _voucher_totals(pg, v[0])
    assert debit > 0 and abs(debit - credit) < 0.0001

    # FIN-02：已过账凭证与分录禁止直接修改/删除
    with pytest.raises(psycopg2.Error) as e1:
        cur = pg.cursor()
        cur.execute('UPDATE "fin_vouchers" SET "memo" = %s WHERE "_id" = %s', ("篡改", v[0]))
        cur.close()
    assert "已过账" in str(e1.value), str(e1.value)

    with pytest.raises(psycopg2.Error) as e2:
        cur = pg.cursor()
        cur.execute('DELETE FROM "fin_voucher_lines" WHERE "voucher_id" = %s', (v[0],))
        cur.close()
    assert "已过账" in str(e2.value), str(e2.value)

    # FIN-01：草稿凭证借贷不平衡时禁止过账（数据库触发器）
    vid = f"v-test-{uuid.uuid4().hex[:16]}"
    src = f"manual-{uuid.uuid4().hex[:12]}"
    cur = pg.cursor()
    cur.execute(
        """INSERT INTO "fin_vouchers"
           ("_id","tenant_id","voucher_no","voucher_date","period","status","source_type","source_id","memo")
           VALUES (%s,'default',%s,'2026-12-15','2026-12','draft','manual_test',%s,'不平衡测试')""",
        (vid, f"JV-TEST-{vid[-6:]}", src),
    )
    cur.execute(
        """INSERT INTO "fin_voucher_lines" ("_id","voucher_id","tenant_id","line_no","account_code","account_name","debit","credit")
           VALUES (%s,%s,'default',1,'1405','库存商品',100,0), (%s,%s,'default',2,'2202','应付账款',0,90)""",
        (f"{vid}-1", vid, f"{vid}-2", vid),
    )
    cur.close()
    try:
        with pytest.raises(psycopg2.Error) as e3:
            cur = pg.cursor()
            cur.execute('UPDATE "fin_vouchers" SET "status" = %s WHERE "_id" = %s', ("posted", vid))
            cur.close()
        assert "借贷不平衡" in str(e3.value), str(e3.value)
    finally:
        cur = pg.cursor()
        cur.execute('DELETE FROM "fin_voucher_lines" WHERE "voucher_id" = %s', (vid,))
        cur.execute('DELETE FROM "fin_vouchers" WHERE "_id" = %s', (vid,))
        cur.close()

    # CHECK NOT VALID：新写入/更新立即生效（负库存、超收金额）
    with pytest.raises(psycopg2.Error) as e4:
        cur = pg.cursor()
        cur.execute('UPDATE "products" SET "stock" = -1 WHERE "_id" = %s', (product["_id"],))
        cur.close()
    assert "ck_products_stock_nonnegative" in str(e4.value) or "check" in str(e4.value).lower()

    with pytest.raises(psycopg2.Error) as e5:
        cur = pg.cursor()
        cur.execute('UPDATE "sales" SET "paidAmount" = "totalAmount" + 1 WHERE "_id" = %s', (sale_id,))
        cur.close()
    assert "ck_sales_paid_within_total" in str(e5.value) or "check" in str(e5.value).lower()


# ---------------------------------------------------------------------------
# 3. FIN-03 关账期间禁止记账 + 事务整体回滚 + 违规审计
# ---------------------------------------------------------------------------


def test_closed_period_rolls_back_sale_and_records_violation(admin_client, pg):
    _require_env()
    product, barcode = _make_stock(admin_client, 5, cost=10)
    client = create_client(admin_client, unique("FIN03客户"))
    before_stock = _stock(pg, product["_id"])
    assert abs(before_stock - 5) < 0.0001

    tenant = _tenant_of(pg, "products", product["_id"])
    cur = pg.cursor()
    cur.execute(
        """INSERT INTO "fin_accounting_periods" ("tenant_id","period","status","closed_at","closed_by")
           VALUES (%s,'2026-12','closed',now(),'pytest')
           ON CONFLICT ("tenant_id","period")
           DO UPDATE SET "status"='closed', "closed_at"=now(), "closed_by"='pytest'""",
        (tenant,),
    )
    cur.close()
    req_id = f"fin03-{uuid.uuid4().hex[:12]}"
    try:
        # main 口径（CAP-GAP-025）：建单只承诺不触发记账，FIN-03 在出库确认过账时点校验
        resp = admin_client.post(
            "/sale/create",
            json={
                "client": client["_id"],
                "date": "2026-12-15",
                "items": [{"barcode": barcode, "quantity": 1, "price": 12}],
            },
        )
        assert resp.status_code == 200, resp.text
        sale_id = resp.json()["result"]["_id"]

        blocked = admin_client.patch(
            f"/sale/delivery/{sale_id}",
            headers={"X-Request-Id": req_id},
            json={},
        )
        assert blocked.status_code in (400, 409), blocked.text
        assert "已关闭" in blocked.json().get("message", ""), blocked.text

        # 事务整体回滚：库存未扣、出库流水未残留、出库确认与凭证过账未生效
        assert abs(_stock(pg, product["_id"]) - before_stock) < 0.0001
        assert _q1(pg, 'SELECT COUNT(*) FROM "inventories" WHERE "product" = %s AND "removed" = false AND "sourceType" = %s', (product["_id"], "sale"))[0] == 0
        assert _q1(pg, 'SELECT "deliveryStatus" FROM "sales" WHERE "_id" = %s', (sale_id,))[0] == "pending"
        assert _voucher(pg, tenant, "sale", sale_id) is None

        # 违规审计已落库（在事务回滚外记录）
        vio = _q1(
            pg,
            """SELECT COUNT(*) FROM "bi_audit_violations"
                WHERE "tenant_id"=%s AND "invariant_code"='FIN-03' AND "request_id" = %s""",
            (tenant, req_id),
        )[0]
        assert vio >= 1, "关账期间过账失败未写入 bi_audit_violations"
    finally:
        cur = pg.cursor()
        cur.execute('DELETE FROM "fin_accounting_periods" WHERE "tenant_id"=%s AND "period"=\'2026-12\'', (tenant,))
        cur.close()

    # 恢复开账后同一单据出库确认可以成功（过账补记）
    ok = admin_client.patch(f"/sale/delivery/{sale_id}", json={})
    assert ok.status_code == 200, ok.text
    assert abs(_stock(pg, product["_id"]) - (before_stock - 1)) < 0.0001
    v = _voucher(pg, tenant, "sale", sale_id)
    assert v and v[1] == "posted", f"开账后出库过账凭证缺失：{v}"


# ---------------------------------------------------------------------------
# 4. CON-01 幂等重放：销售与收款只扣一次 / 只收一次
# ---------------------------------------------------------------------------


def test_idempotency_replay_sale_and_payment(admin_client, pg):
    _require_env()
    product, barcode = _make_stock(admin_client, 10, cost=10)
    client = create_client(admin_client, unique("CON01客户"))
    stock_before = _stock(pg, product["_id"])

    sale_key = f"sale-key-{uuid.uuid4().hex[:16]}"
    sale_payload = {"client": client["_id"], "items": [{"barcode": barcode, "quantity": 2, "price": 50}]}
    r1 = admin_client.post("/sale/create", headers={"Idempotency-Key": sale_key}, json=sale_payload)
    assert r1.status_code == 200, r1.text
    r2 = admin_client.post("/sale/create", headers={"Idempotency-Key": sale_key}, json=sale_payload)
    assert r2.status_code == 200, r2.text
    assert r2.headers.get("idempotent-replayed") == "true"
    assert r1.json()["result"]["_id"] == r2.json()["result"]["_id"]

    assert _q1(pg, 'SELECT COUNT(*) FROM "sales" WHERE "client" = %s AND "removed" = false', (client["_id"],))[0] == 1
    # main 口径（CAP-GAP-025）：建单只承诺不扣库存；重放断言以单据行数与响应一致性为准
    assert abs(_stock(pg, product["_id"]) - stock_before) < 0.0001, "建单不应扣减库存"

    # 收款幂等：确认应收 → 同键提交两次，只收一次、只核销一次（B-064 板块二已接线）
    sale_auto = _create_sale(admin_client, client["_id"], barcode, 1, 100, autoReceivableConfirm=True)
    assert sale_auto.status_code == 200, sale_auto.text
    sale_id = sale_auto.json()["result"]["_id"]
    pay_key = f"pay-key-{uuid.uuid4().hex[:16]}"
    pay_payload = {"sale": sale_id, "client": client["_id"], "amount": 40}
    p1 = admin_client.post("/payment/create", headers={"Idempotency-Key": pay_key}, json=pay_payload)
    assert p1.status_code == 200, p1.text
    p2 = admin_client.post("/payment/create", headers={"Idempotency-Key": pay_key}, json=pay_payload)
    assert p2.status_code == 200, p2.text
    assert p2.headers.get("idempotent-replayed") == "true"
    assert p1.json()["result"]["_id"] == p2.json()["result"]["_id"]

    paid = _q1(pg, 'SELECT COALESCE("paidAmount",0)::numeric FROM "sales" WHERE "_id" = %s', (sale_id,))[0]
    assert abs(float(paid) - 40.0) < 0.001, f"幂等重放导致重复收款：{paid}"
    pay_tenant = _tenant_of(pg, "sales", sale_id)
    pay_row = _voucher(pg, pay_tenant, "payment", p1.json()["result"]["_id"])
    assert pay_row and pay_row[1] == "posted", "收款未生成已过账凭证"
    # 核销流水必须带租户（007 修复回归）
    bad_tenant = _q1(
        pg,
        'SELECT COUNT(*) FROM "receivablesettlements" WHERE "sale" = %s AND COALESCE("tenant_id", \'\') = \'\'',
        (sale_id,),
    )[0]
    assert bad_tenant == 0, "核销流水缺少 tenant_id"


# ---------------------------------------------------------------------------
# 4b. CON-01 租户策略 requiredIn：策略必须真实阻断无幂等键的销售/收款
# ---------------------------------------------------------------------------


def test_con01_tenant_policy_enforces_idempotency(admin_client, srv_client, pg):
    _require_env()
    tenant = f"tenant-con01-{uuid.uuid4().hex[:8]}"
    admin_id = f"admin-con01-{uuid.uuid4().hex[:12]}"
    email = f"{admin_id}@test.local"
    cur = pg.cursor()
    cur.execute(
        """SELECT ap."password", ap."salt" FROM "adminpasswords" ap
            JOIN "admins" a ON a."_id" = ap."user"
            WHERE a."email" = %s AND ap."removed" = false
            LIMIT 1""",
        (EMAIL,),
    )
    pwd_hash, salt = cur.fetchone()
    cur.execute(
        """INSERT INTO "admins" ("_id","removed","enabled","email","name","role","tenant_id")
           VALUES (%s,false,true,%s,'CON01策略管理员','owner',%s)""",
        (admin_id, email, tenant),
    )
    cur.execute(
        """INSERT INTO "adminpasswords" ("_id","removed","user","password","salt")
           VALUES (%s,false,%s,%s,%s)""",
        (f"pwd-{admin_id}", admin_id, pwd_hash, salt),
    )
    cur.close()

    try:
        policy = srv_client.post(
            "/server-admin/integrity",
            json={
                "action": "set_policy",
                "tenantId": tenant,
                "invariantCode": "CON-01",
                "enabled": True,
                "config": {"requiredIn": ["sale", "payment"]},
            },
        )
        assert policy.status_code == 200, policy.text
        assert policy.json()["result"]["config"]["requiredIn"] == ["sale", "payment"]

        with httpx.Client(base_url=API, timeout=30.0) as b:
            lr = b.post("/login", json={"email": email, "password": PASSWORD, "remember": False})
            assert lr.status_code == 200, f"CON01 租户登录失败：{lr.status_code} {lr.text}"
            b.headers["Authorization"] = f"Bearer {lr.json()['result']['token']}"

            barcode = unique("BC-CON01-POLICY")
            seeded = b.post(
                "/inventory/bulkCreate",
                json={
                    "type": "in",
                    "items": [{"barcode": barcode, "name": unique("CON01策略商品"), "quantity": 10, "costPrice": 10}],
                },
            )
            assert seeded.status_code == 200, seeded.text
            seeded_result = seeded.json().get("result") or {}
            assert seeded_result.get("successCount") == 1, seeded.text
            product = _q1(
                pg,
                'SELECT "_id" FROM "products" WHERE "barcode" = %s AND "tenant_id" = %s AND "removed" = false',
                (barcode, tenant),
            )
            assert product, "批量入库未在租户作用域内创建商品"
            product_id = product[0]
            client = create_client(b, unique("CON01策略客户"))
            stock_before = _stock(pg, product_id)

            sale_payload = {"client": client["_id"], "items": [{"barcode": barcode, "quantity": 2, "price": 50}]}
            missing = b.post("/sale/create", json=sale_payload)
            assert missing.status_code == 400, missing.text
            assert "Idempotency-Key" in missing.json().get("message", "")
            assert _stock(pg, product_id) == stock_before, "无幂等键的销售被拒绝后仍改变了库存"
            assert _q1(pg, 'SELECT COUNT(*) FROM "sales" WHERE "tenant_id" = %s AND "removed" = false', (tenant,))[0] == 0
            violation = _q1(
                pg,
                """SELECT COUNT(*) FROM "bi_audit_violations"
                    WHERE "tenant_id" = %s AND "invariant_code" = 'CON-01'
                      AND "entity" = 'sale' AND "action" = 'create'""",
                (tenant,),
            )[0]
            assert violation >= 1, "无幂等键被拒绝后未留下 CON-01 违规审计"

            sale_key = f"sale-policy-{uuid.uuid4().hex[:12]}"
            s1 = b.post("/sale/create", headers={"Idempotency-Key": sale_key}, json=sale_payload)
            assert s1.status_code == 200, s1.text
            s2 = b.post("/sale/create", headers={"Idempotency-Key": sale_key}, json=sale_payload)
            assert s2.status_code == 200, s2.text
            assert s2.headers.get("idempotent-replayed") == "true"
            assert s1.json()["result"]["_id"] == s2.json()["result"]["_id"]
            # main 口径（CAP-GAP-025）：建单只承诺不扣库存，出库确认才实扣
            assert abs(_stock(pg, product_id) - stock_before) < 0.0001

            # B-064 板块二已接线：payment 幂等强制与核销断言
            auto = b.post(
                "/sale/create",
                headers={"Idempotency-Key": f"sale-auto-{uuid.uuid4().hex[:12]}"},
                json={**sale_payload, "autoReceivableConfirm": True},
            )
            assert auto.status_code == 200, auto.text
            sale_id = auto.json()["result"]["_id"]
            pay_payload = {"sale": sale_id, "client": client["_id"], "amount": 40}
            pay_missing = b.post("/payment/create", json=pay_payload)
            assert pay_missing.status_code == 400, pay_missing.text
            assert "Idempotency-Key" in pay_missing.json().get("message", "")
            assert _q1(pg, 'SELECT COUNT(*) FROM "payments" WHERE "tenant_id" = %s', (tenant,))[0] == 0

            pay_key = f"pay-policy-{uuid.uuid4().hex[:12]}"
            p1 = b.post("/payment/create", headers={"Idempotency-Key": pay_key}, json=pay_payload)
            assert p1.status_code == 200, p1.text
            p2 = b.post("/payment/create", headers={"Idempotency-Key": pay_key}, json=pay_payload)
            assert p2.status_code == 200, p2.text
            assert p2.headers.get("idempotent-replayed") == "true"
            assert p1.json()["result"]["_id"] == p2.json()["result"]["_id"]
            paid = _q1(pg, 'SELECT COALESCE("paidAmount",0)::numeric FROM "sales" WHERE "_id" = %s', (sale_id,))[0]
            assert abs(float(paid) - 40.0) < 0.001
    finally:
        cur = pg.cursor()
        cur.execute('DELETE FROM "adminpasswords" WHERE "user" = %s', (admin_id,))
        cur.execute('DELETE FROM "admins" WHERE "_id" = %s', (admin_id,))
        cur.close()


# ---------------------------------------------------------------------------
# 5. INV-01 并发原子扣减：库存 100 同时出库 80×2，只能成功一单
# ---------------------------------------------------------------------------


def test_concurrent_sales_do_not_oversell(admin_client, pg):
    _require_env()
    client = create_client(admin_client, unique("并发客户"))
    auth = admin_client.headers.get("Authorization")
    assert auth, "admin_client 缺少 Bearer 令牌"

    # main 口径（CAP-GAP-025）：建单只承诺（软预留），超卖防线在出库确认（delivery）时点。
    # 建单可用性校验读取的是已提交预留，存在竞态窗口；用栅栏同步 + 预热连接 + 有限重试
    # 保证两单并发承诺成功（每次重试用全新商品，被拒建单不留业务副作用）。
    sale_ids = None
    product = None
    codes = []
    for attempt in range(4):
        product, barcode = _make_stock(admin_client, 100, cost=10)
        clients = [
            httpx.Client(base_url=API, timeout=30.0, headers={"Authorization": auth}) for _ in range(2)
        ]
        for c in clients:
            c.get("/health")  # 预热 TCP 连接，缩小并发启动抖动
        barrier = threading.Barrier(2)

        def do_sale(i: int):
            c = clients[i]
            barrier.wait(timeout=30)
            return c.post(
                "/sale/create",
                headers={"X-Request-Id": f"conc-{attempt}-{i}-{uuid.uuid4().hex[:8]}"},
                json={"client": client["_id"], "items": [{"barcode": barcode, "quantity": 80, "price": 12}]},
            )

        try:
            with ThreadPoolExecutor(max_workers=2) as ex:
                results = list(ex.map(do_sale, [0, 1]))
        finally:
            for c in clients:
                c.close()
        codes = [r.status_code for r in results]
        if codes == [200, 200]:
            sale_ids = [r.json()["result"]["_id"] for r in results]
            assert len(set(sale_ids)) == 2, f"并发建单应产生两张独立销售单：{sale_ids}"
            break

    assert sale_ids is not None, (
        f"并发承诺建单未能在重试窗口内双双成功（建单竞态未赢得）：codes={codes}"
    )

    # 超卖防线在出库确认时点：并发 delivery 只允许一单实扣成功
    delivery_clients = [
        httpx.Client(base_url=API, timeout=30.0, headers={"Authorization": auth}) for _ in range(2)
    ]
    delivery_barrier = threading.Barrier(2)

    def do_delivery(i: int):
        c = delivery_clients[i]
        delivery_barrier.wait(timeout=30)
        return c.patch(
            f"/sale/delivery/{sale_ids[i]}",
            headers={"X-Request-Id": f"conc-dlv-{i}-{uuid.uuid4().hex[:8]}"},
            json={},
        )

    try:
        with ThreadPoolExecutor(max_workers=2) as ex:
            delivered = list(ex.map(do_delivery, [0, 1]))
    finally:
        for c in delivery_clients:
            c.close()
    d_codes = sorted(r.status_code for r in delivered)
    assert d_codes.count(200) == 1 and any(c in (400, 409) for c in d_codes), (
        f"并发出库应恰好一单一拒：{d_codes} {[r.text[:200] for r in delivered]}"
    )

    final_stock = _stock(pg, product["_id"])
    assert abs(final_stock - 20) < 0.0001, f"并发后库存应为 20（只实扣一份 80），实际 {final_stock}"
    # INV-02 口径：账面库存 == 库存流水净额（失败出库整体回滚不留半截流水）
    net_flow = _q1(
        pg,
        """SELECT COALESCE(SUM(CASE WHEN "type" = 'in' THEN "quantity" ELSE -"quantity" END),0)::numeric
             FROM "inventories" WHERE "product" = %s AND "removed" = false""",
        (product["_id"],),
    )[0]
    assert abs(final_stock - float(net_flow)) < 0.0001, f"库存 {final_stock} 与流水净额 {net_flow} 不一致"
    sell_count = _q1(pg, 'SELECT COUNT(*) FROM "sales" WHERE "client" = %s AND "removed" = false', (client["_id"],))[0]
    assert sell_count >= 2, f"承诺模型下并发建单应至少有两张销售单，实际 {sell_count}"
    confirmed_count = _q1(
        pg,
        'SELECT COUNT(*) FROM "sales" WHERE "client" = %s AND "removed" = false AND "deliveryStatus" = \'confirmed\'',
        (client["_id"],),
    )[0]
    assert confirmed_count == 1, f"应只有一张销售单完成出库确认，实际 {confirmed_count}"


# ---------------------------------------------------------------------------
# 6. INV-02 提交前校验失败：事务回滚 + 违规审计
# ---------------------------------------------------------------------------


def test_commit_check_rolls_back_stock_ledger_mismatch(admin_client, pg):
    _require_env()
    barcode = unique("INV02")
    product = create_product(admin_client, unique("INV02商品"), barcode, costPrice=10)
    pid = product["_id"]
    # 人为制造历史账实不一致：库存 5 但没有库存流水
    cur = pg.cursor()
    cur.execute('UPDATE "products" SET "stock" = 5 WHERE "_id" = %s', (pid,))
    cur.close()
    assert _stock(pg, pid) == 5.0

    req_id = f"inv02-{uuid.uuid4().hex[:12]}"
    resp = admin_client.post(
        "/inventory/create",
        headers={"X-Request-Id": req_id},
        json={"product": pid, "type": "in", "quantity": 1, "unitCost": 10},
    )
    assert resp.status_code == 409, f"账实不一致应在提交前拒绝：{resp.status_code} {resp.text}"
    assert "INV-02" in resp.json().get("message", ""), resp.text

    # 事务回滚：库存仍为 5，新增流水没有残留
    assert abs(_stock(pg, pid) - 5.0) < 0.0001, "提交前校验失败但库存更新未回滚"
    ledger_count = _q1(
        pg,
        'SELECT COUNT(*) FROM "inventories" WHERE "product" = %s AND "sourceType" = \'manual\' AND "removed" = false',
        (pid,),
    )[0]
    assert ledger_count == 0, "提交前校验失败但库存流水未回滚"

    vio = _q1(
        pg,
        """SELECT COUNT(*) FROM "bi_audit_violations"
            WHERE "tenant_id"=%s AND "invariant_code"='INV-02' AND "request_id" = %s""",
        (_tenant_of(pg, "products", pid), req_id),
    )[0]
    assert vio >= 1, "INV-02 提交前失败未写入违规审计"

    # 清理：标记为已移除，避免污染后续对账
    cur = pg.cursor()
    cur.execute('UPDATE "products" SET "removed" = true, "stock" = 0 WHERE "_id" = %s', (pid,))
    cur.close()


# ---------------------------------------------------------------------------
# 7. SAL-01 / PUR-01 / FIN-01：退货数量边界与凭证对称
# ---------------------------------------------------------------------------


def test_sales_return_bounds_and_vouchers(admin_client, pg):
    _require_env()
    product, barcode = _make_stock(admin_client, 10, cost=10)
    client = create_client(admin_client, unique("退货客户"))
    sale = _create_sale(admin_client, client["_id"], barcode, 2, 100)
    assert sale.status_code == 200, sale.text
    sale_id = sale.json()["result"]["_id"]
    # main 口径（CAP-GAP-025）：建单不扣库存，出库确认实扣 2 → 8
    assert abs(_stock(pg, product["_id"]) - 10) < 0.0001
    delivery_resp = admin_client.patch(f"/sale/delivery/{sale_id}", json={})
    assert delivery_resp.status_code == 200, delivery_resp.text
    assert abs(_stock(pg, product["_id"]) - 8) < 0.0001

    req_over = f"sal01-{uuid.uuid4().hex[:12]}"
    over = admin_client.post(
        "/salesreturn/create",
        headers={"X-Request-Id": req_over},
        json={"sale": sale_id, "client": client["_id"], "items": [{"barcode": barcode, "quantity": 3, "price": 100}]},
    )
    assert over.status_code == 400, over.text
    assert "可退" in over.json().get("message", ""), over.text
    assert abs(_stock(pg, product["_id"]) - 8) < 0.0001, "超退被拒后库存不得变化"
    assert _q1(pg, 'SELECT COUNT(*) FROM "salesreturns" WHERE "sale" = %s AND "removed" = false', (sale_id,))[0] == 0
    tenant = _tenant_of(pg, "products", product["_id"])
    assert _q1(
        pg,
        """SELECT COUNT(*) FROM "bi_audit_violations"
            WHERE "tenant_id"=%s AND "invariant_code"='SAL-01' AND "request_id" = %s""",
        (tenant, req_over),
    )[0] >= 1, "超退被拒未写入 SAL-01 违规审计"

    ret = admin_client.post(
        "/salesreturn/create",
        json={"sale": sale_id, "client": client["_id"], "items": [{"barcode": barcode, "quantity": 2, "price": 100}]},
    )
    assert ret.status_code == 200, ret.text
    ret_id = ret.json()["result"]["_id"]
    # 合法退货回补 2 件 → 库存回到 10；main 口径：应收冲减（returnDeducted）在财务确认时点生效
    assert abs(_stock(pg, product["_id"]) - 10) < 0.0001
    sale_row = _q1(pg, 'SELECT COALESCE("returnDeducted",0)::numeric FROM "sales" WHERE "_id" = %s', (sale_id,))[0]
    assert abs(float(sale_row)) < 0.001

    # 退货成本凭证（创建即回仓回成本）：借 库存商品 / 贷 主营业务成本 = 2×10
    cost_v = _voucher(pg, tenant, "salesreturn_cost", ret_id)
    assert cost_v and cost_v[1] == "posted", f"退货成本凭证缺失：{cost_v}"
    d, c = _voucher_totals(pg, cost_v[0])
    assert abs(d - 20.0) < 0.001 and abs(c - 20.0) < 0.001, f"退货成本凭证金额异常：{d}/{c}"

    fin = admin_client.post(f"/salesreturn/finance/{ret_id}", json={"status": "confirmed"})
    assert fin.status_code == 200, fin.text
    sale_row = _q1(pg, 'SELECT COALESCE("returnDeducted",0)::numeric FROM "sales" WHERE "_id" = %s', (sale_id,))[0]
    assert abs(float(sale_row) - 200.0) < 0.001

    # 财务确认后生成收入冲减凭证：借 主营业务收入 / 贷 应收账款 = 2×100
    rev_v = _voucher(pg, tenant, "salesreturn_revenue", ret_id)
    assert rev_v and rev_v[1] == "posted", f"退货收入凭证缺失：{rev_v}"
    d2, c2 = _voucher_totals(pg, rev_v[0])
    assert abs(d2 - 200.0) < 0.001 and abs(c2 - 200.0) < 0.001, f"退货收入凭证金额异常：{d2}/{c2}"

    # 撤销退货：库存冲销回 8、returnDeducted 回冲归零（与确认对称，main 可用）
    dele = admin_client.delete(f"/salesreturn/delete/{ret_id}")
    assert dele.status_code == 200, dele.text
    assert abs(_stock(pg, product["_id"]) - 8) < 0.0001
    sale_row2 = _q1(pg, 'SELECT COALESCE("returnDeducted",0)::numeric FROM "sales" WHERE "_id" = %s', (sale_id,))[0]
    assert abs(float(sale_row2)) < 0.001

    # 删除对称冲销：原成本/收入凭证经反向凭证冲销（FIN-02）
    for st in ("salesreturn_cost_reversal", "salesreturn_revenue_reversal"):
        v = _voucher(pg, tenant, st, ret_id)
        assert v and v[1] == "posted", f"缺少反向凭证 {st}"


def test_purchase_return_bounds_and_voucher(admin_client, pg):
    _require_env()
    # B-064 板块二已接线：数量边界/凭证/冲销断言恢复为真断言
    supplier = admin_client.post("/supplier/create", json={"name": unique("BI供应商")}).json()["result"]
    product, barcode = _make_stock(admin_client, 1, cost=10)  # 仅为取得可用商品，采购会再次入库
    purchase = admin_client.post(
        "/purchase/create",
        json={
            "supplier": supplier["_id"],
            "items": [{"product": product["_id"], "quantity": 5, "costPrice": 10}],
            "note": unique("bi-pur-"),
        },
    )
    assert purchase.status_code == 200, purchase.text
    pid = purchase.json()["result"]["_id"]
    assert admin_client.post(f"/purchase/audit/{pid}", json={"status": "approved"}).status_code == 200
    rec = admin_client.post(f"/purchase/receive/{pid}", json={})
    assert rec.status_code == 200, rec.text
    assert abs(_stock(pg, product["_id"]) - 6) < 0.0001

    ret = admin_client.post(
        "/purchasereturn/create",
        json={"purchase": pid, "supplier": supplier["_id"], "items": [{"product": product["_id"], "quantity": 2, "price": 10}]},
    )
    assert ret.status_code == 200, ret.text
    ret_id = ret.json()["result"]["_id"]
    assert abs(_stock(pg, product["_id"]) - 4) < 0.0001
    tenant = _tenant_of(pg, "products", product["_id"])
    v = _voucher(pg, tenant, "purchasereturn", ret_id)
    assert v and v[1] == "posted", f"采购退货凭证缺失：{v}"
    d, c = _voucher_totals(pg, v[0])
    assert abs(d - 20.0) < 0.001 and abs(c - 20.0) < 0.001, f"采购退货凭证金额异常：{d}/{c}"

    req_over = f"pur01-{uuid.uuid4().hex[:12]}"
    over = admin_client.post(
        "/purchasereturn/create",
        headers={"X-Request-Id": req_over},
        json={"purchase": pid, "supplier": supplier["_id"], "items": [{"product": product["_id"], "quantity": 4, "price": 10}]},
    )
    assert over.status_code == 400, over.text
    assert "可退" in over.json().get("message", ""), over.text
    assert _q1(
        pg,
        """SELECT COUNT(*) FROM "bi_audit_violations"
            WHERE "tenant_id"=%s AND "invariant_code"='PUR-01' AND "request_id" = %s""",
        (tenant, req_over,),
    )[0] >= 1

    returned = _q1(pg, 'SELECT COALESCE("returnedAmount",0)::numeric FROM "purchases" WHERE "_id" = %s', (pid,))[0]
    assert abs(float(returned) - 20.0) < 0.001

    # 撤销采购退货：库存回补、returnedAmount 回滚、应付状态重算、原凭证冲销
    undone = admin_client.delete(f"/purchasereturn/delete/{ret_id}")
    assert undone.status_code == 200, undone.text
    assert abs(_stock(pg, product["_id"]) - 6) < 0.0001
    pur_row = _q1(
        pg,
        'SELECT COALESCE("returnedAmount",0)::numeric, "payableStatus" FROM "purchases" WHERE "_id" = %s',
        (pid,),
    )
    assert abs(float(pur_row[0])) < 0.001 and pur_row[1] == "open", pur_row
    rev = _voucher(pg, tenant, "purchasereturn_reversal", ret_id)
    assert rev and rev[1] == "posted", f"缺少采购退货冲销凭证：{rev}"
    rd, rc = _voucher_totals(pg, rev[0])
    assert abs(rd - 20.0) < 0.001 and abs(rc - 20.0) < 0.001, f"采购退货冲销凭证金额异常：{rd}/{rc}"
    active_flows = _q1(
        pg,
        """SELECT COUNT(*) FROM "inventories"
            WHERE "tenant_id"=%s AND "sourceType"='purchaseReturn'
              AND "sourceId" = %s AND "removed" = false""",
        (tenant, ret_id,),
    )[0]
    assert active_flows == 0, f"撤销后原退货出库流水应失效：{active_flows}"
    assert admin_client.delete(f"/purchasereturn/delete/{ret_id}").status_code == 404


def test_purchase_receive_and_return_concurrency(admin_client, pg):
    """并发收货只入库一次；并发退货不得超退（行锁 + 幂等）。"""
    _require_env()
    # B-064 板块二已接线：并发收货/退货断言恢复为真断言
    supplier = admin_client.post("/supplier/create", json={"name": unique("CONC供应商")}).json()["result"]
    product, _ = _make_stock(admin_client, 1, cost=10)
    purchase_resp = admin_client.post(
        "/purchase/create",
        json={
            "supplier": supplier["_id"],
            "items": [{"product": product["_id"], "quantity": 5, "costPrice": 10}],
            "note": unique("conc-pur-"),
        },
    )
    assert purchase_resp.status_code == 200, purchase_resp.text
    pid = purchase_resp.json()["result"]["_id"]
    assert admin_client.post(f"/purchase/audit/{pid}", json={"status": "approved"}).status_code == 200
    auth = admin_client.headers.get("Authorization")
    assert auth, "admin_client 缺少 Bearer 令牌"

    def do_receive(i: int):
        with httpx.Client(base_url=API, timeout=30.0, headers={"Authorization": auth}) as c:
            return c.post(f"/purchase/receive/{pid}", json={})

    with ThreadPoolExecutor(max_workers=2) as ex:
        received = list(ex.map(do_receive, [1, 2]))
    assert all(r.status_code == 200 for r in received), [r.text[:200] for r in received]
    # 初始库存 1 + 入库 5 = 6；只允许入库一次
    assert abs(_stock(pg, product["_id"]) - 6) < 0.0001
    tenant = _tenant_of(pg, "products", product["_id"])
    flow_count = _q1(
        pg,
        """SELECT COUNT(*) FROM "inventories"
            WHERE "tenant_id"=%s AND "sourceType"='purchase' AND "sourceId" = %s AND "removed"=false""",
        (tenant, pid),
    )[0]
    voucher_count = _q1(
        pg,
        """SELECT COUNT(*) FROM "fin_vouchers"
            WHERE "tenant_id"=%s AND "source_type"='purchase' AND "source_id" = %s""",
        (tenant, pid),
    )[0]
    assert flow_count == 1 and voucher_count == 1, f"重复入库/重复凭证：{flow_count}/{voucher_count}"

    def do_return(i: int):
        with httpx.Client(base_url=API, timeout=30.0, headers={"Authorization": auth}) as c:
            return c.post(
                "/purchasereturn/create",
                json={"purchase": pid, "supplier": supplier["_id"], "items": [{"product": product["_id"], "quantity": 4}]},
            )

    with ThreadPoolExecutor(max_workers=2) as ex:
        returned = list(ex.map(do_return, [1, 2]))
    codes = sorted(r.status_code for r in returned)
    assert codes.count(200) == 1 and any(c in (400, 409, 422) for c in codes), [r.text[:200] for r in returned]
    assert abs(_stock(pg, product["_id"]) - 2) < 0.0001
    returned_amt = _q1(pg, 'SELECT "returnedAmount" FROM "purchases" WHERE "_id" = %s', (pid,))[0]
    assert abs(float(returned_amt) - 40) < 0.001


# ---------------------------------------------------------------------------
# 8. WF-01 / PUR-01 / DOC-01：采购审批门禁与执行证据
# ---------------------------------------------------------------------------


def test_purchase_workflow_guard_and_execution_evidence(admin_client, pg):
    _require_env()
    supplier = admin_client.post("/supplier/create", json={"name": unique("WF供应商")}).json()["result"]
    product, _ = _make_stock(admin_client, 1, cost=10)
    purchase = admin_client.post(
        "/purchase/create",
        json={
            "supplier": supplier["_id"],
            "items": [{"product": product["_id"], "quantity": 3, "costPrice": 10}],
            "note": unique("bi-wf-"),
        },
    )
    assert purchase.status_code == 200, purchase.text
    pid = purchase.json()["result"]["_id"]

    req_id = f"wf01-{uuid.uuid4().hex[:12]}"
    blocked = admin_client.post(f"/purchase/receive/{pid}", headers={"X-Request-Id": req_id}, json={})
    assert blocked.status_code == 400, blocked.text
    assert "审核" in blocked.json().get("message", ""), blocked.text
    # WF-01 违规审计（B-064 板块二：拒绝计入内核违规审计）
    assert _q1(
        pg,
        """SELECT COUNT(*) FROM "bi_audit_violations"
            WHERE "tenant_id"=%s AND "invariant_code"='WF-01' AND "request_id" = %s""",
        (_tenant_of(pg, "purchases", pid), req_id),
    )[0] >= 1

    assert admin_client.post(f"/purchase/audit/{pid}", json={"status": "approved"}).status_code == 200
    received = admin_client.post(f"/purchase/receive/{pid}", json={})
    assert received.status_code == 200, received.text

    # 执行证据（bi_execution_log）：审核门禁/采购一致性/状态流转/凭证平衡四码齐全
    tenant = _tenant_of(pg, "purchases", pid)
    rows = _qa(
        pg,
        """SELECT DISTINCT "invariant_code" FROM "bi_execution_log"
            WHERE "tenant_id"=%s AND "detail" ->> 'purchaseId' = %s""",
        (tenant, pid),
    )
    executed = {r[0] for r in rows}
    assert {"WF-01", "PUR-01", "DOC-01", "FIN-01"}.issubset(executed), f"执行证据缺失：{executed}"

    v = _voucher(pg, tenant, "purchase", pid)
    assert v and v[1] == "posted"
    d, c = _voucher_totals(pg, v[0])
    assert d > 0 and abs(d - c) < 0.0001


# ---------------------------------------------------------------------------
# 9. DOC-01 非法状态流转拒绝
# ---------------------------------------------------------------------------


def test_document_invalid_transition_rejected(admin_client, pg):
    _require_env()
    # main 口径：DOC-01 状态机已在 sale 全路径实线（B-063 一期）；invoice 接线在 B-064
    product, barcode = _make_stock(admin_client, 2, cost=10)
    client = create_client(admin_client, unique("DOC客户"))
    tenant = _tenant_of(pg, "products", product["_id"])

    # 已出库的销售单不能作废（DOC-01 守卫：delivery 确认后 cancel 被拒）
    sale = _create_sale(admin_client, client["_id"], barcode, 1, 12)
    assert sale.status_code == 200, sale.text
    sale_id = sale.json()["result"]["_id"]
    delivered = admin_client.patch(f"/sale/delivery/{sale_id}", json={})
    assert delivered.status_code == 200, delivered.text
    cancel_blocked = admin_client.patch(f"/sale/cancel/{sale_id}", json={"reason": "DOC01测试作废"})
    assert cancel_blocked.status_code == 400, cancel_blocked.text
    assert "作废" in cancel_blocked.json().get("message", ""), cancel_blocked.text

    # 已作废的销售单不能再确认：状态机拒绝 + DOC-01 违规审计落库
    sale2 = _create_sale(admin_client, client["_id"], barcode, 1, 12)
    assert sale2.status_code == 200, sale2.text
    sale2_id = sale2.json()["result"]["_id"]
    cancelled = admin_client.patch(f"/sale/cancel/{sale2_id}", json={"reason": "DOC01测试作废"})
    assert cancelled.status_code == 200, cancelled.text
    req_id = f"doc01-{uuid.uuid4().hex[:12]}"
    bad = admin_client.patch(
        f"/sale/confirm/{sale2_id}",
        headers={"X-Request-Id": req_id},
        json={},
    )
    assert bad.status_code == 400, f"非法状态流转应拒绝：{bad.status_code} {bad.text}"
    assert "DOC-01" in bad.json().get("message", ""), bad.text
    assert _q1(
        pg,
        """SELECT COUNT(*) FROM "bi_audit_violations"
            WHERE "tenant_id"=%s AND "invariant_code"='DOC-01' AND "request_id" = %s""",
        (tenant, req_id),
    )[0] >= 1

    # B-064 板块二已接线：invoice DOC-01 状态机（draft→paid 合法；paid→cancelled 终态反向拒绝）
    inv = admin_client.post(
        "/invoice/create",
        json={"client": client["_id"], "items": [{"quantity": 1, "price": 10}]},
    )
    assert inv.status_code == 200, inv.text
    inv_id = inv.json()["result"]["_id"]
    inv_paid = admin_client.patch(f"/invoice/update/{inv_id}", json={"status": "paid"})
    assert inv_paid.status_code == 200, inv_paid.text
    inv_req = f"doc01-inv-{uuid.uuid4().hex[:12]}"
    bad_inv = admin_client.patch(
        f"/invoice/update/{inv_id}",
        headers={"X-Request-Id": inv_req},
        json={"status": "cancelled"},
    )
    assert bad_inv.status_code == 400, f"发票非法状态流转应拒绝：{bad_inv.status_code} {bad_inv.text}"
    assert "DOC-01" in bad_inv.json().get("message", ""), bad_inv.text
    assert _q1(
        pg,
        """SELECT COUNT(*) FROM "bi_audit_violations"
            WHERE "tenant_id"=%s AND "invariant_code"='DOC-01' AND "request_id" = %s""",
        (_tenant_of(pg, "invoices", inv_id), inv_req),
    )[0] >= 1


# ---------------------------------------------------------------------------
# 10. TEN-01 跨租户读写拒绝
# ---------------------------------------------------------------------------


def test_cross_tenant_access_denied(admin_client, pg):
    _require_env()
    product, barcode = _make_stock(admin_client, 5, cost=10)
    client = create_client(admin_client, unique("TEN默认客户"))
    sale = _create_sale(admin_client, client["_id"], barcode, 1, 12)
    assert sale.status_code == 200, sale.text
    sale_id = sale.json()["result"]["_id"]
    before_stock = _stock(pg, product["_id"])

    tenant = f"tenant-b-{uuid.uuid4().hex[:8]}"
    admin_id = f"admin-b-{uuid.uuid4().hex[:12]}"
    email = f"{admin_id}@test.local"
    cur = pg.cursor()
    cur.execute(
        """SELECT ap."password", ap."salt" FROM "adminpasswords" ap
            JOIN "admins" a ON a."_id" = ap."user"
            WHERE a."email" = %s AND ap."removed" = false
            LIMIT 1""",
        (EMAIL,),
    )
    pwd_hash, salt = cur.fetchone()
    cur.execute(
        """INSERT INTO "admins" ("_id","removed","enabled","email","name","role","tenant_id")
           VALUES (%s,false,true,%s,'租户B管理员','owner',%s)""",
        (admin_id, email, tenant),
    )
    cur.execute(
        """INSERT INTO "adminpasswords" ("_id","removed","user","password","salt")
           VALUES (%s,false,%s,%s,%s)""",
        (f"pwd-{admin_id}", admin_id, pwd_hash, salt),
    )
    cur.close()

    try:
        with httpx.Client(base_url=API, timeout=30.0) as b:
            lr = b.post("/login", json={"email": email, "password": PASSWORD, "remember": False})
            assert lr.status_code == 200, f"租户B登录失败：{lr.status_code} {lr.text}"
            token = lr.json()["result"]["token"]
            b.headers["Authorization"] = f"Bearer {token}"

            assert b.get(f"/sale/read/{sale_id}").status_code in (400, 404)
            assert b.delete(f"/sale/delete/{sale_id}").status_code in (400, 404)
            assert b.post(
                "/payment/create", json={"sale": sale_id, "client": client["_id"], "amount": 1}
            ).status_code in (400, 404)
            assert b.post(
                "/inventory/create",
                json={"product": product["_id"], "type": "out", "quantity": 1, "unitCost": 10},
            ).status_code in (400, 404, 409, 202)  # 不得成功出库，且不得影响默认租户
            # 明确校验默认租户数据未被跨租户操作改变
            assert b.get(f"/product/read/{product['_id']}").status_code in (400, 404)
            assert b.get(f"/client/read/{client['_id']}").status_code in (400, 404)

            # B-065 回归：审核/审价类写接口跨租户一律 404（不再 200+result:null），且不产生任何写入
            quote = admin_client.post(
                "/quote/create",
                json={"client": client["_id"], "items": [{"barcode": barcode, "quantity": 1, "price": 12}]},
            ).json()["result"]
            assert b.post(f"/quote/review/{quote['_id']}", json={"status": "approved"}).status_code == 404
            assert b.post(f"/product/review/{product['_id']}", json={"status": "approved"}).status_code == 404
            assert b.post(
                f"/product/submitPrice/{product['_id']}",
                json={"costPrice": 11, "retailPrice": 22},
            ).status_code == 404
            assert _q1(pg, 'SELECT "auditStatus" FROM "products" WHERE "_id" = %s', (product["_id"],))[0] != "pending", "跨租户审价不得改动原商品"
            assert _q1(pg, 'SELECT "status" FROM "quotes" WHERE "_id" = %s', (quote["_id"],))[0] != "approved", "跨租户审核不得改动原报价单"

        assert abs(_stock(pg, product["_id"]) - before_stock) < 0.0001, "跨租户请求改变了默认租户库存"
        sale_row = _q1(pg, 'SELECT "removed","status" FROM "sales" WHERE "_id" = %s', (sale_id,))
        assert sale_row and sale_row[0] is False, "跨租户请求删除了默认租户单据"
    finally:
        cur = pg.cursor()
        cur.execute('DELETE FROM "adminpasswords" WHERE "user" = %s', (admin_id,))
        cur.execute('DELETE FROM "admins" WHERE "_id" = %s', (admin_id,))
        cur.close()


# ---------------------------------------------------------------------------
# 11. 周期对账发现账实差异并留存运行记录
# ---------------------------------------------------------------------------


def test_reconciliation_detects_dirty_stock_and_saves_run(admin_client, srv_client, pg):
    _require_env()
    barcode = unique("RECON")
    product = create_product(admin_client, unique("对账脏商品"), barcode, costPrice=10)
    pid = product["_id"]
    # 直接写 stock 制造无流水差异
    cur = pg.cursor()
    cur.execute('UPDATE "products" SET "stock" = 7 WHERE "_id" = %s', (pid,))
    cur.close()
    # main 的租户是登录租户：对账目标租户从商品行反查，不再写死 'default'
    tenant = _tenant_of(pg, "products", pid)

    try:
        rec = srv_client.post("/server-admin/integrity", json={"action": "reconcile", "tenantId": tenant})
        assert rec.status_code == 200, rec.text
        result = rec.json()["result"]
        assert result["status"] == "failed"
        inv02 = [f for f in result["findings"] if f["invariantCode"] == "INV-02" and f["check"] == "stock_vs_ledger"]
        assert inv02, f"对账未发现人为脏库存：{result['findings']}"
        samples = inv02[0].get("samples") or []
        assert any(str(s.get("productId")) == pid for s in samples), f"对账样本未包含脏商品 {pid}：{samples}"

        run = _q1(
            pg,
            'SELECT "status","tenant_id","findings" FROM "bi_reconciliation_runs" WHERE "_id" = %s',
            (result["runId"],),
        )
        assert run and run[0] == "failed" and run[1] == tenant
    finally:
        cur = pg.cursor()
        cur.execute('UPDATE "products" SET "removed" = true, "stock" = 0 WHERE "_id" = %s', (pid,))
        cur.close()

# ---------------------------------------------------------------------------
# 9. L-1 商品引用锁定协议：删除侧 FOR UPDATE ↔ 引用侧 FOR SHARE 并发回归
# ---------------------------------------------------------------------------


def test_product_reference_lock_concurrent_window(admin_client, pg):
    """L-1 并发回归（两连接交叉事务）：
    1) 删除提交后，引用方 FOR SHARE 看不到商品，API 引用写入被拒（不再静默挂到已删商品）；
    2) 引用方持 FOR SHARE 未提交时，删除侧 FOR UPDATE 被互斥阻塞（lock_timeout 超时）。"""
    _require_env()
    product = create_product(admin_client, unique("锁协议商品"), unique("BC-LOCK"), costPrice=10)
    pid = product["_id"]
    tenant_id = _q1(pg, 'SELECT "tenant_id" FROM "products" WHERE "_id" = %s', (pid,))[0]

    supplier = admin_client.post("/supplier/create", json={"name": unique("锁协议供应商")})
    assert supplier.status_code == 200, supplier.text
    supplier_id = supplier.json()["result"]["_id"]

    # 1) 删除侧：FOR UPDATE + 软删 + 提交
    conn1 = psycopg2.connect(DATABASE)
    try:
        c1 = conn1.cursor()
        c1.execute(
            'SELECT "_id" FROM "products" WHERE "_id" = %s AND "tenant_id" = %s AND "removed" = false FOR UPDATE',
            (pid, tenant_id),
        )
        assert c1.fetchone(), "删除侧应能拿到商品行锁"
        c1.execute('UPDATE "products" SET "removed" = true, "updated" = now() WHERE "_id" = %s', (pid,))
        conn1.commit()

        # 引用方（删除提交后）：FOR SHARE 看不到商品
        conn2 = psycopg2.connect(DATABASE)
        try:
            c2 = conn2.cursor()
            c2.execute(
                'SELECT "_id" FROM "products" WHERE "_id" = %s AND "tenant_id" = %s AND "removed" = false FOR SHARE',
                (pid, tenant_id),
            )
            assert c2.fetchone() is None, "删除提交后引用方 FOR SHARE 必须看不到商品"
        finally:
            conn2.close()

        # API 侧：引用已删商品的采购创建被拒（400），不再静默成功
        r = admin_client.post(
            "/purchase/create",
            json={"supplier": supplier_id, "items": [{"product": pid, "quantity": 1, "costPrice": 10}]},
        )
        assert r.status_code == 400, f"引用已删商品应被拒绝：{r.status_code} {r.text}"
    finally:
        conn1.close()

    # 2) 反向互斥：引用方持 FOR SHARE 未提交，删除侧 FOR UPDATE 等待超时
    product2 = create_product(admin_client, unique("锁协议商品B"), unique("BC-LOCK2"), costPrice=10)
    pid2 = product2["_id"]
    conn3 = psycopg2.connect(DATABASE)
    try:
        c3 = conn3.cursor()
        c3.execute(
            'SELECT "_id" FROM "products" WHERE "_id" = %s AND "tenant_id" = %s AND "removed" = false FOR SHARE',
            (pid2, tenant_id),
        )
        assert c3.fetchone(), "引用侧应能拿到 FOR SHARE 锁"
        conn4 = psycopg2.connect(DATABASE)
        try:
            c4 = conn4.cursor()
            c4.execute("SET LOCAL lock_timeout = '1500ms'")
            with pytest.raises(psycopg2.errors.LockNotAvailable):
                c4.execute(
                    'SELECT "_id" FROM "products" WHERE "_id" = %s AND "tenant_id" = %s AND "removed" = false FOR UPDATE',
                    (pid2, tenant_id),
                )
                conn4.commit()
        finally:
            conn4.close()
    finally:
        conn3.rollback()
        conn3.close()

# ---------------------------------------------------------------------------
# 13. B-072 reservation 内核接线：幂等重放 / requiredIn / 跨租户 404 / INV-01 执行证据
# ---------------------------------------------------------------------------


def _create_tenant_admin(pg, label: str):
    """按既有模式造独立租户管理员（复用 pytest 账户口令哈希），返回 (tenant, admin_id, email)。"""
    tenant = f"tenant-{label}-{uuid.uuid4().hex[:8]}"
    admin_id = f"admin-{label}-{uuid.uuid4().hex[:12]}"
    email = f"{admin_id}@test.local"
    cur = pg.cursor()
    cur.execute(
        """SELECT ap."password", ap."salt" FROM "adminpasswords" ap
            JOIN "admins" a ON a."_id" = ap."user"
            WHERE a."email" = %s AND ap."removed" = false
            LIMIT 1""",
        (EMAIL,),
    )
    pwd_hash, salt = cur.fetchone()
    cur.execute(
        """INSERT INTO "admins" ("_id","removed","enabled","email","name","role","tenant_id")
           VALUES (%s,false,true,%s,%s,'owner',%s)""",
        (admin_id, email, f"{label}管理员", tenant),
    )
    cur.execute(
        """INSERT INTO "adminpasswords" ("_id","removed","user","password","salt")
           VALUES (%s,false,%s,%s,%s)""",
        (f"pwd-{admin_id}", admin_id, pwd_hash, salt),
    )
    cur.close()
    return tenant, admin_id, email


def _cleanup_tenant_admin(pg, admin_id: str):
    cur = pg.cursor()
    cur.execute('DELETE FROM "adminpasswords" WHERE "user" = %s', (admin_id,))
    cur.execute('DELETE FROM "admins" WHERE "_id" = %s', (admin_id,))
    cur.close()


def test_reservation_kernel_idempotency_and_execution(admin_client, pg):
    """B-072：预留创建接入内核事务——同键同参只执行一次、同键异参 409、INV-01 执行证据、释放幂等。"""
    _require_env()
    product, barcode = _make_stock(admin_client, 50, cost=10)
    pid = product["_id"]
    payload = {"product": pid, "quantity": 20, "type": "soft"}
    key = f"res-kernel-{uuid.uuid4().hex[:12]}"

    r1 = admin_client.post("/reservation/create", headers={"Idempotency-Key": key}, json=payload)
    assert r1.status_code == 200, r1.text
    rid = r1.json()["result"]["_id"]
    tenant = _tenant_of(pg, "reservations", rid)

    # 同键同参重放：单行、同 id、idempotent-replayed 头
    r2 = admin_client.post("/reservation/create", headers={"Idempotency-Key": key}, json=payload)
    assert r2.status_code == 200, r2.text
    assert r2.headers.get("idempotent-replayed") == "true", str(dict(r2.headers))
    assert r2.json()["result"]["_id"] == rid
    assert _q1(
        pg,
        'SELECT COUNT(*) FROM "reservations" WHERE "tenant_id"=%s AND "product"=%s AND "removed"=false',
        (tenant, pid),
    )[0] == 1, "同键重放产生了第二行预留"

    # 同键异参：409（request_hash 校验）
    r3 = admin_client.post("/reservation/create", headers={"Idempotency-Key": key}, json={**payload, "quantity": 21})
    assert r3.status_code == 409, f"同键异参应 409：{r3.status_code} {r3.text}"

    # INV-01 执行证据（entity=reservation, action=create）
    rows = _qa(
        pg,
        """SELECT DISTINCT "invariant_code" FROM "bi_execution_log"
            WHERE "tenant_id"=%s AND "entity"='reservation' AND "action"='create'""",
        (tenant,),
    )
    assert "INV-01" in {r[0] for r in rows}, f"预留创建未留 INV-01 执行证据：{rows}"

    # 释放：首次释放 200；同租户重复释放 200 幂等（不再写第二条审计）
    rel1 = admin_client.post(f"/reservation/release/{rid}", json={"reason": "测试释放"})
    assert rel1.status_code == 200, rel1.text
    audits_after_first = _q1(
        pg, 'SELECT COUNT(*) FROM "reservationaudits" WHERE "tenant_id"=%s AND "reservation"=%s', (tenant, rid)
    )[0]
    rel2 = admin_client.post(f"/reservation/release/{rid}", json={"reason": "重复释放"})
    assert rel2.status_code == 200, rel2.text
    audits_after_second = _q1(
        pg, 'SELECT COUNT(*) FROM "reservationaudits" WHERE "tenant_id"=%s AND "reservation"=%s', (tenant, rid)
    )[0]
    assert audits_after_second == audits_after_first == 1, f"释放审计重复写入：{audits_after_first}/{audits_after_second}"

    # release 的 INV-01 执行证据
    rows = _qa(
        pg,
        """SELECT COUNT(*) FROM "bi_execution_log"
            WHERE "tenant_id"=%s AND "entity"='reservation' AND "action"='release'""",
        (tenant,),
    )
    assert rows[0][0] >= 1, "预留释放未留 INV-01 执行证据"


def test_reservation_cross_tenant_release_denied(admin_client, pg):
    """B-072（EXP-CAP-014-A1 修复）：跨租户 release/cancel/convert 一律 404，不泄露他租资源存在性。"""
    _require_env()
    product, barcode = _make_stock(admin_client, 30, cost=10)
    pid = product["_id"]
    created = admin_client.post(
        "/reservation/create", json={"product": pid, "quantity": 10, "type": "hard"}
    )
    assert created.status_code == 200, created.text
    rid = created.json()["result"]["_id"]
    tenant_a = _tenant_of(pg, "reservations", rid)

    tenant, admin_id, email = _create_tenant_admin(pg, "resb")
    try:
        with httpx.Client(base_url=API, timeout=30.0) as b:
            lr = b.post("/login", json={"email": email, "password": PASSWORD, "remember": False})
            assert lr.status_code == 200, f"租户B登录失败：{lr.status_code} {lr.text}"
            b.headers["Authorization"] = f"Bearer {lr.json()['result']['token']}"

            assert b.post(f"/reservation/release/{rid}", json={"reason": "跨租户释放"}).status_code == 404, "跨租户 release 未按 404 拒绝"
            assert b.post(f"/reservation/cancel/{rid}", json={"reason": "跨租户取消"}).status_code == 404, "跨租户 cancel 未按 404 拒绝"
            assert b.post(f"/reservation/convert/{rid}", json={}).status_code == 404, "跨租户 convert 未按 404 拒绝"
            assert b.post("/reservation/release/no-such-id", json={}).status_code == 404, "未知 id 应 404"

        # 租户 A 的预留原样活跃，且未被 B 写出任何审计
        row = _q1(pg, 'SELECT "removed","tenant_id" FROM "reservations" WHERE "_id"=%s', (rid,))
        assert row and row[0] is False and row[1] == tenant_a, "跨租户释放改动了租户 A 预留"
        assert _q1(
            pg, 'SELECT COUNT(*) FROM "reservationaudits" WHERE "reservation"=%s', (rid,)
        )[0] == 0, "跨租户释放写入了审计"
    finally:
        _cleanup_tenant_admin(pg, admin_id)


def test_reservation_required_in_policy(admin_client, srv_client, pg):
    """B-072（EXP-CAP-007-A1 修复）：租户 CON-01 requiredIn=[reservation] 后，无键预留创建/释放被拒并留 CON-01 违规审计。"""
    _require_env()
    tenant, admin_id, email = _create_tenant_admin(pg, "resreq")
    try:
        policy = srv_client.post(
            "/server-admin/integrity",
            json={
                "action": "set_policy",
                "tenantId": tenant,
                "invariantCode": "CON-01",
                "enabled": True,
                "config": {"requiredIn": ["reservation"]},
            },
        )
        assert policy.status_code == 200, policy.text
        assert policy.json()["result"]["config"]["requiredIn"] == ["reservation"]

        with httpx.Client(base_url=API, timeout=30.0) as b:
            lr = b.post("/login", json={"email": email, "password": PASSWORD, "remember": False})
            assert lr.status_code == 200, f"策略租户登录失败：{lr.status_code} {lr.text}"
            b.headers["Authorization"] = f"Bearer {lr.json()['result']['token']}"

            barcode = unique("BC-RESREQ")
            seeded = b.post(
                "/inventory/bulkCreate",
                json={"type": "in", "items": [{"barcode": barcode, "name": unique("策略预留商品"), "quantity": 30, "costPrice": 10}]},
            )
            assert seeded.status_code == 200, seeded.text
            product = _q1(
                pg, 'SELECT "_id" FROM "products" WHERE "barcode"=%s AND "tenant_id"=%s AND "removed"=false', (barcode, tenant)
            )
            assert product, "批量入库未在租户作用域内创建商品"
            pid = product[0]

            payload = {"product": pid, "quantity": 5, "type": "soft"}

            # 无键创建：400 + CON-01 违规审计 + 零副作用
            missing = b.post("/reservation/create", json=payload)
            assert missing.status_code == 400, missing.text
            assert "Idempotency-Key" in missing.json().get("message", ""), missing.text
            assert _q1(
                pg, 'SELECT COUNT(*) FROM "reservations" WHERE "tenant_id"=%s AND "removed"=false', (tenant,)
            )[0] == 0, "无键预留被拒后仍写入"
            violation = _q1(
                pg,
                """SELECT COUNT(*) FROM "bi_audit_violations"
                    WHERE "tenant_id"=%s AND "invariant_code"='CON-01'
                      AND "entity"='reservation' AND "action"='create'""",
                (tenant,),
            )[0]
            assert violation >= 1, "无键预留被拒后未留 CON-01 违规审计"

            # 带键创建 + 重放
            key = f"res-policy-{uuid.uuid4().hex[:12]}"
            r1 = b.post("/reservation/create", headers={"Idempotency-Key": key}, json=payload)
            assert r1.status_code == 200, r1.text
            rid = r1.json()["result"]["_id"]
            r2 = b.post("/reservation/create", headers={"Idempotency-Key": key}, json=payload)
            assert r2.status_code == 200, r2.text
            assert r2.headers.get("idempotent-replayed") == "true"
            assert r2.json()["result"]["_id"] == rid

            # 无键释放同样被 requiredIn 拒绝
            rel_missing = b.post(f"/reservation/release/{rid}", json={"reason": "无键释放"})
            assert rel_missing.status_code == 400, f"无键 release 应被 requiredIn 拒绝：{rel_missing.status_code} {rel_missing.text}"
            # 带键释放成功
            rel_ok = b.post(
                f"/reservation/release/{rid}", headers={"Idempotency-Key": f"rel-{key}"}, json={"reason": "带键释放"}
            )
            assert rel_ok.status_code == 200, rel_ok.text
    finally:
        _cleanup_tenant_admin(pg, admin_id)
