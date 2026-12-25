import { defineConfig, devices } from '@playwright/test';

const origin = 'http://127.0.0.1:4329';
const prefix = (process.env.PAGES_BASE ?? '').replace(/^\/+|\/+$/g, '');
const base = prefix ? '/' + prefix + '/' : '/';

export default defineConfig({
  testDir: './tests/browser',
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'], baseURL: origin + base, colorScheme: 'dark', reducedMotion: 'reduce',
    channel: process.env.PLAYWRIGHT_CHANNEL, trace: 'retain-on-failure',
  },
  workers: 2,
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4329 --ignore-lock',
    url: origin + base,
    reuseExistingServer: !process.env.CI,
    timeout: 25_000,
  },
});
