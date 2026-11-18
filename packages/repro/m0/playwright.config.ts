import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.BASE_URL ?? 'http://localhost:5173';

export default defineConfig({
  testDir: '.',
  timeout: 30_000,
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], baseURL },
  // Every /api call is fulfilled from the recording, so only the shop itself needs to run.
  webServer: process.env.BASE_URL
    ? undefined
    : { command: 'pnpm --filter demo-shop dev', url: baseURL, reuseExistingServer: true, timeout: 60_000 },
});
