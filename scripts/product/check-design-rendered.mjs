#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../..', import.meta.url));
const port = Number(process.env.DESIGN_PREVIEW_PORT || 5191);
const origin = `http://127.0.0.1:${port}`;
const previewUrl = `${origin}/design-standard-preview.html`;

function browserExecutable() {
  const configured = process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE;
  if (configured) return configured;
  const candidates = [
    chromium.executablePath(),
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/usr/bin/google-chrome',
  ];
  return candidates.find((candidate) => candidate && existsSync(candidate)) || null;
}

async function servesPreview() {
  try {
    const response = await fetch(previewUrl, { signal: AbortSignal.timeout(1500) });
    return response.ok && (await response.text()).includes('/src/dev/designStandardPreview.tsx');
  } catch {
    return false;
  }
}

async function startServer() {
  if (await servesPreview()) return null;
  const child = spawn(process.execPath, [
    'node_modules/vite/bin/vite.js',
    '--host', '127.0.0.1',
    '--port', String(port),
    '--strictPort',
  ], { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' } });
  let spawnError = null;
  child.once('error', (error) => { spawnError = error; });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
    if (await servesPreview()) return child;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill('SIGTERM');
  throw new Error('Vite did not serve the design preview within 30 seconds');
}

async function checkState(page, state, width, height) {
  await page.setViewportSize({ width, height });
  await page.goto(`${previewUrl}?state=${state}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);

  const mainButtons = page.locator('button[data-tone="main"]:visible');
  const mainCount = await mainButtons.count();
  if (mainCount !== 1) throw new Error(`${state}: one-main-button found ${mainCount}, expected 1`);

  const controls = await page.locator('button, a[href]').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    const label = element.getAttribute('aria-label') || element.textContent?.trim() || element.tagName;
    return [{ label, width: rect.width, height: rect.height }];
  }));
  const tapFailures = controls.filter((control) => control.width < (width === 390 ? 44 : 0)
    || control.height < (width === 390 ? 44 : 40));
  if (tapFailures.length) {
    throw new Error(`${state}: tap-size ${tapFailures.map((control) => `${control.label} ${control.width}x${control.height}`).join(', ')}`);
  }

  const overflow = await page.evaluate(() => ({
    page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    viewport: window.innerWidth,
  }));
  if (overflow.page > overflow.viewport) {
    throw new Error(`${state}: no-sideways-scroll scrollWidth ${overflow.page} exceeds ${overflow.viewport}`);
  }

  const contrast = await page.evaluate(() => {
    const parse = (value) => {
      const numbers = value.match(/[\d.]+/g)?.map(Number) || [];
      return { r: numbers[0] || 0, g: numbers[1] || 0, b: numbers[2] || 0, a: numbers.length > 3 ? numbers[3] : 1 };
    };
    const over = (foreground, background) => ({
      r: foreground.r * foreground.a + background.r * (1 - foreground.a),
      g: foreground.g * foreground.a + background.g * (1 - foreground.a),
      b: foreground.b * foreground.a + background.b * (1 - foreground.a),
      a: 1,
    });
    const luminance = ({ r, g, b }) => {
      const channel = (value) => {
        const normalized = value / 255;
        return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const visible = (element) => {
      for (let current = element; current; current = current.parentElement) {
        const style = getComputedStyle(current);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      }
      return true;
    };
    const backgroundFor = (element) => {
      const layers = [];
      for (let current = element; current; current = current.parentElement) {
        layers.push(parse(getComputedStyle(current).backgroundColor));
      }
      let background = { r: 255, g: 255, b: 255, a: 1 };
      for (const layer of layers.reverse()) if (layer.a > 0) background = over(layer, background);
      return background;
    };
    const failures = [];
    let checked = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue?.trim();
      const element = node.parentElement;
      if (!text || !element || !visible(element)) continue;
      if (element.closest('script, style, noscript')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(element);
      let opacity = 1;
      for (let current = element; current; current = current.parentElement) opacity *= Number(getComputedStyle(current).opacity);
      const background = backgroundFor(element);
      const foregroundValue = parse(style.color);
      foregroundValue.a *= opacity;
      const foreground = over(foregroundValue, background);
      const first = luminance(foreground);
      const second = luminance(background);
      const ratio = (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
      const size = parseFloat(style.fontSize);
      const weight = Number(style.fontWeight) || 400;
      const required = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
      checked += 1;
      if (ratio + 0.001 < required) {
        failures.push({ text: text.slice(0, 60), ratio: ratio.toFixed(2), required, size, weight, color: style.color, background: getComputedStyle(element).backgroundColor });
      }
    }
    return { checked, failures };
  });
  if (contrast.failures.length) throw new Error(`${state}: contrast ${JSON.stringify(contrast.failures)}`);

  console.log(`ok ${state}: one-main-button (1), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked} text nodes)`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED design rendered checks: no installed Chromium or Edge browser found';
    if (process.env.CI) throw new Error(message);
    console.log(message);
    return;
  }
  if (!existsSync(executablePath)) throw new Error(`Browser executable does not exist: ${executablePath}`);

  let server = null;
  let browser = null;
  try {
    server = await startServer();
    browser = await chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage();
    await checkState(page, 'phone', 390, 844);
    await checkState(page, 'computer', 1366, 900);
    console.log('Design rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (server) server.kill('SIGTERM');
  }
}

main().catch((error) => {
  console.error(`FAIL design rendered checks: ${error.message}`);
  process.exitCode = 1;
});
