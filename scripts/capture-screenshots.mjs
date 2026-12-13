#!/usr/bin/env node
/**
 * Reusable Playwright screenshot generator for OpenSerial Studio README & docs.
 *
 * Captures:
 *   1. screenshot.png             — Live Telemetry & FFT (Signal Dark theme)
 *   2. screenshot-light.png       — Live Telemetry & FFT (Signal Light theme)
 *   3. screenshot-web-flasher.png — Four-tab Web Flasher modal (MicroPython Raw REPL tab)
 *
 * Usage:
 *   node scripts/capture-screenshots.mjs
 *   node scripts/capture-screenshots.mjs --url http://127.0.0.1:5173 --ws-url ws://127.0.0.1:8765
 *   node scripts/capture-screenshots.mjs --out-dir ./docs/screenshots --width 1440 --height 900
 */

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = {
    url: '',
    wsUrl: '',
    outDir: ROOT_DIR,
    vitePort: 5178,
    wsPort: 8769,
    width: 1440,
    height: 900,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--url' && next) {
      opts.url = next.trim();
      i++;
    } else if (arg === '--ws-url' && next) {
      opts.wsUrl = next.trim();
      i++;
    } else if (arg === '--out-dir' && next) {
      opts.outDir = path.resolve(process.cwd(), next.trim());
      i++;
    } else if (arg === '--vite-port' && next) {
      opts.vitePort = parseInt(next, 10) || 5178;
      i++;
    } else if (arg === '--ws-port' && next) {
      opts.wsPort = parseInt(next, 10) || 8769;
      i++;
    } else if (arg === '--width' && next) {
      opts.width = parseInt(next, 10) || 1440;
      i++;
    } else if (arg === '--height' && next) {
      opts.height = parseInt(next, 10) || 900;
      i++;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node scripts/capture-screenshots.mjs [--url <url>] [--ws-url <ws://...>] [--out-dir <dir>] [--width 1440] [--height 900]',
      );
      process.exit(0);
    }
  }
  return opts;
}

