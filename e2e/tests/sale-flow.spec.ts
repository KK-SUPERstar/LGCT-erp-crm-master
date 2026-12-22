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

test.describe('销售单', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!EMAIL || !PASSWORD, '需要 ERP_EMAIL / ERP_PASSWORD');
    await login(page);
  });

  test('销售列表可打开并渲染数据表', async ({ page }) => {
    await page.goto('/sale');
    await expect(page.locator('main')).toBeVisible();
    // 列表页至少要有表格或空态，不能是白屏
    await expect(page.locator('table, [role="table"], text=暂无数据').first()).toBeVisible();
  });

  test('新建销售单抽屉/页面可打开', async ({ page }) => {
    await page.goto('/sale');
    const createBtn = page.getByRole('button', { name: /新建|新增|开单/ }).first();
    await expect(createBtn).toBeVisible();
    await createBtn.click();

    // 表单应出现商品/客户选择或数量输入
    await expect(page.locator('input, [role="combobox"]').first()).toBeVisible();
  });

  test('无权限模块不可见（导航收敛）', async ({ page }) => {
    // 导航项应与后端返回的 modules 一致；这里只校验「设置」不出现在普通账号导航
    await page.goto('/');
    const nav = page.locator('aside, nav').first();
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('link', { name: /设置/ })).toHaveCount(0);
  });
});