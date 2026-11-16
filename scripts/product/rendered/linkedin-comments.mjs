#!/usr/bin/env node
/** Rendered check of LinkedIn comments in the real Social Results table, at 390px in Arabic and English. */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const preview = '/linkedin-comments-preview.html';
const source = '/src/dev/linkedinCommentsPreview.tsx';
const states = ['loading', 'empty', 'error', 'reconnect', 'list'];

function browserExecutable() {
  const configured = process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE;
  if (configured) return configured;
  return [
    chromium.executablePath(),
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/usr/bin/google-chrome',
  ].find(candidate => candidate && existsSync(candidate)) || null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') { server.close(); reject(new Error('Could not allocate a port')); return; }
      server.close(error => error ? reject(error) : resolve(address.port));
    });
  });
}

async function servesPreview(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return response.ok && (await response.text()).includes(source);
  } catch {
    return false;
  }
}

async function startServer() {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const ref = 'fakeabcdefghijklmno1';
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root,
    stdio: 'ignore',
    env: {
      ...process.env,
      APP_PROJECT_REF: ref,
      VITE_APP_PROJECT_REF: ref,
      SUPABASE_URL: `https://${ref}.supabase.co`,
      VITE_SUPABASE_URL: `https://${ref}.supabase.co`,
      VITE_SUPABASE_ANON_KEY: 'synthetic-rendered-key',
      APP_ORIGIN: 'http://localhost:5173',
      APP_ENVIRONMENT: 'development',
      FORCE_COLOR: '0',
    },
  });
  let spawnError = null;
  child.once('error', error => { spawnError = error; });
  try {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
      if (await servesPreview(`${origin}${preview}`)) return { child, origin };
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error('Vite did not serve the LinkedIn comments preview within 30 seconds');
  } catch (error) {
    child.kill('SIGTERM');
    throw error;
  }
}

