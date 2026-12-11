import { defineConfig, devices } from '@playwright/test';

const PORT = 8091;
// Teszt-kulcsok: csak az E2E futáshoz, minden futáskor újak.
const key = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'hu-HU',
    timezoneId: 'Europe/Budapest',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node e2e/server.mjs',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      PORT: String(PORT),
      HOST: '127.0.0.1',
      RP_ID: 'localhost',
      ORIGIN: `http://localhost:${PORT}`,
      MASTER_KEY: key(),
      SESSION_SECRET: key(),
      LOG_LEVEL: 'warn',
      STATIC_DIR: 'apps/web/dist',
      E2E: '1',
      EXTERNAL_LOOKUPS: 'false',
    },
  },
});
