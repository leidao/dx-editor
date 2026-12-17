import { defineConfig } from '@playwright/test'

const baseURL = process.env.DX_BASE_URL || 'http://127.0.0.1:8017/dx-editor/'

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 6000 },
  workers: 2,
  use: {
    baseURL, viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    locale: 'zh-CN'
  },
  webServer: process.env.DX_BASE_URL ? undefined : {
    command: 'pnpm exec vite --host 127.0.0.1 --port 8017 --strictPort',
    env: { DX_HEADLESS: '1' }, url: baseURL,
    timeout: 30_000, reuseExistingServer: false,
    stdout: 'ignore', stderr: 'ignore'
  }
})
