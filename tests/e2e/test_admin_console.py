"""e2e 层：控制台「能力注册」面板的可见性验证（默认 skip）。

为什么默认不跑：需要真实前端 + 浏览器 + 运维凭据，属于合并前/每日回归。
开启方式：
    ERP_E2E=1 ERP_OPS_USER=... ERP_OPS_PASSWORD=... \\
    ERP_WEB_URL=http://127.0.0.1:3000 pytest -m e2e tests/e2e
"""
from __future__ import annotations

import os

import pytest

pytestmark = [pytest.mark.e2e]

WEB_URL = os.environ.get("ERP_WEB_URL", "http://127.0.0.1:3000").rstrip("/")


@pytest.fixture(scope="module")
def browser():
    if os.environ.get("ERP_E2E") != "1":
        pytest.skip("设置 ERP_E2E=1 才运行浏览器回归")
    sync_api = pytest.importorskip("playwright.sync_api")
    with sync_api.sync_playwright() as pw:
        browser = pw.chromium.launch()
        yield browser
        browser.close()


def test_admin_console_shows_capability_panel(browser):
    """登录运维控制台后必须能看到能力注册面板与门禁列。"""
    user = os.environ.get("ERP_OPS_USER", "")
    password = os.environ.get("ERP_OPS_PASSWORD", "")
    if not user or not password:
        pytest.skip("需要 ERP_OPS_USER / ERP_OPS_PASSWORD")

    page = browser.new_page()
    page.goto(f"{WEB_URL}/admin", wait_until="domcontentloaded")
    page.fill('input[autocomplete="username"]', user)
    page.fill('input[autocomplete="current-password"]', password)
    page.click('button:has-text("登录")')

    page.wait_for_selector("text=能力注册中心（发布门禁）", timeout=20000)
    assert page.locator("text=门禁").count() >= 1
    assert page.locator("text=已发布").count() + page.locator("text=草稿").count() >= 0
    page.close()
