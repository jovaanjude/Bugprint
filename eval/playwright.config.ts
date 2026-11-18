import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts$/,
  timeout: 60_000,
  fullyParallel: true,
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:5173' },
  webServer: [
    { command: 'pnpm --filter demo-api start', url: 'http://localhost:8787/api/health', reuseExistingServer: true, timeout: 60_000 },
    { command: 'pnpm --filter demo-shop dev', url: 'http://localhost:5173', reuseExistingServer: true, timeout: 60_000 },
    { command: 'pnpm --filter console dev', url: 'http://localhost:5174', reuseExistingServer: true, timeout: 60_000 },
  ],
});
