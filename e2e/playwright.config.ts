import { defineConfig, devices } from '@playwright/test';

/**
 * ERP 端到端测试配置。
 *
 * 前置条件：
 *   1. 后端已启动：next-backend（默认 :8890）
 *   2. 前端已启动：next-frontend（默认 :3000）
 *   3. 已存在可登录账号：ERP_EMAIL / ERP_PASSWORD
 *
 * 运行：
 *   cd e2e && npm install && npx playwright install chromium
 *   ERP_EMAIL=owner@example.com ERP_PASSWORD=xxx npx playwright test
 */
export default defineConfig({
  testDir: './tests',
  // 业务流用例有先后依赖，串行执行更稳定
  fullyParallel: false,
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: process.env.ERP_WEB_URL || 'http://127.0.0.1:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});