import { test, expect } from '@playwright/test';

const EMAIL = process.env.ERP_EMAIL || '';
const PASSWORD = process.env.ERP_PASSWORD || '';

test.describe('登录', () => {
  test('登录页可访问且表单完整', async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator('#email')).toBeVisible();
    await expect(page.locator('#password')).toBeVisible();
    await expect(page.locator('button[type="submit"]')).toBeVisible();
  });

  test('错误凭据提示且不跳转', async ({ page }) => {
    await page.goto('/login');
    await page.locator('#email').fill('nobody@example.com');
    await page.locator('#password').fill('definitely-wrong');
    await page.locator('button[type="submit"]').click();

    // 后端统一 401 文案（防账号枚举）
    await expect(page.getByText(/账号或密码错误|登录失败/).first()).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test('正确凭据登录后进入大盘', async ({ page }) => {
    test.skip(!EMAIL || !PASSWORD, '需要 ERP_EMAIL / ERP_PASSWORD');

    await page.goto('/login');
    await page.locator('#email').fill(EMAIL);
    await page.locator('#password').fill(PASSWORD);
    await page.locator('button[type="submit"]').click();

    await expect(page).toHaveURL(/\/$/);
    // 大盘应渲染出关键区块，而不是白屏或「加载中…」卡死
    await expect(page.locator('main')).toBeVisible();
  });

  test('退出登录后回到登录页', async ({ page }) => {
    test.skip(!EMAIL || !PASSWORD, '需要 ERP_EMAIL / ERP_PASSWORD');

    await page.goto('/login');
    await page.locator('#email').fill(EMAIL);
    await page.locator('#password').fill(PASSWORD);
    await page.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(/\/$/);

    await page.goto('/logout');
    await expect(page).toHaveURL(/\/login/);
  });
});