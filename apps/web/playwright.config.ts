import { mkdirSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';
import { CODE_SINK_DIR } from './e2e/paths';

/**
 * Browser journeys for the web sign-in screens (docs/decisions/0004). Runs the built static
 * export and the built API against the local test database with the local fake providers.
 * Prerequisites: `pnpm build:server`, the web export built with
 * NEXT_PUBLIC_API_BASE_URL=http://localhost:4100, and TEST_DATABASE_URL.
 */
const WEB_PORT = 4173;
const API_PORT = 4100;
mkdirSync(CODE_SINK_DIR, { recursive: true });

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL is not set; see docs/operations/local-development.md');

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'narrow-mobile-chromium', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: `node ../../scripts/e2e/serve-static.mjs out ${WEB_PORT}`,
      url: `http://localhost:${WEB_PORT}/en/sign-in/`,
      reuseExistingServer: false,
    },
    {
      command: 'node ../api/dist/main.js',
      url: `http://localhost:${API_PORT}/v1/health/ready`,
      reuseExistingServer: false,
      env: {
        APP_ENV: 'test',
        PORT: String(API_PORT),
        DATABASE_URL: databaseUrl,
        AUTH_MODE: 'fake',
        WHATSAPP_MODE: 'fake',
        MFA_MODE: 'fake',
        LOCAL_CODE_SINK_DIR: CODE_SINK_DIR,
        VERIFICATION_CODE_KEYS: 'test-1:synthetic-test-only-verification-code-key-1',
        CORS_ORIGINS: `http://localhost:${WEB_PORT}`,
      },
    },
  ],
});
