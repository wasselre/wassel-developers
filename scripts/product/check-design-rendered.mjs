#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { runInNewContext } from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../..', import.meta.url));
const previewPath = '/design-standard-preview.html';
const previewSourcePath = '/src/dev/designStandardPreview.tsx';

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

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Could not allocate a design preview port'));
        return;
      }
      const { port } = address;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

export function decodeRawModule(text) {
  const match = /^\s*export\s+default\s+([\s\S]*?);?\s*$/.exec(text);
  if (!match) throw new Error('Vite did not return a raw source module');
  const value = runInNewContext(match[1], Object.create(null), { timeout: 1000 });
  if (typeof value !== 'string') throw new Error('Vite raw source export was not a string');
  return value;
}

export async function assertPreviewSource(origin, expected = readFileSync(`${root}${previewSourcePath}`, 'utf8')) {
  let response;
  try {
    response = await fetch(`${origin}${previewSourcePath}?raw`, { signal: AbortSignal.timeout(5000) });
  } catch (error) {
    throw new Error(`DESIGN_PREVIEW_URL cannot serve this worktree: ${error.message}`);
  }
  if (!response.ok) throw new Error(`DESIGN_PREVIEW_URL source check returned ${response.status}`);
  const served = decodeRawModule(await response.text());
  if (served !== expected) throw new Error('DESIGN_PREVIEW_URL belongs to another worktree or has different preview source');
}

function previewUrl(origin) {
  return `${origin}${previewPath}`;
}

async function servesPreview(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return response.ok && (await response.text()).includes(previewSourcePath);
  } catch {
    return false;
  }
}

async function startServer() {
  const configured = process.env.DESIGN_PREVIEW_URL?.trim();
  if (configured) {
    const url = new URL(configured);
    const origin = url.origin;
    await assertPreviewSource(origin);
    const urlForPreview = url.pathname.endsWith('.html') ? url.href : previewUrl(origin);
    if (!await servesPreview(urlForPreview)) throw new Error('DESIGN_PREVIEW_URL does not serve the design preview');
    return { child: null, url: urlForPreview };
  }

  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const url = previewUrl(origin);
  const child = spawn(process.execPath, [
    'node_modules/vite/bin/vite.js',
    '--host', '127.0.0.1',
    '--port', String(port),
    '--strictPort',
  ], { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' } });
  let spawnError = null;
  child.once('error', (error) => { spawnError = error; });
  try {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
      if (await servesPreview(url)) {
        await assertPreviewSource(origin);
        return { child, url };
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('Vite did not serve the design preview within 30 seconds');
  } catch (error) {
    child.kill('SIGTERM');
    throw error;
  }
}

async function checkButtonStates(page, state) {
  const busy = page.locator('.standard-button--busy').first();
  const busySnapshot = await busy.ariaSnapshot();
  if (!busySnapshot.includes('جارٍ إرسال الوحدتين') || await busy.getAttribute('aria-busy') !== 'true') {
    throw new Error(`${state}: busy button lost its accessible name or busy state: ${busySnapshot}`);
  }
  if (await busy.getAttribute('aria-live') !== null) throw new Error(`${state}: Button must not be its own live region`);

  const disabled = page.getByRole('button', { name: 'إرسال الوحدات', exact: true });
  const disabledStyle = await disabled.evaluate((element) => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, border: style.borderTopColor, color: style.color };
  });
  if (disabledStyle.background !== 'rgb(248, 245, 233)'
    || disabledStyle.border !== 'rgba(107, 66, 38, 0.2)'
    || disabledStyle.color !== 'rgb(107, 66, 38)') {
    throw new Error(`${state}: disabled style ${JSON.stringify(disabledStyle)}`);
  }
}

async function checkAutomaticSave(page) {
  const button = page.locator('button[data-save-count]');
  const before = await button.boundingBox();
  await button.click();
  await page.waitForSelector('button[data-save-count][aria-busy="true"]');
  const busySnapshot = await button.ariaSnapshot();
  if (!busySnapshot.includes('حفظ بيانات سارة') || await button.getAttribute('aria-busy') !== 'true') {
    throw new Error(`automatic save: busy accessible state ${busySnapshot}`);
  }
  await button.evaluate((element) => element.click());
  await page.waitForSelector('button[data-save-count][data-result="saved"]');
  if (await button.getAttribute('data-save-count') !== '1') throw new Error('automatic save: busy click fired twice');
  const saved = await button.boundingBox();
  if (!before || !saved || before.width !== saved.width || before.height !== saved.height) {
    throw new Error('automatic save: button size changed');
  }
  await button.evaluate((element) => element.click());
  if (await button.getAttribute('data-save-count') !== '1') throw new Error('automatic save: result click fired twice');
  await page.waitForSelector('button[data-save-count]:not([data-result])', { timeout: 3000 });
}

async function checkFailureAndFocus(page) {
  const retry = page.getByRole('button', { name: 'إعادة المحاولة', exact: true });
  await retry.click();
  await page.waitForSelector('.standard-failure-banner__retry-failure');
  if (!await retry.evaluate((element) => document.activeElement === element)) {
    throw new Error('failure retry: focus did not return to retry after failure');
  }
  await retry.click();
  await page.waitForSelector('.standard-failure-banner', { state: 'detached' });
  await page.waitForFunction(() => document.activeElement?.id === 'preview-name');

  const show = page.getByRole('button', { name: 'إظهار رسالة الفشل', exact: true });
  await show.click();
  await page.waitForSelector('.standard-failure-banner');
  await page.getByRole('button', { name: 'إغلاق', exact: true }).click();
  await page.waitForSelector('.standard-failure-banner', { state: 'detached' });
  await page.waitForFunction(() => document.activeElement?.id === 'preview-name');
  await show.click();
  await page.waitForSelector('.standard-failure-banner');
}

async function checkUndo(page) {
  const bar = page.locator('.standard-undo-bar');
  if (!await bar.isVisible()) throw new Error('undo: directly loaded state did not show the bar');
  if (await bar.getAttribute('role') !== null) throw new Error('undo: bar must use the shared live region');
  const undo = bar.getByRole('button', { name: 'تراجع', exact: true });
  const box = await undo.boundingBox();
  if (!box || box.width >= 100) throw new Error(`undo: ordinary button reserved save-result width (${box?.width})`);
  await undo.click();
  await bar.waitFor({ state: 'detached' });
  if (await page.locator('.standard-live-region').textContent() !== 'نقلنا سارة إلى: موعد') {
    throw new Error('undo: shared live-region announcement missing');
  }
}

async function checkState(page, state, width, height, url) {
  await page.setViewportSize({ width, height });
  await page.goto(`${url}?state=${state}`, { waitUntil: 'networkidle' });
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

  await checkButtonStates(page, state);
  if (state === 'computer') {
    await checkAutomaticSave(page);
    await checkFailureAndFocus(page);
  }
  if (state === 'undo') await checkUndo(page);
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

  let child = null;
  let browser = null;
  try {
    const server = await startServer();
    child = server.child;
    browser = await chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage();
    await checkState(page, 'phone', 390, 844, server.url);
    await checkState(page, 'computer', 1366, 900, server.url);
    await checkState(page, 'undo', 390, 844, server.url);
    console.log('Design rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL design rendered checks: ${error.message}`);
    process.exitCode = 1;
  });
}
