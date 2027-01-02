# -*- coding: utf-8 -*-
"""控制平面 runtime bundle -> 真实 ERP/前端运行时门禁测试（纯静态，无需数据库/服务）。

通过 Node 直接加载 TypeScript 源文件（Node 22 --experimental-strip-types），
验证：实体门禁、账号权限模块交集、隐藏路由、后台任务过滤、未命中租户的兼容回退。
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[1]
BACKEND_RUNTIME = REPO / "next-backend" / "src" / "lib" / "tenant-runtime.ts"
FRONTEND_NAV = REPO / "next-frontend" / "src" / "lib" / "navigation.ts"

NODE_SCRIPT = r"""
const rt = await import(process.env.RT_FILE);
const out = {
  retailPurchase: rt.isEntityEnabledForTenant('tenant-retail-001', 'purchase'),
  retailSale: rt.isEntityEnabledForTenant('tenant-retail-001', 'sale'),
  retailModules: rt.effectiveModulesForTenant('tenant-retail-001', [
    'dashboard','customer','invoice','sale','finance','product','inventory','purchase','settings','staff'
  ]),
  retailSummary: rt.getTenantRuntimeSummary('tenant-retail-001'),
  retailJob: rt.isJobEnabledForTenant('tenant-retail-001', 'backup.scheduler'),
  servicesProduct: rt.isEntityEnabledForTenant('tenant-services-001', 'product'),
  servicesPurchase: rt.isEntityEnabledForTenant('tenant-services-001', 'purchase'),
  servicesModules: rt.effectiveModulesForTenant('tenant-services-001', [
    'dashboard','customer','invoice','sale','finance','product','inventory','purchase','settings','staff'
  ]),
  servicesSummary: rt.getTenantRuntimeSummary('tenant-services-001'),
  servicesJob: rt.isJobEnabledForTenant('tenant-services-001', 'backup.scheduler'),
  platformOffProduct: rt.isEntityEnabledForTenant('tenant-platform-off-001', 'product'),
  platformOffJob: rt.isJobEnabledForTenant('tenant-platform-off-001', 'backup.scheduler'),
  tenantsWithBackupJob: rt.tenantsWithJob('backup.scheduler'),
  legacyPurchase: rt.isEntityEnabledForTenant('default', 'purchase'),
  legacyModules: rt.effectiveModulesForTenant('default', ['sale', 'purchase', 'staff']),
  legacyJob: rt.isJobEnabledForTenant('default', 'backup.scheduler'),
  legacySummary: rt.getTenantRuntimeSummary('default'),
};
console.log(JSON.stringify(out));
"""


def _node_available() -> bool:
    node = shutil.which("node")
    if not node:
        return False
    try:
        version = subprocess.run([node, "-v"], capture_output=True, text=True, timeout=10).stdout.strip()
    except Exception:
        return False
    return version.startswith("v22.") or version.startswith("v23.") or version.startswith("v24.")


pytestmark = pytest.mark.skipif(not _node_available(), reason="需要 Node 22+ 运行 TypeScript 静态运行时测试")


def _write_bundle(tmp_path: Path) -> Path:
    doc = {
        "schema": "lgct.runtime-bundles/v1",
        "source": "test",
        "tenant_count": 4,
        "bundles": {
            "tenant-retail-001": {
                "tenant": {"tenant_id": "tenant-retail-001", "status": "draft"},
                "enabled_modules": ["finance", "inventory", "master_data", "platform", "sales"],
                "hidden_routes": ["opportunities"],
                "frontend_routes": ["finance", "inventory", "product", "customer", "sale", "pos"],
                "jobs": ["backup.scheduler"],
            },
            "tenant-services-001": {
                "tenant": {"tenant_id": "tenant-services-001", "status": "draft"},
                "enabled_modules": ["finance", "master_data", "platform", "sales"],
                "hidden_routes": ["pos"],
                "frontend_routes": ["finance", "customer", "sale", "opportunities"],
                "jobs": [],
            },
            "tenant-platform-off-001": {
                "tenant": {"tenant_id": "tenant-platform-off-001", "status": "draft"},
                "enabled_modules": ["master_data", "sales", "finance"],
                "hidden_routes": [],
                "frontend_routes": ["customer", "sale"],
                "jobs": ["backup.scheduler"],
            },
            "tenant-disabled-001": {
                "tenant": {"tenant_id": "tenant-disabled-001", "status": "disabled"},
                "enabled_modules": ["platform", "sales", "finance"],
                "hidden_routes": [],
                "frontend_routes": ["sale"],
                "jobs": ["backup.scheduler"],
            },
        },
    }
    path = tmp_path / "runtime-bundles.json"
    path.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
    return path


def test_real_erp_consumes_tenant_runtime_bundle(tmp_path):
    bundle = _write_bundle(tmp_path)
    env = {
        "RT_FILE": BACKEND_RUNTIME.as_uri(),
        "LGCT_RUNTIME_BUNDLE_FILE": str(bundle),
    }
    proc = subprocess.run(
        ["node", "--experimental-strip-types", "--input-type=module", "-e", NODE_SCRIPT],
        capture_output=True,
        text=True,
        timeout=30,
        cwd=str(REPO / "next-backend"),
        env={**__import__("os").environ, **env},
    )
    assert proc.returncode == 0, proc.stderr
    out = json.loads(proc.stdout.strip().splitlines()[-1])

    # 零售租户：有销售/库存，无采购；隐藏商机看板；平台任务启用
    assert out["retailPurchase"] is False
    assert out["retailSale"] is True
    assert "purchase" not in out["retailModules"]
    assert "product" in out["retailModules"]
    assert out["retailSummary"]["enforced"] is True
    assert out["retailSummary"]["hiddenRoutes"] == ["opportunities"]
    assert out["retailJob"] is True

    # 服务业租户：无库存/商品/采购，前端隐藏 pos
    assert out["servicesProduct"] is False
    assert out["servicesPurchase"] is False
    assert "product" not in out["servicesModules"]
    assert "inventory" not in out["servicesModules"]
    assert "purchase" not in out["servicesModules"]
    assert "finance" in out["servicesModules"]
    assert out["servicesSummary"]["hiddenRoutes"] == ["pos"]
    assert out["servicesJob"] is False

    # 未包含 platform 的租户：业务模块被裁剪，任务不调度
    assert out["platformOffProduct"] is False
    assert out["platformOffJob"] is False

    # 已禁用租户不进入任务租户列表
    assert "tenant-retail-001" in out["tenantsWithBackupJob"]
    assert "tenant-disabled-001" not in out["tenantsWithBackupJob"]

    # 快照里不存在的存量 default 租户：保持原有行为（不裁剪）
    assert out["legacyPurchase"] is True
    assert out["legacyModules"] == ["sale", "purchase", "staff"]
    assert out["legacyJob"] is True
    assert out["legacySummary"]["enforced"] is False


def test_frontend_hidden_route_matching():
    script = (
        "const nav = await import(process.env.NAV_FILE);"
        "console.log(JSON.stringify({"
        "retail: nav.isHiddenRoute('/opportunities', ['opportunities']),"
        "servicesPos: nav.isHiddenRoute('/pos/transactions', ['pos']),"
        "sale: nav.isHiddenRoute('/sale', ['pos']),"
        "root: nav.isHiddenRoute('/opportunities/123', ['opportunities'])"
        "}));"
    )
    env = {**__import__("os").environ, "NAV_FILE": FRONTEND_NAV.as_uri()}
    proc = subprocess.run(
        ["node", "--experimental-strip-types", "--input-type=module", "-e", script],
        capture_output=True,
        text=True,
        timeout=30,
        cwd=str(REPO / "next-frontend"),
        env=env,
    )
    assert proc.returncode == 0, proc.stderr
    out = json.loads(proc.stdout.strip().splitlines()[-1])
    assert out == {"retail": True, "servicesPos": True, "sale": False, "root": True}


# ---- B-018：接口模式（控制平面实时拉取 + ETag/TTL + 降级 + disabled 门禁） ----

_INTERFACE_SCRIPT = r"""
const http = await import('node:http');
const fs = await import('node:fs');
const doc = JSON.parse(fs.readFileSync(process.env.BUNDLE_FILE, 'utf8'));
const ACTIVE_ONLY = { ...doc, bundles: Object.fromEntries(
  Object.entries(doc.bundles).filter(([, b]) => b.tenant?.status !== 'disabled')) };
