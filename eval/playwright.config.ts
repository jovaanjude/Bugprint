import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts$/,
  timeout: 60_000,
  fullyParallel: true,
  workers: 3, // one dev server per app: more parallel browsers starve it and cause timeouts
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:5173' },
  webServer: [
    { command: 'pnpm --filter demo-api start', url: 'http://localhost:8787/api/health', reuseExistingServer: true, timeout: 60_000 },
    { command: 'pnpm --filter demo-shop dev', url: 'http://localhost:5173', reuseExistingServer: true, timeout: 60_000 },
    { command: 'pnpm --filter console dev', url: 'http://localhost:5174', reuseExistingServer: true, timeout: 60_000 },
    // A second shop instance with reporter uploads configured (to a fake workspace; every Google API
    // request is intercepted by the tests, so nothing reaches a real Firebase project).
    {
      command: 'pnpm --filter demo-shop exec vite --port 5175 --strictPort',
      url: 'http://localhost:5175',
      reuseExistingServer: true,
      timeout: 60_000,
      env: { VITE_BUGPRINT_WORKSPACE_ID: 'eval-workspace', VITE_BUGPRINT_INGEST_KEY: 'ik_eval_not_real', VITE_CONSOLE_URL: 'http://localhost:5174' },
    },
  ],
});
