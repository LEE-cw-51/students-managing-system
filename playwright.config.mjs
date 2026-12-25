import { defineConfig, devices } from '@playwright/test';

// The browser scenario in e2e/. It runs the production build (`npm run build` first) on its own
// database, which e2e/server.mjs makes anew on the server TEST_DATABASE_URL points at.

const PORT = 8790;

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  forbidOnly: !!process.env.CI,
  // A failure is retried once with a trace, so a CI failure can be looked at; a test that only
  // passes on the retry is reported as flaky.
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure'
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node e2e/server.mjs',
    url: `http://localhost:${PORT}/login`,
    env: { PORT: String(PORT) },
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 }
  }
});
