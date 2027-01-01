import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const baseURL = 'http://127.0.0.1:41917';
export default defineConfig({
  testDir: 'tests/browser',
  outputDir: 'tmp/playwright',
  workers: 1,
  timeout: 60000,
  expect: { timeout: 10000 },
  use: {
    baseURL,
    launchOptions: existsSync(chrome) ? { executablePath: chrome } : {},
    actionTimeout: 10000,
  },
  webServer: {
    command: 'node tests/browser/server.mjs',
    url: baseURL,
    timeout: 120000,
    reuseExistingServer: false,
  },
});