async function measure(page, lang, state) {
  const label = `linkedin-comments-390-${lang}-${state}`;
  await page.goto(`${page.serverOrigin}${preview}?lang=${lang}&state=${state}`, { waitUntil: 'domcontentloaded' });
  const button = page.getByRole('button', { name: lang === 'ar' ? 'عرض التعليقات' : 'Show comments', exact: true });
  await button.waitFor({ state: 'visible' });
  await button.click();
  const panel = page.locator('.linkedin-comments');
  await panel.waitFor({ state: 'visible' });
  if (state === 'loading') await panel.locator('.app-loading').waitFor({ state: 'visible' });
  if (state === 'empty') await panel.locator('.app-notice:not(.danger)').waitFor({ state: 'visible' });
  if (state === 'error' || state === 'reconnect') await panel.locator('.app-notice.danger').waitFor({ state: 'visible' });
  if (state === 'list') await panel.locator('.linkedin-comments__text').first().waitFor({ state: 'visible' });
  await page.evaluate(() => document.fonts.ready);
  await settle(page, label);
  const metrics = await page.evaluate(() => {
    const panel = document.querySelector('.linkedin-comments');
    const style = selector => getComputedStyle(document.querySelector(selector));
    const bounds = [...document.querySelectorAll('.linkedin-comments-row, .linkedin-comments-cell, .linkedin-comments, .linkedin-comments *')].flatMap(element => {
      const box = element.getBoundingClientRect();
      return box.width && box.height && (box.left < -1 || box.right > window.innerWidth + 1)
        ? [`${element.tagName.toLowerCase()}.${element.className} ${Math.round(box.left)}..${Math.round(box.right)}`] : [];
    });
    const heading = document.querySelector('.linkedin-comments__title').getBoundingClientRect();
    const privacy = document.querySelector('.linkedin-comments__privacy').getBoundingClientRect();
    const button = document.querySelector('.linkedin-comments-button');
    const buttonStyle = getComputedStyle(button);
    return {
      viewport: window.innerWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
      bounds,
      sectionFont: style('.linkedin-comments').fontSize,
      sectionSpace: style('.linkedin-comments').whiteSpace,
      sectionWrap: style('.linkedin-comments').overflowWrap,
      titleFont: style('.linkedin-comments__title').fontSize,
      titleWeight: style('.linkedin-comments__title').fontWeight,
      privacyVisible: privacy.height > 0 && privacy.top >= heading.bottom - 1,
      buttonHeight: button.getBoundingClientRect().height,
      buttonBorder: parseFloat(buttonStyle.borderTopWidth),
      iconHidden: button.querySelector('svg')?.getAttribute('aria-hidden'),
      cellDisplay: style('.linkedin-comments-cell').display,
      cellWidth: document.querySelector('.linkedin-comments-cell').getBoundingClientRect().width,
      rowWidth: document.querySelector('.linkedin-comments-row').clientWidth,
      text: panel.textContent,
      textFont: document.querySelector('.linkedin-comments__text') ? style('.linkedin-comments__text').fontSize : null,
      textWrap: document.querySelector('.linkedin-comments__text') ? style('.linkedin-comments__text').overflowWrap : null,
      metaWrap: document.querySelector('.linkedin-comments__meta') ? style('.linkedin-comments__meta').flexWrap : null,
      divider: document.querySelector('.linkedin-comments__item + .linkedin-comments__item') ? style('.linkedin-comments__item + .linkedin-comments__item').borderTopWidth : null,
      retry: [...panel.querySelectorAll('button')].some(element => /أعد المحاولة|Try again/.test(element.textContent)),
      connections: Boolean(panel.querySelector('a[href="/m/connections"]')),
      count: [...document.querySelectorAll('.linkedin-comments__count bdi')].map(element => element.textContent),
      countHeight: document.querySelector('.linkedin-comments__count')?.getBoundingClientRect().height ?? 0,
      countLine: parseFloat(getComputedStyle(document.querySelector('.linkedin-comments__count') ?? document.body).lineHeight) || 24,
      panelButtons: [...panel.querySelectorAll('.app-btn')].map(element => element.getBoundingClientRect().height),
    };
  });
  if (metrics.viewport !== 390 || metrics.document > 390 || metrics.body > 390) throw new Error(`${label}: sideways scroll document/body ${metrics.document}/${metrics.body}, viewport ${metrics.viewport}`);
  if (metrics.bounds.length) throw new Error(`${label}: drawn outside the viewport: ${metrics.bounds.slice(0, 6).join(' | ')}`);
  if (metrics.sectionFont !== '14px' || metrics.sectionSpace !== 'normal' || metrics.sectionWrap !== 'anywhere') throw new Error(`${label}: panel typography ${JSON.stringify(metrics)}`);
  if (metrics.titleFont !== '17px' || metrics.titleWeight !== '700' || !metrics.privacyVisible) throw new Error(`${label}: title or always-visible privacy note is wrong`);
  if (metrics.buttonHeight < 44 || metrics.buttonBorder < 1 || metrics.iconHidden !== 'true') throw new Error(`${label}: phone Comments button ${metrics.buttonHeight}px, border ${metrics.buttonBorder}px, icon hidden ${metrics.iconHidden}`);
  if (metrics.cellDisplay !== 'block' || Math.abs(metrics.cellWidth - metrics.rowWidth) > 1) throw new Error(`${label}: panel cell is not full width (${metrics.cellWidth}/${metrics.rowWidth})`);
  if (metrics.text.includes('SERVER ENGLISH DETAIL') || /[٠-٩]/.test(metrics.text)) throw new Error(`${label}: raw server text or non-Latin digits rendered`);
  if (metrics.retry !== (state === 'error')) throw new Error(`${label}: retry visibility is wrong for ${state}`);
  if (metrics.connections !== (state === 'reconnect')) throw new Error(`${label}: Connections link is wrong for ${state}`);
  if (metrics.panelButtons.some(height => height < 44)) throw new Error(`${label}: panel button under 44px (${metrics.panelButtons.join(',')})`);
  if (state === 'list') {
    if (metrics.textFont !== '16px' || metrics.textWrap !== 'anywhere' || metrics.metaWrap !== 'nowrap' || metrics.divider !== '1px') throw new Error(`${label}: comment typography or dividers are wrong`);
    if (metrics.count.join(',') !== '2,68') throw new Error(`${label}: count numbers ${metrics.count.join(',')}`);
    if (metrics.countHeight > metrics.countLine * 3 + 24) throw new Error(`${label}: count line breaks apart (${metrics.countHeight}px)`);
  }
  console.log(`ok ${label}: document/body ${metrics.document}/${metrics.body}, viewport ${metrics.viewport}; panel and contents inside the viewport; typography and controls verified`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED LinkedIn comments rendered checks: no installed Chromium or Edge browser found';
    if (process.env.CI) throw new Error(message);
    console.log(message);
    return;
  }
  let child = null;
  let browser = null;
  try {
    const server = await startServer();
    child = server.child;
    browser = await chromium.launch({ executablePath, headless: true });
    const { page } = await openSteadyPage(browser, { viewport: { width: 390, height: 844 } });
    page.serverOrigin = server.origin;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(url => url.origin !== server.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/'), route => route.abort());
    for (const lang of ['ar', 'en']) for (const state of states) await measure(page, lang, state);
    if (errors.length) throw new Error(`Browser errors: ${errors.join(' | ')}`);
    console.log('LinkedIn comments rendered checks passed (10 states at 390px; no requests left the fixture).');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    console.error(`FAIL LinkedIn comments rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