let hits = 0;
const server = http.createServer((req, res) => {
  hits++;
  const etag = '"b018-test-etag"';
  if (req.headers['if-none-match'] === etag) { res.writeHead(304); res.end(); return; }
  res.setHeader('etag', etag);
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(ACTIVE_ONLY));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
process.env.LGCT_CONTROL_PLANE_URL = `http://127.0.0.1:${port}`;
process.env.LGCT_RUNTIME_TTL_MS = '1000';
// RT_FILE 已是 file:/// URI（与 NAV_FILE 同约定），直接导入；二次 pathToFileURL 会 ERR_MODULE_NOT_FOUND
const rt = await import(process.env.RT_FILE);
const out = {};
const first = await rt.loadRuntimeBundles();
out.firstSource = rt.getRuntimeSource();
out.retail = Boolean(first?.bundles?.['tenant-retail-001']);
out.disabledAbsent = !first?.bundles?.['tenant-disabled-001'];
const second = await rt.loadRuntimeBundles();
out.ttlThrottled = hits === 1 && JSON.stringify(second) === JSON.stringify(first);
const directEtag = await fetch(`http://127.0.0.1:${port}/api/v1/runtime-bundles`);
const directAgain = await fetch(`http://127.0.0.1:${port}/api/v1/runtime-bundles`, {
  headers: { 'if-none-match': directEtag.headers.get('etag') },
});
out.etag304 = directEtag.status === 200 && directAgain.status === 304;
server.close();
// 越过 TTL（1000ms）再触发第三次加载，才能走到「控制平面不可用 → 降级文件源」分支
await new Promise((r) => setTimeout(r, 1100));
const third = await rt.loadRuntimeBundles();
out.fallbackAfterDown = Boolean(rt.getRuntimeSource() === 'file' && third?.bundles?.['tenant-retail-001']);
out.disabledRejected = rt.isTenantUsable('tenant-disabled-001') === false;
out.defaultUsable = rt.isTenantUsable('default');
console.log(JSON.stringify(out));
"""


def test_runtime_interface_mode(tmp_path):
    bundle = {
        "schema": "lgct.runtime-bundles/v1",
        "tenant_count": 3,
        "bundles": {
            "tenant-retail-001": {
                "tenant": {"tenant_id": "tenant-retail-001", "status": "draft"},
                "enabled_modules": ["finance", "inventory", "master_data", "platform", "sales"],
                "hidden_routes": ["opportunities"],
                "frontend_routes": ["finance", "product", "sale"],
                "jobs": ["backup.scheduler"],
            },
            "tenant-services-001": {
                "tenant": {"tenant_id": "tenant-services-001", "status": "draft"},
                "enabled_modules": ["finance", "master_data", "platform", "sales"],
                "hidden_routes": ["pos"],
                "frontend_routes": ["finance", "customer", "sale"],
                "jobs": [],
            },
            "tenant-disabled-001": {
                "tenant": {"tenant_id": "tenant-disabled-001", "status": "disabled"},
                "enabled_modules": ["finance", "master_data", "platform", "sales"],
                "hidden_routes": [],
                "frontend_routes": ["sale"],
                "jobs": ["backup.scheduler"],
            },
        },
    }
    bundle_file = tmp_path / "bundles.json"
    bundle_file.write_text(json.dumps(bundle, ensure_ascii=False), encoding="utf-8")
    env = {
        **__import__("os").environ,
        "RT_FILE": BACKEND_RUNTIME.as_uri(),
        "BUNDLE_FILE": str(bundle_file),
        # 降级断言依赖文件源存在：LGCT_RUNTIME_BUNDLE_FILE 指向同一份 bundle（移植时丢失）
        "LGCT_RUNTIME_BUNDLE_FILE": str(bundle_file),
    }
    proc = subprocess.run(
        ["node", "--experimental-strip-types", "--input-type=module", "-e", _INTERFACE_SCRIPT],
        capture_output=True,
        text=True,
        timeout=60,
        cwd=str(REPO / "next-backend"),
        env=env,
    )
    assert proc.returncode == 0, proc.stderr
    out = json.loads(proc.stdout.strip().splitlines()[-1])
    assert out["firstSource"] == "control-plane"
    assert out["retail"] is True
    assert out["disabledAbsent"] is True  # 控制平面聚合快照不下发 disabled 租户
    assert out["ttlThrottled"] is True
    assert out["etag304"] is True
    assert out["fallbackAfterDown"] is True  # 控制平面不可用 → 降级本地缓存
    assert out["disabledRejected"] is False  # 文件缓存中的 disabled 租户被门禁拒绝
    assert out["defaultUsable"] is True  # default 存量租户保持兼容
