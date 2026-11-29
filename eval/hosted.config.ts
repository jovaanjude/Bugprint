import { defineConfig, devices } from '@playwright/test';

// Checks the production build (pnpm build:hosting) served by the Firebase Hosting emulator,
// or the live site: HOSTED_URL=https://<project>.web.app npx playwright test -c hosted.config.ts
const live = process.env.HOSTED_URL;
export default defineConfig({
  testDir: '.',
  testMatch: /hosted\.spec\.ts$/,
  timeout: 60_000,
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], baseURL: live ?? 'http://localhost:5000' },
  webServer: live ? undefined : {
    command: 'npx firebase emulators:start --only hosting --project demo-bugprint',
    cwd: '..',
    url: 'http://localhost:5000',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
