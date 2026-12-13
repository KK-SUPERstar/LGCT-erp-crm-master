import { test, expect } from '@playwright/test';

const EMAIL = process.env.ERP_EMAIL || '';
const PASSWORD = process.env.ERP_PASSWORD || '';

async function login(page: import('@playwright/test').Page) {
  await page.goto('/login');
  await page.locator('#email').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/$/);
}

test.describe('库存', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!EMAIL || !PASSWORD, '需要 ERP_EMAIL / ERP_PASSWORD');
    await login(page);
  });

  test('库存页可打开并显示商品表', async ({ page }) => {
    await page.goto('/inventory');
    await expect(page.locator('main')).toBeVisible();
    await expect(page.locator('table, [role="table"], text=没有匹配').first()).toBeVisible();
  });

  test('批量导入入口存在', async ({ page }) => {
    await page.goto('/inventory');
    const importBtn = page.getByRole('button', { name: /导入|批量/ }).first();
    await expect(importBtn).toBeVisible();
  });

  test('库存数量不显示负数（UI 层兜底）', async ({ page }) => {
    await page.goto('/inventory');
    // 审计 B2：负库存是数据问题；UI 层至少不应把负数渲染成可点击的出库入口
    const negative = page.locator('text=/^-\\d/');
    await expect(negative).toHaveCount(0);
  });
});