function httpGetOk(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve((res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 500);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForUrl(url, label, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await httpGetOk(url)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${label} at ${url}`);
}

function killProcessTree(child) {
  if (!child || !child.pid) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/pid', String(child.pid), '/f', '/t'], {
        stdio: 'ignore',
      });
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    // Process already exited
  }
}

function spawnViteServer(port) {
  if (process.platform === 'win32') {
    return spawn(
      'cmd.exe',
      ['/c', 'npx', 'vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
      { cwd: ROOT_DIR, stdio: 'ignore' },
    );
  }
  return spawn(
    'npx',
    ['vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: ROOT_DIR, stdio: 'ignore' },
  );
}

function spawnBridgeSimulator(wsPort, allowedOrigin) {
  return spawn(
    process.execPath,
    [
      path.join(ROOT_DIR, 'bridge', 'cli.ts'),
      '--sim',
      'dsp_harmonics',
      '--no-mcp',
      '--ws-host',
      '127.0.0.1',
      '--ws-port',
      String(wsPort),
      '--allow-origin',
      allowedOrigin,
    ],
    { cwd: ROOT_DIR, stdio: 'ignore' },
  );
}

async function launchBrowser() {
  for (const opts of [
    { channel: 'chrome', headless: true },
    { channel: 'msedge', headless: true },
    { headless: true },
  ]) {
    try {
      return await chromium.launch(opts);
    } catch {
      // Try next available Chromium channel
    }
  }
  throw new Error('Could not launch Chrome, Edge, or Playwright Chromium');
}

async function switchTheme(page, target) {
  await page.locator('[data-testid="theme-toggle-btn"]').click();
  await page.locator(`[data-testid="theme-opt-${target}"]`).click();
  await page.waitForFunction(
    (expected) => document.documentElement.dataset.theme === expected,
    target,
    { timeout: 5000 },
  );
  // Allow CSS transitions and canvas palette redraws to settle
  await page.waitForTimeout(450);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(opts.outDir, { recursive: true });

  const appUrl = opts.url || `http://127.0.0.1:${opts.vitePort}`;
  const appOrigin = new URL(appUrl).origin;
  const wsUrl = opts.wsUrl || `ws://127.0.0.1:${opts.wsPort}`;
  const healthUrl = wsUrl.replace(/^ws:/, 'http:').replace(/^wss:/, 'https:') + '/api/health';

  let viteProc = null;
  let bridgeProc = null;
  let browser = null;

  try {
    if (!opts.url) {
      viteProc = spawnViteServer(opts.vitePort);
      await waitForUrl(appUrl, 'Vite dev server');
    }
    if (!opts.wsUrl) {
      bridgeProc = spawnBridgeSimulator(opts.wsPort, appOrigin);
      await waitForUrl(healthUrl, 'OpenSerial Bridge simulator');
    }

    browser = await launchBrowser();
    const context = await browser.newContext({
      viewport: { width: opts.width, height: opts.height },
      deviceScaleFactor: 1,
      colorScheme: 'dark',
    });

    await context.addInitScript(
      ({ targetWsUrl }) => {
        localStorage.setItem(
          'openserial_studio_bridge_v1',
          JSON.stringify({ bridgeWsUrl: targetWsUrl, bridgeToken: '' }),
        );
        localStorage.setItem(
          'openserial_studio_ui_v1',
          JSON.stringify({ uiFontScale: 'compact', themePref: 'dark' }),
        );
      },
      { targetWsUrl: wsUrl },
    );

    const page = await context.newPage();
    await page.goto(appUrl, { waitUntil: 'networkidle' });

    // Collapse the Inspector so Telemetry charts span the full canvas cleanly
    const closeInspectorBtn = page.locator('button[aria-label="Close Inspector"], button[title*="Inspector"]').first();
    if (await closeInspectorBtn.isVisible().catch(() => false)) {
      await page.keyboard.press(']');
      await page.waitForTimeout(200);
    }

    // Switch transport to Bridge and connect to dsp_harmonics virtual MCU
    const bridgeBtn = page.locator('header').getByRole('button', { name: 'Bridge', exact: true });
    if (await bridgeBtn.isVisible()) {
      await bridgeBtn.click();
    } else {
      await page.locator('header').getByText('Bridge', { exact: true }).click();
    }

    const connectBtn = page.locator('[data-testid="connection-capsule"] button').first();
    await connectBtn.click();

    // Wait for live telemetry charts to populate and accumulate FFT samples
    const fftButtons = page.locator('button[title="Switch to Frequency Domain (FFT Spectrum)"]');
    await fftButtons.nth(1).waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(3800);

    // Toggle the second channel into FFT Spectrum + IEEE-1241 Metrology view
    await fftButtons.nth(1).click();
    // Wait for FFT bars + IEEE-1241 metrics to render and connection toast to auto-dismiss
    await page.waitForTimeout(1800);

    // Dismiss any lingering toast so charts remain unobstructed
    const dismissButtons = page.locator('[data-testid="toaster"] button');
    const toastCount = await dismissButtons.count();
    for (let i = 0; i < toastCount; i++) {
      await dismissButtons.nth(i).click().catch(() => {});
    }
    await page.waitForTimeout(250);

    // 1. Capture Dark Telemetry & FFT screenshot
    const darkPath = path.join(opts.outDir, 'screenshot.png');
    await page.screenshot({ path: darkPath });
    console.log(`Saved ${darkPath}`);

    // 2. Switch to Light theme and capture Light Telemetry & FFT screenshot
    await switchTheme(page, 'light');
    const lightPath = path.join(opts.outDir, 'screenshot-light.png');
    await page.screenshot({ path: lightPath });
    console.log(`Saved ${lightPath}`);

    // 3. Capture refreshed 4-tab Web Flasher modal (MicroPython tab, Dark theme)
    await switchTheme(page, 'dark');
    await page.locator('button[aria-label="Open Web Flasher"]').click();
    const microPythonTab = page.locator('[data-testid="flash-tab-micropython"]');
    await microPythonTab.waitFor({ state: 'visible', timeout: 8000 });
    await microPythonTab.click();
    await page.waitForTimeout(450);

    const flasherPath = path.join(opts.outDir, 'screenshot-web-flasher.png');
    await page.screenshot({ path: flasherPath });
    console.log(`Saved ${flasherPath}`);
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    killProcessTree(bridgeProc);
    killProcessTree(viteProc);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
