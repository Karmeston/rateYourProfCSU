import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';

function pickFreePort(start, exclude = new Set()) {
  return new Promise((resolve, reject) => {
    let port = start;
    const tryNext = () => {
      while (exclude.has(port)) port++;
      if (port > start + 200) return reject(new Error(`No free port near ${start}`));
      const server = createServer();
      server.unref();
      server.once('error', () => {
        port++;
        tryNext();
      });
      server.once('listening', () => {
        server.close(() => resolve(port));
      });
      server.listen(port, '127.0.0.1');
    };
    tryNext();
  });
}

// Stay outside Linux (32768-60999) and Windows/macOS (49152-65535) ephemeral ranges.
const localPort = process.env.E2E_LOCAL_PORT
  ? Number(process.env.E2E_LOCAL_PORT)
  : await pickFreePort(18717);
const prodPort = process.env.E2E_PROD_PORT
  ? Number(process.env.E2E_PROD_PORT)
  : await pickFreePort(localPort + 1, new Set([localPort]));
process.env.E2E_LOCAL_PORT = String(localPort);
process.env.E2E_PROD_PORT = String(prodPort);

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const baseURL = `http://127.0.0.1:${localPort}`;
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
    env: {
      ...process.env,
      E2E_LOCAL_PORT: String(localPort),
      E2E_PROD_PORT: String(prodPort),
    },
  },
});
