#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { runInNewContext } from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, errors } from 'playwright-core';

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

// ---- Steady pages: every rendered check measures only once nothing is moving --------------------------------------
// CI's slower Linux machine measured a sheet while it faded in (contrast 1.29, acaf735c). Each rendered check opens
// its pages through openSteadyPage and its checkBasics calls settle first.

export const SETTLE_TIMEOUT_MS = 10000;
// The standard's entrances, exits and state changes last 120-250 ms. A longer animation is a timer, such as the undo
// bar's 5 s countdown, which measuring must not wait out (the undo would expire), and an endless one is a spinner.
const MOTION_MAX_MS = 1000;
let throttleShown = false;

// ---- A timed-out wait explains itself ------------------------------------------------------------------------------
// CI's rendered checks failed with a bare "locator.waitFor: Timeout 30000ms exceeded" (43485553517), which says
// nothing of what the page showed. Every page from openSteadyPage keeps its last console errors, page errors and
// failed requests (a 504 from Vite's optimiser among them), and any Playwright timeout on that page has the page's
// address, its state and the start of its text added to the error.
//
// A page that lost some of its modules to the browser's network layer never draws and never recovers: the first
// check run with this report (records.mjs, on this Mac) showed «#root children 0» with every pending module request
// failed as net::ERR_NETWORK_CHANGED (Chromium cancels requests in flight when the machine's network interfaces
// change), and on CI's Linux the browser's shared memory lives in files under /tmp (Playwright's
// --disable-dev-shm-usage), so a full disk (run 43477553868: "Free space left: 1 MB") fails requests the same way.
// Neither is the screen's doing, so page.goto and page.reload load the page again when a request failed for one of
// those reasons while it loaded, or Vite answered 504 (a dependency re-optimised mid-run), at most LOAD_ATTEMPTS
// times, and say so. The Chats writer saw the same blank first page on this Mac about 5 times in 30 runs.

// ---- No evaluation without an end ----------------------------------------------------------------------------------
// Playwright gives page.evaluate, locator.evaluate and their kin no time limit of their own. A preview page whose main
// thread stops answering (GitHub, 8 Dec 2026: «unreadable (no answer in 5 s)» in runs 48069118473 and 48076055770)
// would hold such a call until the runner's whole-check limit, 45 minutes, and then say only that the check ran out of
// time. Each of these calls is bounded at EVALUATE_TIMEOUT_MS, the 30 s Playwright's own waits and loads default to,
// and then fails as a TimeoutError naming the call, the line of the check that made it (the error is made when the
// call starts, so its stack is the check's) and what the page showed (describePage). Nothing is retried: a stall stays
// a failure. No wait that had a limit changes, and no assertion: a check that set a longer default
// (setDefaultTimeout on its page or context) or gave the call a longer `timeout` keeps that longer limit. A default of
// 0 (Playwright's "no limit") does not lift the bound. The checks that open their pages without
// openSteadyPage still import this file, so the bound reaches their pages through the browser they launch
// (launchBounded below). workspace-settings.mjs imports nothing from here and is not covered.

export const EVALUATE_TIMEOUT_MS = 30000;
const BOUNDED_PAGE_CALLS = ['evaluate', 'evaluateHandle', '$eval', '$$eval'];
const BOUNDED_LOCATOR_CALLS = ['evaluate', 'evaluateAll', 'evaluateHandle'];

/**
 * Bounds `prototype[name]` at `timeoutMs`, or at the longer limit the check itself chose for that call
 * (`chosenOf(this, args)`: its page's or context's setDefaultTimeout, or the call's own `timeout` option), so no
 * limit a check set is ever shortened. When the limit passes, the returned promise rejects with a TimeoutError whose
 * message ends with `describe(pageOf(this))`; the late answer, if one comes, is ignored. Exported for its test.
 */
export function boundCall(prototype, kind, name, { pageOf, describe, timeoutMs = EVALUATE_TIMEOUT_MS, chosenOf = () => 0 }) {
  const original = prototype[name];
  if (typeof original !== 'function' || original.bounded) return;
  const bounded = function bounded(...args) {
    let chosen = 0;
    try { chosen = Number(chosenOf(this, args)) || 0; } catch { chosen = 0; }
    const limitMs = Math.max(timeoutMs, chosen);
    // Made now, so its stack names the check's own line: the step that waited.
    const stalled = new errors.TimeoutError(`${kind}.${name}: no answer in ${limitMs / 1000} s; the page stopped answering`);
    const answer = Promise.resolve(original.apply(this, args));
    // Once the limit has failed the check, a late answer or error must not surface again as an unhandled rejection.
    answer.catch(() => {});
    let timer = null;
    const limit = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        const before = stalled.message;
        Promise.resolve()
          .then(() => describe(pageOf(this)))
          .then((shown) => { stalled.message = `${before}\n${shown}`; }, () => {})
          .then(() => {
            if (typeof stalled.stack === 'string') stalled.stack = stalled.stack.replace(before, stalled.message);
            reject(stalled);
          });
      }, limitMs);
    });
    return Promise.race([answer, limit]).finally(() => clearTimeout(timer));
  };
  bounded.bounded = true;
  prototype[name] = bounded;
}

const PAGE_LOG_LIMIT = 8;
const LOAD_ATTEMPTS = 3;
const LOST_TO_THE_MACHINE = /^net::ERR_(NETWORK_CHANGED|NETWORK_IO_SUSPENDED|INSUFFICIENT_RESOURCES|OUT_OF_MEMORY|CONNECTION_RESET|CONNECTION_CLOSED|EMPTY_RESPONSE)\b/;
const pageLogs = new WeakMap();
let timeoutsPatched = false;
// The default timeout each page or context was given with setDefaultTimeout, so the evaluation bound never cuts one.
const chosenTimeouts = new WeakMap();

function rememberDefaultTimeout(prototype) {
  const original = prototype.setDefaultTimeout;
  if (typeof original !== 'function' || original.remembered) return;
  const remembering = function remembering(timeout) {
    chosenTimeouts.set(this, timeout);
    return original.call(this, timeout);
  };
  remembering.remembered = true;
  prototype.setDefaultTimeout = remembering;
}

function remember(list, line) {
  list.push(line.replace(/\s+/g, ' ').slice(0, 240));
  if (list.length > PAGE_LOG_LIMIT) list.shift();
}

/** Runs in the page: what is on screen. */
function screenNow() {
  const root = document.getElementById('root');
  const text = (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim();
  return `readyState ${document.readyState}, #root children ${root ? root.childElementCount : 'none'}, text «${text.slice(0, 200)}»`;
}

// Reads the screen with Playwright's own evaluate, not the bounded one: describePage has its own 5 s limit, and a
// bounded read of a stopped page would start another 30 s limit that describes the page again.
let readScreen = (page) => page.evaluate(screenNow);

/** The page's address, its state and what it logged, for a timed-out wait. Never throws; at most 5 s. */
export async function describePage(page) {
  if (!page) return 'page (unknown)';
  const log = pageLogs.get(page) ?? { errors: [], requests: [], lost: [] };
  let shown;
  if (page.isClosed()) shown = 'the page is closed';
  else {
    let timer = null;
    shown = await Promise.race([
      readScreen(page).catch((error) => `unreadable (${error.message.split('\n')[0]})`),
      new Promise((resolve) => { timer = setTimeout(() => resolve('unreadable (no answer in 5 s)'), 5000); }),
    ]);
    clearTimeout(timer);
  }
  return [
    `page ${page.isClosed() ? '(closed)' : page.url()}: ${shown}`,
    `page errors and console errors: ${log.errors.length ? log.errors.join(' | ') : 'none'}`,
    `failed requests: ${log.requests.length ? log.requests.join(' | ') : 'none'}`,
  ].join('\n');
}

function patchTimeouts(page) {
  if (timeoutsPatched) return;
  timeoutsPatched = true;
  const pagePrototype = Object.getPrototypeOf(page);
  const locatorPrototype = Object.getPrototypeOf(page.locator('body'));
  // Every evaluation ends (see "No evaluation without an end"); describePage keeps Playwright's own evaluate.
  const rawEvaluate = pagePrototype.evaluate;
  readScreen = (owner) => rawEvaluate.call(owner, screenNow);
  // A check that raised its own default (followups.mjs 60 s, clientpage.mjs up to 120 s) keeps it: the bound is the
  // longer of 30 s, that default, and a call's own `timeout` option (locator.evaluate and evaluateHandle take one).
  rememberDefaultTimeout(pagePrototype);
  rememberDefaultTimeout(Object.getPrototypeOf(page.context()));
  const pageChosen = (owner) => chosenTimeouts.get(owner) ?? chosenTimeouts.get(owner.context()) ?? 0;
  const ownTimeout = (args) => args.find((arg, index) => index > 0 && arg && typeof arg === 'object' && typeof arg.timeout === 'number')?.timeout ?? 0;
  for (const name of BOUNDED_PAGE_CALLS) {
    boundCall(pagePrototype, 'page', name, { pageOf: (owner) => owner, describe: describePage, chosenOf: (owner) => pageChosen(owner) });
  }
  for (const name of BOUNDED_LOCATOR_CALLS) {
    boundCall(locatorPrototype, 'locator', name, {
      pageOf: (locator) => locator.page(),
      describe: describePage,
      chosenOf: (locator, args) => Math.max(pageChosen(locator.page()), name === 'evaluateAll' ? 0 : ownTimeout(args)),
    });
  }
  // Loads again a page that lost requests to the machine (see above); the timeout report below wraps this.
  for (const name of ['goto', 'reload']) {
    const original = pagePrototype[name];
    pagePrototype[name] = async function loadWhole(...args) {
      const log = pageLogs.get(this);
      if (!log) return original.apply(this, args);
      for (let attempt = 1; ; attempt += 1) {
        const before = log.lost.length;
        let response;
        let failure = null;
        try {
          response = await original.apply(this, args);
        } catch (error) {
          failure = error;
        }
        const lost = log.lost.slice(before);
        if (failure && LOST_TO_THE_MACHINE.test(failure.message.replace(/^page\.\w+: /, ''))) lost.push(failure.message.split('\n')[0]);
        if (!lost.length || attempt >= LOAD_ATTEMPTS) {
          if (failure) throw failure;
          return response;
        }
        console.log(`note: ${lost.length} request(s) failed while the page loaded (${lost[0]}${lost.length > 1 ? ', …' : ''}); loading it again (${attempt + 1} of ${LOAD_ATTEMPTS})`);
      }
    };
  }
  const wrap = (prototype, name, pageOf) => {
    const original = prototype[name];
    if (typeof original !== 'function') return;
    prototype[name] = async function explained(...args) {
      try {
        return await original.apply(this, args);
      } catch (error) {
        const owner = pageOf(this);
        if (error?.name === 'TimeoutError' && owner && pageLogs.has(owner) && !error.message.includes('\npage ')) {
          // The checks print error.stack, which kept the message it was created with.
          const before = error.message;
          error.message = `${before}\n${await describePage(owner)}`;
          if (typeof error.stack === 'string') {
            error.stack = error.stack.includes(before) ? error.stack.replace(before, error.message) : `${error.message}\n${error.stack}`;
          }
        }
        throw error;
      }
    };
  };
  for (const name of ['waitFor', 'click', 'fill', 'press', 'check', 'hover', 'focus', 'textContent', 'innerText', 'getAttribute', 'evaluate', 'boundingBox', 'selectOption', 'type', 'pressSequentially', 'scrollIntoViewIfNeeded']) {
    wrap(locatorPrototype, name, (locator) => locator.page());
  }
  for (const name of ['waitForFunction', 'waitForSelector', 'waitForURL', 'goto', 'reload', 'goBack', 'goForward', 'waitForLoadState', 'waitForEvent', 'waitForRequest', 'waitForResponse']) {
    wrap(pagePrototype, name, (owner) => owner);
  }
}

function explainTimeouts(page) {
  if (pageLogs.has(page)) return;
  const log = { errors: [], requests: [], lost: [] };
  pageLogs.set(page, log);
  page.on('pageerror', (error) => remember(log.errors, `pageerror ${error.message}`));
  // A 4xx or 5xx answer (Vite's 504 "Outdated Optimize Dep" among them) is a console error of its own, «Failed to load
  // resource: the server responded with a status of 504», so no listener on every response is needed: a check makes
  // thousands of requests and each would cost the Playwright client memory.
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const where = message.location()?.url;
    remember(log.errors, `console ${message.text()}${where && /status of \d{3}/.test(message.text()) ? ` (${where})` : ''}`);
    // Vite answers 504 for a pre-bundled dependency it has just re-optimised; the preview refuses Vite's reload
    // socket, so such a page would stay blank. It is the server's doing, not the screen's: load the page again.
    if (/status of 504/.test(message.text())) log.lost.push(`504 ${where ?? ''}`.trim());
  });
  page.on('requestfailed', (request) => {
    const reason = request.failure()?.errorText ?? 'failed';
    // Leaving a page cancels its pending requests: that is every navigation, not a failure.
    if (reason === 'net::ERR_ABORTED') return;
    remember(log.requests, `${reason} ${request.url()}`);
    if (LOST_TO_THE_MACHINE.test(reason)) log.lost.push(`${reason} ${request.url()}`);
  });
  page.on('crash', () => remember(log.errors, 'the page crashed'));
  patchTimeouts(page);
}

/**
 * A new browser context and page that prefer reduced motion. DESIGN_CPU_THROTTLE=<rate> (e.g. 6) slows the page's
 * CPU through CDP Emulation.setCPUThrottlingRate, as a slow CI machine would (Chromium only), to prove the waits hold.
 * `options` go to browser.newContext (viewport and so on); the caller closes the context.
 */
export async function openSteadyPage(browser, options = {}) {
  const context = await browser.newContext({ ...options, reducedMotion: 'reduce' });
  const page = await context.newPage();
  explainTimeouts(page);
  context.on('page', explainTimeouts);
  const setting = process.env.DESIGN_CPU_THROTTLE;
  if (setting) {
    const rate = Number(setting);
    if (!Number.isFinite(rate) || rate < 1) throw new Error(`DESIGN_CPU_THROTTLE must be a number of at least 1, not ${JSON.stringify(setting)}`);
    if (rate > 1) {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate });
      if (!throttleShown) console.log(`CPU throttled ${rate}x`);
      throttleShown = true;
    }
  }
  return { context, page };
}

// The checks that open pages without openSteadyPage get the evaluation bound through the browser they launch: the
// first page a browser of this process opens patches the shared prototypes, once (see "No evaluation without an end").
const launchUnbounded = chromium.launch;
chromium.launch = async function launchBounded(...args) {
  const browser = await launchUnbounded.apply(this, args);
  const newPage = browser.newPage;
  browser.newPage = async function newBoundedPage(...pageArgs) {
    const page = await newPage.apply(this, pageArgs);
    patchTimeouts(page);
    return page;
  };
  const newContext = browser.newContext;
  browser.newContext = async function newBoundedContext(...contextArgs) {
    const context = await newContext.apply(this, contextArgs);
    // Before any page: a default the check gives this context now still reaches the bound (see patchTimeouts).
    rememberDefaultTimeout(Object.getPrototypeOf(context));
    context.on('page', patchTimeouts);
    return context;
  };
  return browser;
};

/**
 * Runs in the page. What is still moving: a running animation or transition of at most `maxMs` (not a timer or an
 * endless spinner, see MOTION_MAX_MS), and an open sheet or dialog not yet fully shown (opacity 1, no transform).
 * Returns the list when `describe` is true, else whether nothing moves.
 */
function movingParts({ describe, maxMs }) {
  const moving = [];
  for (const animation of document.getAnimations()) {
    if (animation.playState !== 'running' || !((animation.effect?.getComputedTiming().activeDuration ?? Infinity) <= maxMs)) continue;
    const target = animation.effect?.target;
    moving.push(`${animation.animationName || animation.transitionProperty || 'animation'} on ${target?.className || target?.tagName || '?'}`);
  }
  for (const element of document.querySelectorAll('.standard-overlay, .standard-overlay__surface')) {
    const style = getComputedStyle(element);
    if (style.opacity !== '1' || (style.transform !== 'none' && style.transform !== 'matrix(1, 0, 0, 1, 0, 0)')) {
      moving.push(`${element.className} at opacity ${style.opacity}, transform ${style.transform}`);
    }
  }
  return describe ? moving : moving.length === 0;
}

/**
 * Waits until nothing on the page is moving (movingParts). A sheet fades and slides in over 200 ms (F6); measuring
 * during that blends its text into the backdrop. Each wait is bounded by `timeout`: the first awaits only running
 * motion (a paused animation would never finish), raced against a timer; the second fails with what still moves.
 */
export async function settle(page, label = 'page', timeout = SETTLE_TIMEOUT_MS) {
  await page.evaluate(async ({ limit, maxMs }) => {
    const running = document.getAnimations()
      .filter((animation) => animation.playState === 'running' && (animation.effect?.getComputedTiming().activeDuration ?? Infinity) <= maxMs);
    let timer = null;
    await Promise.race([
      Promise.all(running.map((animation) => animation.finished.catch(() => undefined))),
      new Promise((resolve) => { timer = setTimeout(resolve, limit); }),
    ]);
    clearTimeout(timer);
  }, { limit: timeout, maxMs: MOTION_MAX_MS });
  try {
    await page.waitForFunction(movingParts, { describe: false, maxMs: MOTION_MAX_MS }, { timeout });
  } catch (error) {
    if (error?.name !== 'TimeoutError') throw error;
    const moving = await page.evaluate(movingParts, { describe: true, maxMs: MOTION_MAX_MS }).catch(() => []);
    throw new Error(`${label}: still moving after ${timeout / 1000} s: ${moving.join('; ') || 'unknown'}`);
  }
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
  // P1.8 (Saad, 13 December 2026): no fill, a border at 14% and the words in hint brown #7C6D60 (B1.9).
  if (disabledStyle.background !== 'rgba(0, 0, 0, 0)'
    || disabledStyle.border !== 'rgba(107, 66, 38, 0.14)'
    || disabledStyle.color !== 'rgb(124, 109, 96)') {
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
  const retry = page.locator('.standard-failure-banner').getByRole('button', { name: 'إعادة المحاولة', exact: true });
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

async function checkPhoneSearchPicker(page) {
  const picker = page.locator('section[aria-labelledby="search-picker-example"] .standard-search-picker');
  await picker.locator('[data-picker-trigger]').click();
  const dialog = page.getByRole('dialog', { name: 'المشروع', exact: true });
  await dialog.waitFor({ state: 'visible' });
  if (!await page.locator('.standard-overlay--full-screen').isVisible()) {
    throw new Error('phone SearchPicker did not open full screen');
  }
  await dialog.getByRole('combobox', { name: 'ابحث في المشروع', exact: true }).fill('افق');
  await page.keyboard.press('Enter');
  await dialog.waitFor({ state: 'detached' });
  if (!(await picker.locator('[data-picker-trigger]').textContent()).includes('أفق الملقا')) {
    throw new Error('phone SearchPicker did not keep the selected choice visible');
  }
  console.log('ok phone SearchPicker: full screen, Arabic matching, current choice');
}

async function checkPanelBounds(page, picker) {
  const panel = picker.locator('.standard-picker-panel');
  await panel.waitFor({ state: 'visible' });
  const bounds = await panel.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom, viewport: window.innerHeight };
  });
  if (bounds.top < 0 || bounds.bottom > bounds.viewport + 1) {
    throw new Error(`computer picker outside viewport: ${JSON.stringify(bounds)}`);
  }
}

async function checkPickerFlows(page) {
  const datePicker = page.locator('.standard-date-picker');
  await datePicker.locator('[data-picker-trigger]').click();
  await datePicker.getByRole('button', { name: /غداً،/ }).click();
  if (!(await datePicker.locator('[data-picker-trigger]').textContent()).includes('الثلاثاء 17 نوفمبر')) {
    throw new Error('DatePicker quick pick did not update the ISO-backed field');
  }
  await datePicker.locator('[data-picker-trigger]').click();
  await checkPanelBounds(page, datePicker);
  if (!await datePicker.locator('[data-picker-initial-focus]').evaluate((element) => document.activeElement === element)) {
    throw new Error('DatePicker did not focus its selected or first day');
  }
  await datePicker.getByRole('button', { name: 'تاريخ آخر', exact: true }).click();
  const past = datePicker.getByRole('button', { name: 'الأحد 1 نوفمبر', exact: true });
  if (!await past.isDisabled()) throw new Error('DatePicker allowed a past day without allowPast');
  const pastStyle = await past.evaluate((element) => ({ background: getComputedStyle(element).backgroundColor, border: getComputedStyle(element).borderTopColor }));
  if (pastStyle.background !== 'rgba(0, 0, 0, 0)' || pastStyle.border !== 'rgba(0, 0, 0, 0)') {
    throw new Error(`past day is not visually muted: ${JSON.stringify(pastStyle)}`);
  }
  const available = datePicker.locator('.standard-date-choices__grid').getByRole('button', { name: 'الأربعاء 18 نوفمبر', exact: true });
  const availableStyle = await available.evaluate((element) => ({ background: getComputedStyle(element).backgroundColor, border: getComputedStyle(element).borderTopColor }));
  if (availableStyle.background !== 'rgb(255, 255, 255)' || availableStyle.border !== 'rgba(107, 66, 38, 0.3)') {
    throw new Error(`selectable day does not use the choice-chip style: ${JSON.stringify(availableStyle)}`);
  }
  await datePicker.locator('.standard-date-choices__grid').getByRole('button', { name: 'الثلاثاء 17 نوفمبر', exact: true }).focus();
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'الأربعاء 18 نوفمبر');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.standard-date-picker [data-picker-trigger]')?.textContent?.includes('الأربعاء 18 نوفمبر'));
  await datePicker.locator('[data-picker-trigger]').click();
  await datePicker.getByRole('button', { name: /^اليوم،/ }).click();

  const timePicker = page.locator('.standard-time-picker');
  await timePicker.locator('[data-picker-trigger]').click();
  await checkPanelBounds(page, timePicker);
  if (!await timePicker.getByRole('button', { name: /انتهى/ }).first().isDisabled()) {
    throw new Error('TimePicker allowed a past time today');
  }
  if (!await timePicker.getByRole('button', { name: /محجوز/ }).isDisabled()) {
    throw new Error('TimePicker taken slot is tappable');
  }
  await timePicker.locator('[data-picker-initial-focus]').waitFor({ state: 'visible' });
  await timePicker.getByRole('button', { name: /· 5:00 م$/ }).click();
  if (!(await timePicker.locator('[data-picker-trigger]').textContent()).includes('5:00 م')) {
    throw new Error('TimePicker did not update its field');
  }

  const dateTime = page.locator('.standard-date-time-picker');
  await dateTime.locator('[data-picker-trigger]').click();
  await checkPanelBounds(page, dateTime);
  await dateTime.locator('[data-picker-initial-focus]').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-picker-initial-focus'));
  await dateTime.getByRole('button', { name: /· 4:00 م$/ }).click();
  const summary = await dateTime.locator('.standard-picker__summary').textContent();
  if (!summary.includes('الثلاثاء 17 نوفمبر · 4:00 م')) throw new Error(`DateTimePicker summary is incomplete: ${summary}`);
  await dateTime.getByRole('button', { name: 'تأكيد الموعد', exact: true }).click();
  if (!(await dateTime.locator('[data-picker-trigger]').textContent()).includes('الثلاثاء 17 نوفمبر · 4:00 م')) {
    throw new Error('DateTimePicker did not confirm its combined wall-time value');
  }

  const choices = page.locator('section[aria-labelledby="choice-example"]');
  await choices.getByRole('radio', { name: 'كاش', exact: true }).click();
  if (await choices.getByRole('radio', { name: 'كاش', exact: true }).getAttribute('aria-checked') !== 'true') {
    throw new Error('ChoiceButtons did not select a radio choice');
  }
  const wednesday = choices.getByRole('button', { name: 'الأربعاء', exact: true });
  await wednesday.click();
  if (await wednesday.getAttribute('aria-pressed') !== 'true') throw new Error('ChoiceButtons multi-select did not toggle');

  const search = page.locator('section[aria-labelledby="search-picker-example"] .standard-search-picker');
  await search.locator('[data-picker-trigger]').click();
  await checkPanelBounds(page, search);
  const input = search.getByRole('combobox', { name: 'ابحث في المشروع', exact: true });
  await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'combobox');
  await input.fill('افق');
  await input.press('Enter');
  if (!(await search.locator('[data-picker-trigger]').textContent()).includes('أفق الملقا')) {
    throw new Error('SearchPicker keyboard selection failed');
  }
  await search.locator('[data-picker-trigger]').click();
  await search.getByRole('heading', { name: 'آخر ما اخترت', exact: true }).waitFor({ state: 'visible' });
  if (await search.getByRole('option').filter({ hasText: 'أفق الملقا' }).count() !== 1) {
    throw new Error('SearchPicker duplicated a recent option');
  }
  await input.press('End');
  const activeBounds = await search.locator('[data-active="true"]').evaluate((element) => {
    const option = element.getBoundingClientRect();
    const results = element.closest('.standard-search-picker__results').getBoundingClientRect();
    return { optionTop: option.top, optionBottom: option.bottom, top: results.top, bottom: results.bottom };
  });
  if (activeBounds.optionTop < activeBounds.top || activeBounds.optionBottom > activeBounds.bottom + 1) {
    throw new Error(`active search option is not visible: ${JSON.stringify(activeBounds)}`);
  }
  await input.press('Escape');
  for (const picker of [search, timePicker]) {
    await picker.locator('[data-picker-trigger]').click();
    await picker.locator('.standard-picker-panel').waitFor({ state: 'visible' });
    await page.waitForFunction((element) => element.contains(document.activeElement) && !element.querySelector('[data-picker-trigger]')?.contains(document.activeElement), await picker.elementHandle());
    for (let step = 0; step < 40 && await picker.evaluate((element) => element.contains(document.activeElement)); step += 1) {
      await page.keyboard.press('Shift+Tab');
    }
    await picker.locator('.standard-picker-panel').waitFor({ state: 'detached', timeout: 2000 });
  }

  const confirmSection = page.locator('section[aria-labelledby="confirm-example"]');
  await confirmSection.getByRole('checkbox').check();
  await confirmSection.getByRole('button', { name: 'حذف نموذج الحجز', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'حذف نموذج الحجز نهائياً', exact: true });
  const danger = confirmation.getByRole('button', { name: 'حذف الملف نهائياً', exact: true });
  if (!await danger.isDisabled()) throw new Error('ConfirmAction danger button started enabled');
  await page.waitForFunction(() => document.activeElement?.closest('.standard-confirm__field') !== null);
  await confirmation.locator('input').fill('  نموذج الحجز  ');
  if (await danger.isDisabled()) throw new Error('ConfirmAction did not accept the trimmed name');
  await danger.click();
  await confirmation.locator('.standard-confirm__action[aria-busy="true"]').waitFor({ state: 'visible' });
  if (!await confirmation.getByRole('button', { name: 'إغلاق', exact: true }).isDisabled()) throw new Error('busy confirmation close button is enabled');
  const cancel = confirmation.getByRole('button', { name: 'إلغاء', exact: true });
  if (!await cancel.isDisabled() || !(await confirmation.textContent()).includes('جارٍ التنفيذ…')) throw new Error('busy confirmation cancel is not disabled with its reason');
  await page.keyboard.press('Escape');
  await page.locator('.standard-overlay__backdrop').click({ position: { x: 4, y: 4 }, force: true });
  if (!await confirmation.isVisible()) throw new Error('busy confirmation closed through Escape or outside tap');
  await confirmation.locator('.standard-failure-banner').waitFor({ state: 'visible', timeout: 4000 });
  if (await confirmation.getByRole('button', { name: 'إعادة المحاولة', exact: true }).count()) {
    throw new Error('confirmation failure has a non-danger retry button');
  }
  await danger.click();
  await confirmation.waitFor({ state: 'detached' });
  console.log('ok picker flows: viewport bounds, initial focus, Shift+Tab out closes, past/taken times, search recents, busy-close blocking and danger-only retry');
}

async function checkOverlay(page, state) {
  const dialog = page.getByRole('dialog', { name: 'تفاصيل زيارة سارة', exact: true });
  await dialog.waitFor({ state: 'visible' });
  if (await dialog.getAttribute('aria-modal') !== 'true') throw new Error(`${state}: overlay is not modal`);
  const expectedForm = state === 'phone-overlay' ? 'sheet' : 'dialog';
  if (!await page.locator(`.standard-overlay--${expectedForm}`).isVisible()) {
    throw new Error(`${state}: wrong responsive overlay form`);
  }
  if (await page.evaluate(() => document.body.style.overflow) !== 'hidden') {
    throw new Error(`${state}: page scroll is not locked`);
  }
  for (const [selector, title] of [['.standard-date-picker', 'تاريخ الزيارة'], ['.standard-search-picker', 'المشروع']]) {
    const picker = dialog.locator(selector);
    await picker.locator('[data-picker-trigger]').click();
    if (state === 'phone-overlay') {
      const subview = page.getByRole('dialog', { name: title, exact: true });
      await subview.waitFor({ state: 'visible' });
      if (await page.getByRole('dialog').count() !== 1) throw new Error('phone picker stacked a second dialog');
      if (!await dialog.locator('.standard-overlay__original').isHidden()) throw new Error('phone picker did not replace the sheet body');
      await subview.getByRole('button', { name: 'رجوع', exact: true }).click();
    } else {
      await checkPanelBounds(page, picker);
      await page.keyboard.press('Escape');
      await picker.locator('.standard-picker-panel').waitFor({ state: 'detached' });
      if (!await dialog.isVisible()) throw new Error('computer picker Escape closed its parent dialog');
      await page.waitForFunction((element) => document.activeElement === element, await picker.locator('[data-picker-trigger]').elementHandle());
    }
    await dialog.waitFor({ state: 'visible' });
  }

  const nestedOpener = dialog.getByRole('button', { name: 'حذف نموذج الحجز', exact: true });
  await nestedOpener.click();
  const nestedConfirmation = page.getByRole('dialog', { name: 'حذف نموذج الحجز نهائياً', exact: true });
  await nestedConfirmation.waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === 'إلغاء');
  if (await page.evaluate(() => document.activeElement?.getAttribute('data-tone')) === 'danger') {
    throw new Error(`${state}: nested confirmation opened on the danger button`);
  }
  if (await page.getByRole('dialog').count() !== 1) throw new Error(`${state}: nested confirmation stacked a dialog`);
  await nestedConfirmation.getByRole('button', { name: 'إلغاء', exact: true }).click();
  await dialog.waitFor({ state: 'visible' });
  if (!await dialog.locator('.standard-overlay__original').isVisible()) throw new Error(`${state}: confirmation cancel did not restore the previous content`);
  await page.waitForFunction((element) => document.activeElement === element, await nestedOpener.elementHandle());

  const close = dialog.getByRole('button', { name: 'إغلاق', exact: true });
  const cancel = dialog.getByRole('button', { name: 'إلغاء', exact: true });
  await close.focus();
  await page.keyboard.press('Shift+Tab');
  if (!await cancel.evaluate((element) => document.activeElement === element)) {
    throw new Error(`${state}: Shift+Tab did not wrap to the last control`);
  }
  await page.keyboard.press('Tab');
  if (!await close.evaluate((element) => document.activeElement === element)) {
    throw new Error(`${state}: Tab did not wrap to the first control`);
  }
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  if (await page.evaluate(() => document.body.style.overflow) === 'hidden') {
    throw new Error(`${state}: page scroll was not restored`);
  }

  const opener = page.getByRole('button', { name: 'فتح تفاصيل الزيارة', exact: true });
  await opener.click();
  await dialog.waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.activeElement?.textContent?.includes('فتح تفاصيل الزيارة'));
  console.log(`ok ${state}: responsive ${expectedForm}, focus trap, Escape, focus return, scroll lock`);
}

async function checkBatch3Pieces(page, state) {
  const narrow = state === 'phone';
  const statusHeight = await page.locator('.standard-status-chip').first().evaluate((element) => element.getBoundingClientRect().height);
  if (statusHeight !== 28) throw new Error(`${state}: StatusChip height is ${statusHeight}, expected 28`);
  const filterHeight = await page.locator('.standard-filter-chip').first().evaluate((element) => element.getBoundingClientRect().height);
  const expectedFilterHeight = narrow ? 44 : 40;
  if (filterHeight !== expectedFilterHeight) throw new Error(`${state}: FilterChip height is ${filterHeight}, expected ${expectedFilterHeight}`);
  if (await page.locator('.standard-stage-bar [aria-current="step"]').count() !== 1) throw new Error(`${state}: StageBar current step is missing`);
  if (!await page.locator('.standard-stage-bar [aria-current="step"]').evaluate((element) => getComputedStyle(element).fontWeight === '800')) {
    throw new Error(`${state}: StageBar current step is not bold`);
  }
  const together = await page.locator('.standard-form-row--together').evaluate((element) => {
    const fields = [...element.querySelectorAll('.standard-field')].map((field) => field.getBoundingClientRect().top);
    return fields.length === 2 && fields[0] === fields[1];
  });
  if (!together) throw new Error(`${state}: keepTogether FormRow does not share a line`);

  const tabs = page.locator('section[aria-labelledby="standard-tabs"]');
  if (narrow) {
    const shownTabs = await tabs.locator('.standard-tabs__list').getByRole('tab').count();
    if (shownTabs < 2 || shownTabs > 3) throw new Error(`phone Tabs shows ${shownTabs} sections, expected two or three plus More`);
    const tabLayout = await tabs.locator('.standard-tabs__control').evaluate((control) => {
      const list = control.querySelector('.standard-tabs__list');
      const boxes = [...control.querySelectorAll('.standard-tabs__tab, .standard-tabs__more')].map((element) => {
        const text = document.createRange();
        text.selectNodeContents(element);
        const rect = text.getBoundingClientRect();
        return { left: rect.left, right: rect.right, own: element.getBoundingClientRect(), fits: element.scrollWidth <= element.clientWidth + 1 };
      });
      const overlap = boxes.some((box, index) => boxes.some((other, otherIndex) => otherIndex !== index
        && box.own.left < other.own.right - 1 && other.own.left < box.own.right - 1));
      return { overflow: list.scrollWidth > list.clientWidth + 1, overlap, clipped: boxes.some((box) => !box.fits) };
    });
    if (tabLayout.overflow || tabLayout.overlap || tabLayout.clipped) throw new Error(`phone Tabs text overlaps or overflows: ${JSON.stringify(tabLayout)}`);
    await tabs.getByRole('button', { name: /المزيد/ }).click();
    const dialog = page.getByRole('dialog', { name: 'المزيد من الأقسام', exact: true });
    await dialog.waitFor({ state: 'visible' });
    await dialog.getByRole('tab', { name: /الملاحظات/ }).click();
    await dialog.waitFor({ state: 'detached' });
    if (await tabs.getByRole('tab', { name: /الملاحظات/ }).getAttribute('aria-selected') !== 'true') {
      throw new Error('phone Tabs did not select a section from More');
    }
  } else {
    if (await tabs.locator('.standard-tabs__list').getByRole('tab').count() !== 5) throw new Error('computer Tabs hid a section');
    if (await tabs.getByRole('button', { name: /المزيد/ }).count()) throw new Error('computer Tabs shows More');
    await tabs.getByRole('tab', { name: /المواعيد/ }).click();
    await page.waitForFunction(() => new URLSearchParams(window.location.search).get('preview-section') === 'appointments');
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelector('section[aria-labelledby="standard-tabs"] [role="tab"][aria-selected="true"]')?.textContent?.includes('المواعيد'));
  }
  console.log(`ok ${state} batch 3 pieces: chips, stage, FormRow, responsive tabs${narrow ? ' and More sheet' : ' and URL restore'}`);
}

async function checkListPage(page, state) {
  const phone = state === 'phone-list';
  const cards = page.locator('.standard-data-list__card');
  const tableRows = page.locator('.standard-data-list__table tbody tr');
  const initialRows = phone ? await cards.count() : await tableRows.count();
  if (phone) {
    if (await cards.count() !== 50 || await page.locator('.standard-data-list__table').count()) throw new Error('phone-list does not show 50 cards without a table');
    if (!(await cards.first().textContent()).includes('تأخر تأكيد الموعد')) throw new Error('phone-list late row is not first with its reason');
    const edge = await cards.first().evaluate((element) => getComputedStyle(element).borderInlineStartColor);
    if (edge !== 'rgb(142, 47, 34)') throw new Error(`phone-list late edge colour is ${edge}`);
  } else {
    if (![50, 56].includes(initialRows) || await cards.count()) throw new Error(`computer-list shows ${initialRows} table rows or unexpected cards`);
    if (!(await tableRows.first().textContent()).includes('تأخر تأكيد الموعد')) throw new Error('computer-list late row is not first with its reason');
    const sticky = await page.locator('.standard-data-list__identifying').first().evaluate((element) => getComputedStyle(element).position);
    const overflow = await page.locator('.standard-data-list__table-scroll').evaluate((element) => getComputedStyle(element).overflow);
    if (sticky !== 'sticky' || overflow !== 'auto') throw new Error(`computer-list table containment failed: ${sticky}/${overflow}`);
    await page.getByRole('button', { name: 'ترتيب حسب الميزانية', exact: true }).click();
    if (await page.locator('th[aria-sort="ascending"]').count() !== 1) throw new Error('computer-list numeric sort state is missing');
    if (!(await tableRows.first().getAttribute('class'))?.includes('standard-data-list__row--late')) throw new Error('computer-list sorting displaced the late group');
  }

  if (await page.locator('.standard-list-controls__filters-mask--overflow').count() && !await page.locator('.standard-list-controls__filters').evaluate((element) => element.scrollWidth > element.clientWidth)) {
    throw new Error(`${state}: the chip row fades without overflowing`);
  }
  await page.getByRole('button', { name: 'حجز', exact: true }).click();
  await page.getByRole('button', { name: 'لديه زيارة', exact: true }).click();
  if (await page.getByRole('button', { name: 'مسح الكل', exact: true }).count() !== 1) throw new Error(`${state}: Clear all is missing for two filters`);
  await page.getByText('لا نتائج', { exact: false }).waitFor({ state: 'visible' });
  if (await page.locator('.standard-state--empty').count()) throw new Error(`${state}: two empty states while filtered`);
  if (!new URL(page.url()).searchParams.get('clients-f')?.includes('booked')) throw new Error(`${state}: filters are not kept in the URL`);
  await page.getByRole('button', { name: 'مسح الكل', exact: true }).click();
  if (await page.locator('.standard-list-controls__count').textContent() !== 'النتائج: 56') throw new Error(`${state}: Clear all did not restore the result count`);

  const search = page.getByRole('searchbox', { name: 'ابحث في العملاء', exact: true });
  await search.fill('لا يوجد عميل بهذا الاسم');
  await page.getByRole('button', { name: 'مسح عوامل التصفية', exact: true }).click();
  if (await search.inputValue() !== '') throw new Error(`${state}: no-results action did not clear search`);

  if (phone) {
    const tick = await cards.first().locator('.standard-tick').evaluate((element) => element.getBoundingClientRect());
    if (tick.width < 44 || tick.height < 44) throw new Error(`phone-list card tick is ${tick.width}x${tick.height}`);
  } else if (await page.locator('th[aria-sort="none"]').count() < 1 || !await page.locator('.standard-data-list__sort-idle').count()) {
    throw new Error('computer-list sortable headers have no quiet sort mark or aria-sort="none"');
  }
  if (phone) await cards.nth(20).scrollIntoViewIfNeeded();
  await page.getByLabel(phone ? 'اختيار عميل 21' : 'اختيار سارة القحطاني', { exact: true }).check();
  const bar = page.locator('.standard-data-list__selection');
  if (!(await bar.textContent()).includes('1')) throw new Error(`${state}: selection count is missing`);
  if (phone) {
    const placement = await bar.evaluate((element) => ({ position: getComputedStyle(element).position, bottom: element.getBoundingClientRect().bottom, viewport: window.innerHeight }));
    if (placement.position !== 'fixed' || Math.abs(placement.bottom - placement.viewport) > 1) throw new Error(`phone-list selection bar is not at the bottom: ${JSON.stringify(placement)}`);
    if (await page.locator('.design-standard-page__action').evaluate((element) => getComputedStyle(element).visibility) !== 'hidden') {
      throw new Error('phone-list add button stays under the selection bar');
    }
  } else if (await bar.evaluate((element) => getComputedStyle(element).position) !== 'sticky') {
    throw new Error('computer-list selection bar is not sticky');
  }
  await page.getByRole('button', { name: 'إسناد للمستشار', exact: true }).click();
  await page.getByText('حُدّث المستشار للصفوف المختارة.', { exact: true }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'إلغاء الاختيار', exact: true }).click();

  await page.locator('.standard-data-list__sentinel').scrollIntoViewIfNeeded();
  if (phone) await page.waitForFunction(() => document.querySelectorAll('.standard-data-list__card').length === 56);
  else await page.waitForFunction(() => document.querySelectorAll('.standard-data-list__table tbody tr').length === 56);
  if (!(await page.locator('.standard-data-list__total').textContent()).includes('56')) throw new Error(`${state}: total is not shown after loading more`);
  if (phone) {
    await page.locator('.standard-data-list__total').scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const covered = await page.evaluate(() => {
      const total = document.querySelector('.standard-data-list__total').getBoundingClientRect();
      const action = document.querySelector('.design-standard-page__action').getBoundingClientRect();
      return total.bottom > action.top;
    });
    if (covered) throw new Error('phone-list total is under the fixed add button');
  }
  await page.getByRole('searchbox', { name: 'ابحث في العملاء', exact: true }).fill('سارة');
  await page.reload({ waitUntil: 'networkidle' });
  if (await page.getByRole('searchbox', { name: 'ابحث في العملاء', exact: true }).inputValue() !== 'سارة') throw new Error(`${state}: the search did not come back from the URL`);
  // The advisor from the "more filters" sheet is kept in the URL like the view and search (BW-13).
  await page.getByRole('button', { name: 'المزيد من التصفية', exact: true }).click();
  const moreSheet = page.getByRole('dialog', { name: 'المزيد من التصفية', exact: true });
  await moreSheet.waitFor({ state: 'visible' });
  await moreSheet.getByText('نورة', { exact: true }).click();
  await moreSheet.getByRole('button', { name: 'إغلاق', exact: true }).click();
  await moreSheet.waitFor({ state: 'detached' });
  if (new URL(page.url()).searchParams.get('clients-x-advisor') !== 'noura') throw new Error(`${state}: the advisor filter is not kept in the URL`);
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByText('المستشار: نورة', { exact: false }).first().waitFor({ state: 'visible' });
  console.log(`ok ${state}: L1 controls, late first, filters and no-results, URL state, selection bar, ${initialRows}-to-56 loading and total, advisor kept in the URL`);
}

async function checkFormPage(page, state) {
  const name = page.getByRole('textbox', { name: 'اسم العميل', exact: true });
  // Rule B (P7.1 as changed 6 Dec 2026): every label sits wholly above its box, and the phone's fixed code shows (P7.2).
  const overlaps = await page.locator('.standard-field').evaluateAll((fields) => fields.flatMap((field) => {
    const label = field.querySelector(':scope > .standard-field__label')?.getBoundingClientRect();
    const box = field.querySelector(':scope > .standard-field__box')?.getBoundingClientRect();
    return !label || !box || label.bottom <= box.top + 0.5 ? [] : [field.querySelector('.standard-field__label')?.textContent ?? '?'];
  }));
  if (overlaps.length) throw new Error(`${state}: labels not above their boxes: ${overlaps.join(', ')}`);
  if (!(await page.locator('.standard-phone-field__code').first().isVisible())) throw new Error(`${state}: the phone box hides its +966 code`);
  if (!(await page.locator('.standard-field__hint bdi[dir="ltr"]').first().textContent()).includes('050 000 1234')) throw new Error(`${state}: the phone hint number is not isolated`);
  await page.getByRole('button', { name: 'حفظ العميل', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'أدخل الاسم كي نحفظ العميل' }).waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.activeElement?.id === 'standard-form-name');
  if (await page.locator('.design-standard-page__message').count()) throw new Error(`${state}: an invalid save reported success`);
  if (await page.getByRole('alert').filter({ hasText: 'أكمل رقم الجوال' }).count() !== 1) throw new Error(`${state}: the untouched phone box did not show its error on save`);
  await name.fill('');
  await page.getByRole('textbox', { name: 'رقم الجوال', exact: true }).focus();
  const error = page.getByRole('alert').filter({ hasText: 'أدخل الاسم كي نحفظ العميل' });
  await error.waitFor({ state: 'visible' });
  if (await name.getAttribute('aria-invalid') !== 'true' || !(await name.getAttribute('aria-describedby'))?.includes('-error')) {
    throw new Error(`${state}: field error is not linked accessibly`);
  }
  await name.fill('مسودة سارة');
  if (await error.count()) throw new Error(`${state}: error stayed visible while typing`);
  const phone = page.getByRole('textbox', { name: 'رقم الجوال', exact: true });
  await phone.fill('٠٥٠ ٠٠٠ ١٢٣٤');
  if (await phone.inputValue() !== '050 000 1234') throw new Error(`${state}: phone did not convert and group digits`);
  const money = page.getByRole('textbox', { name: 'الميزانية', exact: true });
  await money.fill('1340000');
  await money.press('End');
  for (let step = 0; step < 4; step += 1) await money.press('ArrowLeft');
  await money.pressSequentially('55');
  if (await money.inputValue() !== '134,055,000') throw new Error(`${state}: typing mid-number moved the caret (${await money.inputValue()})`);
  await money.fill('1,340,000.50');
  if (await money.inputValue() !== '1,340,000.') throw new Error(`${state}: a pasted decimal fraction changed the amount (${await money.inputValue()})`);
  // Key by key, the digits after a decimal mark are ignored and a hint says the amount is whole riyals (R1-04).
  const moneyField = money.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " standard-field ")][1]');
  for (const [keys, shown] of [['1340000.50', '1,340,000.'], ['2500.5', '2,500.'], ['٢٥٠٠٫٥', '2,500٫']]) {
    await money.fill('');
    await money.pressSequentially(keys);
    if (await money.inputValue() !== shown) throw new Error(`${state}: typing ${keys} gave ${await money.inputValue()}, expected ${shown}`);
    if (!(await moneyField.textContent()).includes('المبلغ بالريال دون كسور')) throw new Error(`${state}: typing ${keys} shows no whole-riyals hint`);
  }
  await money.press('Backspace');
  if ((await moneyField.textContent()).includes('المبلغ بالريال دون كسور')) throw new Error(`${state}: the whole-riyals hint stayed after the mark was deleted`);
  await money.fill('٢٥٠٠٠٠٠');
  if (await money.inputValue() !== '2,500,000') throw new Error(`${state}: money did not group Arabic-Indic input`);
  await page.getByText('مليونان وخمسمائة ألف ريال', { exact: true }).waitFor({ state: 'visible' });
  const cash = page.getByRole('radio', { name: /كاش/ });
  await cash.click();
  if (await cash.getAttribute('aria-checked') !== 'true') throw new Error(`${state}: ChoiceCards did not select`);
  const reminder = page.getByRole('switch', { name: 'تذكير بالموعد', exact: true });
  const before = await reminder.getAttribute('aria-checked');
  await reminder.click();
  if (await reminder.getAttribute('aria-checked') === before) throw new Error(`${state}: Switch did not toggle`);

  await page.reload({ waitUntil: 'networkidle' });
  if (await page.getByRole('textbox', { name: 'اسم العميل', exact: true }).inputValue() !== 'مسودة سارة') throw new Error(`${state}: draft name did not restore`);
  if (await page.getByRole('textbox', { name: 'رقم الجوال', exact: true }).inputValue() !== '050 000 1234') throw new Error(`${state}: draft phone did not restore`);
  if (state === 'phone-form') {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const covered = await page.evaluate(() => {
      const tick = document.querySelector('.standard-tick').getBoundingClientRect();
      const action = document.querySelector('.design-standard-page__action').getBoundingClientRect();
      return tick.bottom > action.top;
    });
    if (covered) throw new Error('phone-form: the last control is under the fixed save bar');
  }
  // The reminder switch sits beside its own label and is never level with the tick (UI-B3-15).
  const settings = await page.locator('.design-standard-inline-settings').first().evaluate((group) => {
    const box = (selector) => group.querySelector(selector).getBoundingClientRect();
    const label = box('.standard-switch__copy label');
    const control = box('.standard-switch__control');
    const tick = box('.standard-tick');
    const gap = Math.max(control.left - label.right, label.left - control.right, 0);
    return { gap, level: tick.top < control.bottom && tick.bottom > control.top };
  });
  if (settings.gap > (state === 'phone-form' ? 240 : 160) || settings.level) throw new Error(`${state}: the reminder switch is not beside its label ${JSON.stringify(settings)}`);
  const position = await page.locator('.design-standard-page__action').evaluate((element) => getComputedStyle(element).position);
  if (position !== (state === 'phone-form' ? 'fixed' : 'static')) throw new Error(`${state}: save action position is ${position}`);
  const save = page.getByRole('button', { name: 'حفظ العميل', exact: true });
  await save.click();
  await page.waitForFunction(() => document.querySelector('.design-standard-page__action button')?.getAttribute('data-result') === 'saved');
  console.log(`ok ${state}: save-time errors and focus, blur errors, phone/money input with caret and decimals, choices, switch beside its label (${Math.round(settings.gap)}px), draft restore, uncovered last control and one save action`);
}

/** The standard PdfView: one page drawn on canvas, no spinner, 44 px controls on a phone and a working zoom (P9.4, S2, B3.2). */
async function checkPdfView(page, dialog, state) {
  const reader = dialog.locator('[data-pdf-reader] .standard-pdf');
  const sawSpinner = await page.evaluate(() => new Promise((resolve) => {
    // Watch while it opens, since a spinner would show only until the page is drawn.
    let seen = false;
    const look = () => { if (document.querySelector('[data-pdf-reader] .animate-spin, [data-pdf-reader] [class*="spinner"]')) seen = true; };
    const observer = new MutationObserver(look);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    look();
    const done = () => { observer.disconnect(); resolve(seen); };
    const wait = () => (document.querySelector('[data-pdf-reader] .standard-pdf__page[data-drawn]') ? done() : setTimeout(wait, 50));
    setTimeout(() => { observer.disconnect(); resolve(seen); }, 10000);
    wait();
  }));
  if (sawSpinner) throw new Error(`${state}: the PDF shows a spinner while it opens`);
  await reader.locator('.standard-pdf__page[data-drawn] canvas').first().waitFor({ state: 'attached', timeout: 2000 });
  if (await dialog.locator('iframe').count()) throw new Error(`${state}: the PDF opened in an iframe instead of the standard reader`);
  if (await reader.locator('.standard-state--failed').count()) throw new Error(`${state}: the PDF reader shows its failed state`);
  const drawn = await reader.locator('.standard-pdf__page[data-drawn] canvas').first().evaluate((canvas) => {
    const context = canvas.getContext('2d');
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let ink = 0;
    for (let index = 0; index < data.length; index += 4) if (data[index + 3] > 0 && (data[index] < 200 || data[index + 1] < 200 || data[index + 2] < 200)) ink += 1;
    const box = canvas.getBoundingClientRect();
    const reader = canvas.closest('[data-pdf-reader]').getBoundingClientRect();
    return { width: canvas.width, ink, cssWidth: box.width, direction: getComputedStyle(canvas).direction, readerHeight: reader.height, viewport: window.innerHeight };
  });
  if (!drawn.width || drawn.ink < 50) throw new Error(`${state}: the PDF page did not draw ${JSON.stringify(drawn)}`);
  // Canvas text follows the element's direction; right to left would push the PDF's letters apart.
  if (drawn.direction !== 'ltr') throw new Error(`${state}: the PDF page is drawn ${drawn.direction}`);
  if (state === 'phone' && drawn.readerHeight < drawn.viewport * 0.6) throw new Error(`${state}: the PDF reader fills only ${drawn.readerHeight}px of ${drawn.viewport}px`);
  const minimum = state === 'phone' ? 44 : 40;
  const controls = await dialog.locator('button').evaluateAll((elements) => elements.map((element) => {
    const box = element.getBoundingClientRect();
    return { label: element.getAttribute('aria-label') || element.textContent.trim(), width: box.width, height: box.height };
  }).filter((control) => control.width && control.height));
  const small = controls.filter((control) => control.height < minimum || (state === 'phone' && control.width < 44));
  if (small.length) throw new Error(`${state}: PDF preview tap-size ${small.map((control) => `${control.label} ${control.width}x${control.height}`).join(', ')}`);
  const toolbar = await reader.locator('.standard-pdf__toolbar').textContent();
  if (!toolbar.includes('صفحة 1 من 1') || !toolbar.includes('100%')) throw new Error(`${state}: the PDF toolbar reads "${toolbar}"`);
  await reader.getByRole('button', { name: 'تكبير', exact: true }).click();
  await reader.locator('.standard-pdf__toolbar', { hasText: '125%' }).waitFor({ state: 'visible' });
  await reader.getByRole('button', { name: 'تصغير', exact: true }).click();
  await reader.locator('.standard-pdf__toolbar', { hasText: '100%' }).waitFor({ state: 'visible' });
  const sideways = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) > window.innerWidth);
  if (sideways) throw new Error(`${state}: the PDF preview makes the page scroll sideways`);
  console.log(`ok ${state} PDF: one page drawn on canvas (${Math.round(drawn.cssWidth)}px), no spinner, ${controls.length} controls at least ${minimum}px, page count and zoom`);
}

async function checkFilesSection(page, state) {
  const section = page.locator('section[aria-labelledby="standard-files"]');
  const checklist = section.locator('.standard-files-checklist');
  if (!(await checklist.textContent()).includes('ناقص 2 من 4')) throw new Error(`${state}: files checklist summary is missing`);
  if (await checklist.locator('[data-state="missing"]').count() !== 2) throw new Error(`${state}: checklist does not show two missing papers`);
  await section.getByLabel('إضافة كشف حساب 3 أشهر', { exact: true }).setInputFiles({ name: 'statement.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  await checklist.locator('[role="progressbar"]').first().waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.querySelector('.standard-files-checklist')?.textContent?.includes('ناقص 1 من 4'));

  const adder = section.locator('.standard-file-adder');
  if (state === 'phone') {
    const choices = adder.locator('.standard-file-adder__choice');
    if (await choices.count() !== 3) throw new Error('phone FileAdder does not offer three choices');
    if (await adder.locator('input[capture="environment"][accept="image/*"]').count() !== 1) throw new Error('phone FileAdder camera input is wrong');
    for (const box of await choices.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height))) {
      if (box < 44) throw new Error(`phone FileAdder choice is ${box}px tall`);
    }
  } else {
    if (await adder.locator('.standard-file-adder__drop').count() !== 1) throw new Error('computer FileAdder has no drop area');
    await adder.locator('input[type="file"]').setInputFiles({ name: 'letter.png', mimeType: 'image/png', buffer: Buffer.from('png') });
    await section.getByRole('button', { name: 'عرض letter.png', exact: true }).waitFor({ state: 'visible', timeout: 4000 });
  }

  const paperFiles = checklist.getByRole('list', { name: 'ملفات كشف حساب 3 أشهر', exact: true });
  if (!(await checklist.textContent()).includes('ملفان')) throw new Error(`${state}: the paper's file count is missing`);
  const paperFailed = paperFiles.locator('.standard-file-row--failed');
  if (await paperFailed.count() !== 1) throw new Error(`${state}: the checklist does not keep the paper's failed file`);
  if (!(await paperFailed.textContent()).includes('لم يُرفع. الملف ما زال هنا.')) throw new Error(`${state}: the paper's failed file does not say it is kept`);
  await paperFailed.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click();
  await paperFiles.getByRole('button', { name: 'عرض كشف الحساب صفحة 2.jpg', exact: true }).waitFor({ state: 'visible', timeout: 4000 });
  // A wrong page of a paper that takes several files can be removed, with undo.
  await paperFiles.getByRole('button', { name: 'إزالة كشف الحساب صفحة 2.jpg', exact: true }).click();
  const paperUndo = page.locator('.standard-undo-bar');
  await paperUndo.waitFor({ state: 'visible' });
  if (!(await paperUndo.textContent()).includes('أزلنا كشف الحساب صفحة 2.jpg')) throw new Error(`${state}: removing a paper's file did not offer undo`);
  await paperUndo.getByRole('button', { name: 'تراجع', exact: true }).click();
  await paperFiles.getByRole('button', { name: 'عرض كشف الحساب صفحة 2.jpg', exact: true }).waitFor({ state: 'visible' });
  if (await checklist.getByRole('button', { name: 'إزالة الهوية.jpg', exact: true }).count()) throw new Error(`${state}: a one-file paper offers removal instead of replacing`);
  await checklist.getByRole('button', { name: 'عرض الهوية.jpg', exact: true }).click();
  const paperPreview = page.getByRole('dialog', { name: 'الهوية.jpg', exact: true });
  await paperPreview.waitFor({ state: 'visible' });
  await paperPreview.getByRole('button', { name: 'إغلاق', exact: true }).click();
  await paperPreview.waitFor({ state: 'detached' });

  const others = section.getByRole('list', { name: 'ملفات سارة', exact: true });
  const failed = others.locator('.standard-file-row--failed');
  if (await failed.count() !== 1) throw new Error(`${state}: the failed file is not kept in the list`);
  await failed.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click();
  await others.locator('[role="progressbar"]').first().waitFor({ state: 'visible' });
  await others.getByRole('button', { name: 'عرض إيصال العربون.jpg', exact: true }).waitFor({ state: 'visible', timeout: 4000 });
  if (await others.getByRole('button', { name: 'عرض عقد الحجز.docx', exact: true }).count()) throw new Error(`${state}: a file with no link can be opened`);

  await others.getByRole('button', { name: 'عرض عرض سعر B-204.pdf', exact: true }).click();
  const pdf = page.getByRole('dialog', { name: 'عرض سعر B-204.pdf', exact: true });
  await pdf.waitFor({ state: 'visible' });
  await checkPdfView(page, pdf, state);
  await pdf.getByRole('button', { name: 'إغلاق', exact: true }).click();
  await pdf.waitFor({ state: 'detached' });

  await others.getByRole('button', { name: 'إزالة مخطط B-204.svg', exact: true }).click();
  const undoBar = page.locator('.standard-undo-bar');
  await undoBar.waitFor({ state: 'visible' });
  if (!(await undoBar.textContent()).includes('أزلنا مخطط B-204.svg')) throw new Error(`${state}: removing a file did not offer undo`);
  await undoBar.getByRole('button', { name: 'تراجع', exact: true }).click();
  await others.getByRole('button', { name: 'عرض مخطط B-204.svg', exact: true }).waitFor({ state: 'visible' });

  const url = page.url();
  await section.getByRole('button', { name: 'عرض مخطط B-204.svg', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'مخطط B-204.svg', exact: true });
  await preview.waitFor({ state: 'visible' });
  if (!await preview.locator('img').isVisible()) throw new Error(`${state}: image preview is not shown`);
  if (!await preview.getByRole('button', { name: 'تنزيل', exact: true }).isVisible()) throw new Error(`${state}: preview has no download`);
  if (page.url() !== url) throw new Error(`${state}: opening a file left the page`);
  await preview.getByRole('button', { name: 'إغلاق', exact: true }).click();
  await preview.waitFor({ state: 'detached' });
  console.log(`ok ${state} files: checklist summary, per-paper add, the paper's files with count, retry and preview, ${state === 'phone' ? 'three phone choices' : 'drop area and button'}, progress, retry, no-link files not openable, PDF in the in-app reader, preview over the page and undoable removal`);
}

/** On a phone a paper's files sit under its header at the full width, names are never cut off, and add stays on top (A4). */
async function checkPaperRows(page, state) {
  const rows = await page.locator('.standard-files-checklist__row').evaluateAll((elements) => elements.flatMap((row) => {
    if (!row.offsetParent) return [];
    const files = row.querySelector('.standard-files-checklist__files');
    const add = row.querySelector('.standard-files-checklist__add');
    const text = row.querySelector('.standard-files-checklist__text');
    const box = row.getBoundingClientRect();
    return [{
      label: row.querySelector('.standard-files-checklist__name')?.textContent,
      rowWidth: box.width,
      filesWidth: files ? files.getBoundingClientRect().width : null,
      filesTop: files ? files.getBoundingClientRect().top : null,
      headerBottom: Math.max(text.getBoundingClientRect().bottom, add ? add.getBoundingClientRect().bottom : 0),
      addTop: add ? add.getBoundingClientRect().top : null,
    }];
  }));
  for (const row of rows) {
    if (row.filesWidth === null) continue;
    if (row.filesWidth + 1 < row.rowWidth) throw new Error(`${state}: ${row.label}'s files are ${row.filesWidth}px wide in a ${row.rowWidth}px row`);
    if (row.filesTop + 1 < row.headerBottom) throw new Error(`${state}: ${row.label}'s files sit beside its header instead of under it`);
  }
  const cut = await page.locator('.standard-file-row__name').evaluateAll((elements) => elements
    .filter((element) => element.offsetParent && element.scrollWidth > element.clientWidth)
    .map((element) => `${element.textContent} ${element.scrollWidth}/${element.clientWidth}`));
  if (cut.length) throw new Error(`${state}: file names are cut off: ${cut.join(', ')}`);
  return rows.length;
}

const FRAME_STATES = ['phone-home', 'computer-home', 'phone-record', 'computer-record'];

function frameState(state) {
  const [base, query = ''] = state.split('&');
  const status = new URLSearchParams(query).get('status') || 'ready';
  return FRAME_STATES.includes(base) ? { base, status, phone: base.startsWith('phone') } : null;
}

function expectedMainButtons(state) {
  const frame = frameState(state);
  if (!frame) return 1;
  if (['loading', 'failed'].includes(frame.status)) return 0;
  // The record's no-access state has no request service, so it offers no button (S4 without a service).
  if (frame.status === 'no-access' && frame.base.endsWith('-record')) return 0;
  return 1;
}

async function checkFrame(page, state) {
  const { base, phone } = frameState(state);
  const root = page.locator('.standard-frame');
  if (await root.getAttribute('dir') !== 'rtl') throw new Error(`${state}: frame is not right to left`);
  if (await page.locator('h1').count() !== 1) throw new Error(`${state}: expected one h1`);
  if (phone) {
    const top = await page.locator('.standard-phone-top').evaluate((element) => element.getBoundingClientRect().height);
    if (top !== 56) throw new Error(`${state}: phone top bar is ${top}px`);
    const padding = await page.locator('.standard-frame__main').evaluate((element) => getComputedStyle(element).paddingInlineStart);
    if (padding !== '16px') throw new Error(`${state}: phone side padding is ${padding}`);
    if (await page.locator('.standard-side-menu').count()) throw new Error(`${state}: phone shows the side menu`);
    const bar = base === 'phone-record' ? page.locator('.standard-contact-bar--bar') : page.locator('.standard-phone-menu');
    if (!await bar.isVisible()) throw new Error(`${state}: phone bottom bar is missing`);
    if (base === 'phone-record') {
      if (await page.locator('.standard-phone-menu').count()) throw new Error('phone-record shows the menu as well as the contact bar');
      const labels = await bar.locator('.standard-contact-bar__label').allTextContents();
      if (labels.join('،') !== 'اتصال،واتساب،موعد،النشاط،الملف') throw new Error(`phone-record contact bar is ${labels.join('،')}`);
    } else {
      const items = await bar.locator('a').count();
      if (items > 5 || await bar.locator('[aria-current="page"]').count() !== 1) throw new Error(`${state}: phone menu has ${items} items or no current item`);
    }
    const main = page.locator('button[data-tone="main"]:visible').first();
    if (await main.count()) {
      await main.scrollIntoViewIfNeeded();
      const covered = await main.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return !hit || !element.contains(hit);
      });
      if (covered) throw new Error(`${state}: the main button is covered`);
    }
  } else {
    const menu = await page.locator('.standard-side-menu').evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { width: rect.width, right: rect.right, background: getComputedStyle(element).backgroundColor, viewport: document.documentElement.clientWidth };
    });
    if (menu.width !== 240 || Math.abs(menu.right - menu.viewport) > 1 || menu.background !== 'rgb(255, 255, 255)') {
      throw new Error(`${state}: side menu ${JSON.stringify(menu)}`);
    }
    const current = page.locator('.standard-side-menu [aria-current="page"]');
    if (await current.count() !== 1 || await current.evaluate((element) => getComputedStyle(element).backgroundColor) !== 'rgb(232, 217, 192)') {
      throw new Error(`${state}: current workspace is not marked in sand`);
    }
    const sizes = await page.evaluate(() => ({
      crumb: getComputedStyle(document.querySelector('.standard-page-top__breadcrumb ol')).fontSize,
      title: getComputedStyle(document.querySelector('h1')).fontSize,
      padding: getComputedStyle(document.querySelector('.standard-frame__main')).padding,
    }));
    if (sizes.crumb !== '14px' || sizes.title !== '28px' || !sizes.padding.startsWith('24px 32px')) throw new Error(`${state}: page top ${JSON.stringify(sizes)}`);
    if (await page.locator('.standard-phone-top, .standard-phone-menu').count()) throw new Error(`${state}: computer shows phone bars`);
  }
}

async function checkScreenStatus(page, state) {
  const { base, status } = frameState(state);
  const record = base.endsWith('-record');
  if (status === 'loading') {
    const region = page.locator('.standard-loading');
    if (await region.getAttribute('aria-busy') !== 'true') throw new Error(`${state}: loading region is not busy`);
    await page.locator(record ? '.standard-loading__record-body' : '.standard-loading__list').waitFor({ state: 'visible' });
    // The identity and stage are already on the record page, so the loading shapes must not draw them again (S2).
    if (record && await page.locator('.standard-loading__avatar, .standard-loading__stage').count()) throw new Error(`${state}: loading draws a second identity or stage`);
    if (await page.locator('.standard-button__spinner, [class*="spinner"]').count()) throw new Error(`${state}: loading shows a spinner`);
  } else if (status === 'empty') {
    const main = page.locator('button[data-tone="main"]:visible');
    if (!(await main.textContent()).includes(record ? 'اتصل الآن' : 'إضافة عميل')) throw new Error(`${state}: empty state's first action is not the main button`);
    if (!await page.locator('.standard-state--empty svg[aria-hidden="true"]').count()) throw new Error(`${state}: empty state has no icon`);
  } else if (status === 'failed') {
    await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click();
    await page.locator(record ? '#record-next' : '.design-standard-today__counters').waitFor({ state: 'visible' });
  } else if (status === 'no-access') {
    const text = await page.locator('.standard-state--no-access').textContent();
    if (record) {
      if (!text.includes('يمنحك الوصول مدير مساحة العمل من إعدادات الأدوار')) throw new Error(`${state}: no-access does not give the general line`);
      if (await page.locator('.standard-state--no-access button').count()) throw new Error(`${state}: no-access offers a request with no service`);
    } else {
      if (!text.includes('يمنحك الوصول: ماجد (المدير)')) throw new Error(`${state}: no-access does not say who gives access`);
      await page.getByRole('button', { name: 'اطلب الوصول', exact: true }).click();
      await page.getByText('أرسلنا طلبك إلى ماجد (المدير).', { exact: true }).waitFor({ state: 'visible' });
    }
  }
  if (record) {
    const bar = base === 'phone-record' ? '.standard-contact-bar--bar' : '.standard-contact-bar--column';
    if (!await page.locator(bar).isVisible()) throw new Error(`${state}: the contact actions are gone in the ${status} state`);
  }
  console.log(`ok ${state}: ${status} state`);
}

async function checkHome(page, state) {
  const phone = state.startsWith('phone');
  const counters = page.locator('.design-standard-counter');
  if (await counters.count() > 4) throw new Error(`${state}: more than four counters`);
  if (!(await page.locator('.design-standard-today__item').first().getAttribute('class')).includes('--late')) throw new Error(`${state}: late items are not first`);
  const todayCount = await page.getByRole('button', { name: /مهام اليوم$/ }).locator('.design-standard-counter__number').textContent();
  const todayItems = await page.locator('section[aria-labelledby="today-rest"] .design-standard-today__item').count();
  if (Number(todayCount) !== todayItems) throw new Error(`${state}: the «مهام اليوم» counter says ${todayCount} but its section lists ${todayItems}`);
  if (!phone) {
    if (await page.locator('.standard-page-top__utilities .lucide-bell').count() !== 1) throw new Error(`${state}: the alerts bell is not in the page top`);
    if (!await page.locator('.standard-side-menu__foot').getByRole('link', { name: 'الإعدادات', exact: true }).isVisible()) throw new Error(`${state}: settings are not at the side menu's foot`);
    await page.getByRole('button', { name: /بانتظار الرد$/ }).click();
    const target = await page.evaluate(() => Math.min(150, document.documentElement.scrollHeight - window.innerHeight));
    await page.evaluate((y) => window.scrollTo(0, y), target);
    await page.waitForFunction((y) => window.history.state?.standardScrollY === y, target);
    await page.locator('.design-standard-today__name').first().click();
    await page.locator('.standard-contact-bar--column').waitFor({ state: 'visible' });
    const crumbs = await page.locator('.standard-page-top__breadcrumb li:not(.standard-page-top__separator)').allTextContents();
    if (crumbs.join(' · ') !== 'اليوم · سارة القحطاني') throw new Error(`${state}: record breadcrumb is ${crumbs.join(' · ')}`);
    await page.locator('.standard-page-top__breadcrumb').getByRole('link', { name: 'اليوم', exact: true }).click();
    await page.locator('.design-standard-today__counters').waitFor({ state: 'visible' });
    if (await page.getByRole('button', { name: /بانتظار الرد$/ }).getAttribute('aria-pressed') !== 'true') throw new Error(`${state}: the breadcrumb lost the chosen counter`);
    await page.waitForFunction((y) => Math.abs(window.scrollY - y) <= 1, target);
    console.log(`ok ${state}: L6 counters named after their sections, late first, bell and settings in the frame, and the breadcrumb back keeps the filter and scroll (F5)`);
    return;
  }
  if (await page.locator('.standard-phone-top .lucide-bell').count() !== 1) throw new Error(`${state}: the alerts action is not a bell`);
  const more = page.locator('.standard-phone-menu').getByRole('button', { name: 'المزيد', exact: true });
  await more.click();
  const sheet = page.getByRole('dialog', { name: 'المزيد', exact: true });
  await sheet.waitFor({ state: 'visible' });
  for (const name of ['المبيعات', 'التسويق', 'المشاريع', 'القانونية', 'الإعدادات']) {
    if (!await sheet.getByRole('link', { name, exact: true }).isVisible()) throw new Error(`${state}: «المزيد» does not list ${name}`);
  }
  if (!await sheet.getByRole('button', { name: 'تسجيل الخروج', exact: true }).isVisible()) throw new Error(`${state}: «المزيد» has no account section`);
  await sheet.getByRole('button', { name: 'إغلاق', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: /متأخر$/ }).click();
  await page.evaluate(() => window.scrollTo(0, 240));
  await page.waitForFunction(() => window.history.state?.standardScrollY === 240);
  await page.getByRole('link', { name: 'سارة القحطاني', exact: true }).click();
  await page.locator('.standard-contact-bar--bar').waitFor({ state: 'visible' });
  if (!page.url().includes('state=phone-record')) throw new Error('phone-home: the record did not open');
  await page.getByRole('button', { name: 'رجوع إلى اليوم', exact: true }).click();
  await page.locator('.standard-phone-menu').waitFor({ state: 'visible' });
  if (await page.getByRole('button', { name: /متأخر$/ }).getAttribute('aria-pressed') !== 'true') throw new Error('phone-home: back lost the chosen counter');
  await page.waitForFunction(() => Math.abs(window.scrollY - 240) <= 1);
  console.log(`ok ${state}: L6 counters named after their sections, late first, bell, «المزيد» with the rest and the account, and back keeps the filter and scroll (F5)`);
}

async function checkRecord(page, state) {
  const phone = state.startsWith('phone');
  const order = await page.evaluate(() => [...document.querySelectorAll('.design-standard-record__main h2, .design-standard-record:not(.design-standard-record--computer) section h2, .design-standard-record > section h1')]
    .map((element) => element.textContent.trim()));
  const next = order.findIndex((text) => text === 'اتصل بها لحجز موعد زيارة');
  const wants = order.findIndex((text) => text === 'تبحث عن');
  const sent = order.findIndex((text) => text.startsWith('خيارات أرسلناها'));
  if (next < 0 || wants !== next + 1 || sent !== wants + 1) throw new Error(`${state}: record sections are out of L2 order: ${order.join(' | ')}`);
  if (!await page.getByRole('link', { name: 'الملف الكامل', exact: true }).isVisible()) throw new Error(`${state}: full record link is missing`);
  if (!phone) {
    if (!await page.locator('.standard-contact-bar--column').isVisible()) throw new Error('computer-record: contact actions are not in the side column');
    console.log(`ok ${state}: L2 order, contact actions and activity in the side column`);
    return;
  }
  await page.getByRole('button', { name: 'لم ترد', exact: true }).click();
  const undo = page.locator('.standard-undo-bar');
  await undo.waitFor({ state: 'visible' });
  const gap = await page.evaluate(() => {
    const bar = document.querySelector('.standard-undo-bar').getBoundingClientRect();
    const contact = document.querySelector('.standard-contact-bar--bar').getBoundingClientRect();
    return contact.top - bar.bottom;
  });
  if (gap < 0) throw new Error(`phone-record: the undo bar covers the contact bar by ${-gap}px`);
  await undo.getByRole('button', { name: 'تراجع', exact: true }).click();
  await undo.waitFor({ state: 'detached' });
  console.log(`ok ${state}: L2 order, contact bar in place of the menu, undo bar above it`);
}

/** The checks every rendered state passes, once nothing moves: one main button, tap sizes, no sideways scroll and contrast. */
async function checkBasics(page, state, width, expectedMain) {
  await settle(page, state);
  const mainButtons = page.locator('button[data-tone="main"]:visible');
  const mainCount = await mainButtons.count();
  if (mainCount !== expectedMain) throw new Error(`${state}: one-main-button found ${mainCount}, expected ${expectedMain}`);

  const controls = await page.locator('button, a[href], label:has(> input[type="file"])').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    const label = element.getAttribute('aria-label') || element.textContent?.trim() || element.tagName;
    return [{ label, width: rect.width, height: rect.height }];
  }));
  // A phone is any width under 768 (390 by default; DESIGN_PHONE_WIDTH tries 360 on the clients list).
  const phoneWidth = width < 768;
  const tapFailures = controls.filter((control) => control.width < (phoneWidth ? 44 : 0)
    || control.height < (phoneWidth ? 44 : 40));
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
  return { controls, overflow, contrast };
}

async function checkState(page, state, width, height, url) {
  await page.setViewportSize({ width, height });
  await page.goto(`${url}?state=${state}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);

  if (frameState(state)?.status === 'loading') await page.locator('.standard-loading[data-shown]').waitFor({ state: 'attached' });
  const expectedMain = expectedMainButtons(state);
  const { controls, overflow, contrast } = await checkBasics(page, state, width, expectedMain);

  if (width === 390 && await page.locator('.standard-files-checklist').count()) {
    const papers = await checkPaperRows(page, state);
    console.log(`ok ${state}: ${papers} paper rows with their files under the header and no file name cut off`);
  }

  const originalState = ['phone', 'computer', 'undo', 'phone-overlay', 'computer-overlay'].includes(state);
  if (originalState) await checkButtonStates(page, state);
  if (state === 'phone') {
    await checkPhoneSearchPicker(page);
    await checkBatch3Pieces(page, state);
  }
  if (state === 'computer') {
    await checkAutomaticSave(page);
    await checkFailureAndFocus(page);
    await checkPickerFlows(page);
    await checkBatch3Pieces(page, state);
  }
  if (state === 'undo') await checkUndo(page);
  if (state === 'phone-overlay' || state === 'computer-overlay') await checkOverlay(page, state);
  if (state === 'phone-list' || state === 'computer-list') await checkListPage(page, state);
  if (state === 'phone-form' || state === 'computer-form') await checkFormPage(page, state);
  if (state === 'phone' || state === 'computer') await checkFilesSection(page, state);
  const frame = frameState(state);
  if (frame) {
    await checkFrame(page, state);
    if (frame.status !== 'ready') await checkScreenStatus(page, state);
    else if (frame.base.endsWith('-home')) await checkHome(page, state);
    else await checkRecord(page, state);
  }
  console.log(`ok ${state}: one-main-button (${expectedMain}), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked} text nodes)`);
}

// ---- Phase 2 screens: the real Sales clients list (MyClientsPage) on sample data -------------------------------
const screensPath = '/design-standard-screens-preview.html';
const CLIENT_STATUSES = { loading: 0, empty: 1, failed: 0, 'no-access': 0 };
// DESIGN_PHONE_WIDTH tries a narrower phone (e.g. 360) for the clients list; DESIGN_CPU_THROTTLE slows it (openSteadyPage).
// Read when the clients check runs, not when this file loads: other rendered scripts import it and read the same
// variable with their own limits (FF-RV-1).
function clientsPhoneWidth() {
  const width = Number(process.env.DESIGN_PHONE_WIDTH || 390);
  if (!Number.isInteger(width) || width < 320 || width > 480) {
    throw new Error(`DESIGN_PHONE_WIDTH must be a phone width from 320 to 480 for the clients list, not ${JSON.stringify(process.env.DESIGN_PHONE_WIDTH)}`);
  }
  return width;
}
/**
 * fix-filter (owner, 2026-11-16: "the how it matches field" was confusing): the «المزيد من التصفية» sheet has no
 * per-field matching method, no operator list and no AND / OR control, in either language.
 */
const OLD_SHEET_WORDS = [
  'طريقة المطابقة', 'How it matches', 'العلاقة بين التفضيلات', 'Match preferences', 'إظهار العملاء المطابقين', 'Show clients matching',
  'يشمل أياً', 'Includes any', 'يشمل الكل', 'Includes all', 'لا يشمل', 'Excludes', 'بدون قيمة', 'Has no value', 'له قيمة', 'Has a value',
];

/** The sheet: none of the old matching controls, every picker says "choose" once, and phone controls are 44 px. */
async function checkSimpleSheet(sheet, label, lang, phone) {
  const text = await sheet.textContent();
  const old = OLD_SHEET_WORDS.filter((word) => text.includes(word));
  if (old.length) throw new Error(`${label}: the sheet still shows the matching controls: ${old.join(', ')}`);
  if (/\((أو|و|ليس)\)/.test(text)) throw new Error(`${label}: the sheet still shows bracketed logic words`);
  const named = await sheet.getByRole('button', { name: /طريقة المطابقة|How it matches/ }).count()
    + await sheet.getByRole('radio', { name: /^(يشمل أياً|لا يشمل|Includes any|Excludes)$/ }).count();
  if (named) throw new Error(`${label}: the sheet has a matching-method control`);
  const pickers = await sheet.locator('[data-picker-trigger]').evaluateAll((triggers) => triggers.map((trigger) => ({
    label: trigger.querySelector('.standard-picker-trigger__label')?.textContent ?? '',
    value: trigger.querySelector('.standard-picker-trigger__value')?.textContent ?? '',
  })));
  // FF-UI-1: each field says its name once — its heading — and never again on screen (a picker's own label is hidden).
  const repeated = await sheet.locator('section').evaluateAll((sections) => sections.flatMap((section) => {
    const title = section.querySelector(':scope > h3')?.textContent?.trim();
    if (!title) return [];
    const shown = [...section.querySelectorAll('*')].filter((element) => {
      if (element.textContent?.trim() !== title || [...element.children].some((child) => child.textContent?.trim() === title)) return false;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 2 && rect.height > 2 && style.visibility !== 'hidden' && style.display !== 'none';
    });
    return shown.length > 1 ? [`${title} ×${shown.length}`] : [];
  }));
  if (repeated.length) throw new Error(`${label}: a field's name shows more than once: ${repeated.join(', ')}`);
  const choose = lang === 'ar' ? /^اختر/ : /^Choose/i;
  const twice = pickers.filter((picker) => choose.test(picker.value.trim()));
  if (twice.length) throw new Error(`${label}: a picker says "choose" twice: ${twice.map((picker) => `${picker.label} / ${picker.value}`).join('; ')}`);
  if (!pickers.length) throw new Error(`${label}: the sheet has no search picker to check (the status field has more than 7 values)`);
  const any = lang === 'ar' ? 'الكل' : 'Any';
  if (!pickers.some((picker) => picker.value.trim() === any)) throw new Error(`${label}: no empty picker reads «${any}»: ${pickers.map((picker) => picker.value).join(', ')}`);
  if (phone) {
    const small = await sheet.locator('button').evaluateAll((buttons) => buttons.flatMap((button) => {
      const rect = button.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return [];
      return rect.width < 44 || rect.height < 44 ? [`${button.getAttribute('aria-label') || button.textContent.trim()} ${Math.round(rect.width)}x${Math.round(rect.height)}`] : [];
    }));
    if (small.length) throw new Error(`${label}: sheet controls under 44 px: ${small.slice(0, 6).join(', ')}`);
  }
  return pickers.length;
}

/**
 * fix-filter: an older saved view or link that excludes a value and says "any one condition is enough" still applies,
 * and both show as plain removable chips — on the list and in the sheet. Removing them in the sheet clears the URL.
 */
async function checkClientsLegacy(page, origin, width, height, lang) {
  const phone = width < 768;
  const ar = lang === 'ar';
  const label = `clients-${width}-${lang}-older-link`;
  const unitType = ar ? 'نوع الوحدة المفضل' : 'Preferred unit type';
  const villa = ar ? 'فيلا' : 'Villa';
  const stage = encodeURIComponent(`any:${encodeURIComponent('حجز')}`);
  const status = encodeURIComponent(`any:${encodeURIComponent('جديد')}`);
  const exclude = encodeURIComponent(`none:${encodeURIComponent('فيلا')}`);
  const results = async () => Number((await page.locator('.standard-list-controls__count').textContent()).match(/\d+/)?.[0]);
  const more = ar ? 'المزيد من التصفية' : 'More filters';
  const statusName = ar ? 'الحالة' : 'Status';

  // FF-UI-2: under an older condition a picker offers to replace it, never «الكل» / "Any".
  await openClients(page, origin, width, height, `?role=agent${ar ? '' : '&lang=en'}&clients-x-status=not_empty%3A`);
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: more, exact: true }).click();
  const olderSheet = page.getByRole('dialog', { name: more, exact: true });
  await olderSheet.waitFor({ state: 'visible' });
  const statusField = olderSheet.getByRole('region', { name: statusName, exact: true });
  const anyValue = ar ? 'أي قيمة مسجلة' : 'Any value set';
  if (!await statusField.getByText(anyValue, { exact: true }).isVisible()) throw new Error(`${label}: the sheet does not name «${anyValue}» under ${statusName}`);
  const statusBox = (await statusField.locator('[data-picker-trigger] .standard-picker-trigger__value').textContent()).trim();
  const replace = ar ? 'استبدال بقيمة' : 'Replace with a value';
  if (statusBox !== replace) throw new Error(`${label}: under an older condition the ${statusName} box says «${statusBox}», not «${replace}»`);
  await page.keyboard.press('Escape');
  await olderSheet.waitFor({ state: 'detached' });

  await openClients(page, origin, width, height, `?role=agent${ar ? '' : '&lang=en'}&clients-x-stage=${stage}&clients-x-status=${status}`);
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  const allConditions = await results();
  await openClients(page, origin, width, height, `?role=agent${ar ? '' : '&lang=en'}&clients-x-stage=${stage}&clients-x-status=${status}&clients-x-unitType=${exclude}&clients-x-match=or`);
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  const anyOne = await results();
  // Nobody in the sample prefers a villa, so "not villa" OR the stage OR the status is everyone.
  if (!(anyOne > allConditions)) throw new Error(`${label}: the older "any one condition" was not applied (${anyOne} results, ${allConditions} with all)`);

  const notVilla = ar ? `${unitType}: ليس ${villa}` : `${unitType}: not ${villa}`;
  const anyNote = ar ? 'يكفي أن يطابق العميل شرطاً واحداً' : 'Matching any one condition is enough';
  const active = page.locator('.standard-list-controls__active');
  for (const chip of [notVilla, anyNote]) {
    if (!await active.getByText(chip, { exact: true }).isVisible()) throw new Error(`${label}: the list does not show «${chip}» as an active filter`);
    const remove = ar ? `إزالة تصفية ${chip}` : `Remove ${chip} filter`;
    if (!await active.getByRole('button', { name: remove, exact: true }).isVisible()) throw new Error(`${label}: «${chip}» has no ✕`);
  }
  await page.getByRole('button', { name: more, exact: true }).click();
  const sheet = page.getByRole('dialog', { name: more, exact: true });
  await sheet.waitFor({ state: 'visible' });
  const pickers = await checkSimpleSheet(sheet, label, lang, phone);
  const sheetChip = ar ? `ليس ${villa}` : `Not ${villa}`;
  const field = sheet.getByRole('region', { name: unitType, exact: true });
  if (!await field.getByText(sheetChip, { exact: true }).isVisible()) throw new Error(`${label}: the sheet does not name «${sheetChip}» under ${unitType}`);
  if (await field.locator('[aria-pressed="true"]').count()) throw new Error(`${label}: the sheet shows the excluded value as chosen`);
  if (!await sheet.getByText(anyNote, { exact: true }).isVisible()) throw new Error(`${label}: the sheet does not say «${anyNote}»`);
  if (!await sheet.getByRole('button', { name: ar ? 'مسح الكل' : 'Clear all', exact: true }).isVisible()) throw new Error(`${label}: the sheet has no «مسح الكل»`);
  await field.getByRole('button', { name: ar ? `إزالة ${sheetChip}` : `Remove ${sheetChip}`, exact: true }).click();
  await sheet.getByRole('button', { name: ar ? `إزالة ${anyNote}` : `Remove ${anyNote}`, exact: true }).click();
  await page.waitForFunction(() => {
    const params = new URLSearchParams(window.location.search);
    return !params.has('clients-x-unitType') && !params.has('clients-x-match');
  }, null, { timeout: 5000 }).catch(() => { throw new Error(`${label}: removing the older conditions did not clear them from the URL: ${page.url()}`); });
  const show = ar ? /^عرض النتائج \(\d+\)$/ : /^Show results \(\d+\)$/;
  const closing = (await sheet.getByRole('button', { name: show }).textContent()).match(/\d+/)?.[0];
  if (Number(closing) !== allConditions) throw new Error(`${label}: after removing them the sheet shows ${closing} results, not ${allConditions}`);
  await sheet.getByRole('button', { name: show }).click();
  await sheet.waitFor({ state: 'detached' });
  if (await active.getByText(notVilla, { exact: true }).count()) throw new Error(`${label}: «${notVilla}» is still on the list`);
  console.log(`ok ${label}: an older "not villa" and "any one condition" apply (${anyOne} vs ${allConditions}), show as chips with ✕ on the list and in the sheet, and clear from the URL; «استبدال بقيمة» under an older condition; each field named once; no matching method, ${pickers} picker(s) say "choose" once${phone ? ', sheet controls 44 px' : ''}`);
}

async function openClients(page, origin, width, height, query) {
  await page.setViewportSize({ width, height });
  await page.goto(`${origin}${screensPath}${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

async function checkClientsStatus(page, origin, width, height, status) {
  const label = `clients-${width}-${status}`;
  await openClients(page, origin, width, height, `?status=${status}`);
  if (status === 'loading') {
    await page.locator('.standard-loading[data-shown] .standard-loading__list').waitFor({ state: 'visible' });
    if (await page.locator('.standard-loading').getAttribute('aria-busy') !== 'true') throw new Error(`${label}: loading region is not busy`);
  } else if (status === 'empty') {
    await page.locator('.standard-state--empty').waitFor({ state: 'visible' });
    if (!(await page.locator('button[data-tone="main"]:visible').textContent()).includes('إضافة عميل')) throw new Error(`${label}: the empty state's first action is not «إضافة عميل»`);
  } else if (status === 'failed') {
    await page.locator('.standard-failure-banner').waitFor({ state: 'visible' });
    if (!await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).isVisible()) throw new Error(`${label}: failed state has no retry`);
  } else {
    await page.locator('.standard-state--no-access').waitFor({ state: 'visible' });
    if (!(await page.locator('.standard-state--no-access').textContent()).includes('يمنحك الوصول مدير مساحة العمل من إعدادات الأدوار')) throw new Error(`${label}: no-access does not give the general line`);
  }
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  const { controls, overflow, contrast } = await checkBasics(page, label, width, CLIENT_STATUSES[status]);
  console.log(`ok ${label}: ${status} state, one-main-button (${CLIENT_STATUSES[status]}), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked} text nodes)`);
}

async function checkClientsReady(page, origin, width, height, role) {
  const phone = width < 768;
  const label = `clients-${width}-${role}`;
  await openClients(page, origin, width, height, `?role=${role}`);
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"]').count()) throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  // P13.K2 (owner, 7 Dec 2026; Sales design move, 14 Dec): the header row, the views as key-figure boxes that filter,
  // search and the one filter row, then the list.
  const order = await page.evaluate(() => ['.standard-page-top h1', '.standard-key-figures', '.standard-list-controls__search', '.standard-list-controls__filters', '.standard-data-list']
    .map((selector) => document.querySelector(selector)?.getBoundingClientRect().top ?? -1));
  if (order.some((top) => top < 0) || order.some((top, index) => index > 0 && top < order[index - 1])) throw new Error(`${label}: P13.K2 order is wrong: ${order.join(', ')}`);
  if (!await page.locator('.standard-list-controls__quick').count() || await page.locator('.standard-list-controls__views').count()) throw new Error(`${label}: the views are not the boxes, or the chips left the filter row`);
  // P13.S3.4, S2.2: the «كل العملاء» box holds the count, pressed by default, and the title does not repeat it.
  const allBox = page.locator('.standard-key-figure', { hasText: 'كل العملاء' });
  if (await allBox.getAttribute('aria-pressed') !== 'true' || !/\d/.test(await allBox.locator('.standard-key-figure__value').textContent())) throw new Error(`${label}: the «كل العملاء» box is not pressed with its count`);
  if (await page.locator('.standard-page-top__count').count()) throw new Error(`${label}: the title repeats the count`);
  if (await page.locator('.standard-key-figure').count() !== 4) throw new Error(`${label}: P13.S3.1 expects four boxes, not ${await page.locator('.standard-key-figure').count()}`);
  // P13.S1.6: list or board is the compact switch in the header row on a computer; a phone has the list only.
  const layoutSwitch = await page.locator('.standard-page-top__views .standard-view-switch').count();
  if (phone ? layoutSwitch : layoutSwitch !== 1) throw new Error(`${label}: the list/board switch is ${phone ? 'shown on a phone' : 'not in the header row'}`);

  if (phone) {
    if (await page.locator('.standard-data-list__table').count() || !await page.locator('.standard-data-list__card').count()) throw new Error(`${label}: a phone must show cards, not a table`);
    const card = page.locator('.standard-data-list__card').first();
    if (!(await card.getAttribute('class')).includes('--late') || !(await card.locator('.standard-data-list__late-reason').textContent()).includes('متأخرة')) throw new Error(`${label}: the first card is not late with its reason`);
    // K4 / UI-1: nothing on a card is cut off or runs past its edge (the next step's date and time wrap at the dot).
    const cut = await page.locator('.standard-data-list__card').evaluateAll((cards) => cards.flatMap((card) => {
      const box = card.getBoundingClientRect();
      const name = card.querySelector('.standard-data-list__card-title')?.textContent ?? '';
      const blocks = [...card.querySelectorAll('.standard-data-list__card-title, .standard-data-list__card-number, .standard-data-list__card-fact strong, .standard-data-list__action')];
      const parts = [...card.querySelectorAll('.standard-data-list__card-fact strong *, .standard-data-list__card-number *, .standard-data-list__action *')];
      return [
        ...blocks.filter((element) => element.scrollWidth > element.clientWidth + 1),
        ...[...blocks, ...parts].filter((element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && (rect.left < box.left - 1 || rect.right > box.right + 1);
        }),
      ].map((element) => `${name}: «${element.textContent}»`);
    }));
    if (cut.length) throw new Error(`${label}: card text is cut off: ${[...new Set(cut)].slice(0, 5).join('; ')}`);
    const fact = (await page.locator('.standard-data-list__card').first().locator('.standard-data-list__card-fact strong').first().textContent()) ?? '';
    if (!/·\s*\d{1,2}:\d{2}\s*(ص|م)/.test(fact)) throw new Error(`${label}: the first card's next step lost its time: «${fact}»`);
    // P13.S9.4: a card is two lines, or three when two cannot hold its facts; its actions are on the client's page.
    if (await page.locator('.standard-data-list__card-actions').count()) throw new Error(`${label}: a card still has a row of buttons under it`);
    const tall = await page.locator('.standard-data-list__card-open').evaluateAll((opens) => opens.slice(0, 10).map((open) => {
      const lines = [...open.querySelectorAll('.standard-data-list__card-head, .standard-data-list__card-line')]
        .reduce((sum, part) => sum + Math.round(part.getBoundingClientRect().height / 24), 0);
      return { name: open.getAttribute('aria-label'), lines };
    }).filter((card) => card.lines > 3));
    if (tall.length) throw new Error(`${label}: P13.S9.4 cards over three lines: ${tall.map((card) => `${card.name} (${card.lines})`).join(', ')}`);
    const button = page.locator('.standard-frame__phone-action button[data-tone="main"]');
    const placement = await button.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return { bottom: rect.bottom, viewport: window.innerHeight, height: rect.height, covered: !hit || !element.contains(hit) };
    });
    if (placement.covered || placement.viewport - placement.bottom > 24 || placement.height < 48) throw new Error(`${label}: the bottom «إضافة عميل» is not a full bottom button: ${JSON.stringify(placement)}`);
    if (await page.locator('.standard-page-top__actions').count()) throw new Error(`${label}: the phone keeps the title-row button as well`);
  } else {
    if (!await page.locator('.standard-data-list__table').count() || await page.locator('.standard-data-list__card').count()) throw new Error(`${label}: a computer must show a table, not cards`);
    const first = page.locator('.standard-data-list__table tbody tr').first();
    if (!(await first.getAttribute('class'))?.includes('standard-data-list__row--late')) throw new Error(`${label}: late clients are not first`);
    const edge = await first.locator('td').first().evaluate((element) => getComputedStyle(element).borderInlineStartColor);
    if (edge !== 'rgb(142, 47, 34)') throw new Error(`${label}: the late edge is ${edge}`);
    if (!(await page.locator('.standard-data-list__table thead th').first().textContent()).includes('العميل')) throw new Error(`${label}: the identifying column is not first`);
    if (!(await page.locator('.standard-page-top__actions').textContent()).includes('إضافة عميل')) throw new Error(`${label}: «إضافة عميل» is not in the title row`);
    // K1, P13.S4.4: the actions column after the client's own cells: the next step and one menu per row.
    if (!(await page.locator('.standard-data-list__table thead th').last().textContent()).includes('إجراءات')) throw new Error(`${label}: the table has no actions column`);
    if (!await first.locator('a[href^="tel:"]').count()) throw new Error(`${label}: the late row has no call action`);
    if (await first.locator('.standard-actions-menu').count() !== 1) throw new Error(`${label}: the late row has no one menu for its other actions`);
    // P13.S5.1, S5.8: rows 56–64 px, the header 40–44 px, and each row shows it opens.
    const heights = await page.locator('.standard-data-list__table').evaluate((table) => ({
      head: Math.round(table.querySelector('thead tr').getBoundingClientRect().height),
      rows: [...table.querySelectorAll('tbody tr')].slice(0, 20).map((row) => Math.round(row.getBoundingClientRect().height)),
    }));
    const off = heights.rows.filter((height) => height < 56 || height > 64);
    if (off.length || heights.head < 40 || heights.head > 44) throw new Error(`${label}: P13.S5.1 rows ${off.join(', ') || 'ok'}, header ${heights.head} px`);
    if (await first.locator('.standard-data-list__cue').count() !== 1) throw new Error(`${label}: P13.S5.8 the row has no open chevron`);
    // P13.S5.2: how late is a tag in its own «التأخير» column; the header says it is lateness, so the tag says how long.
    const lateColumn = await page.locator('.standard-data-list__table thead th').evaluateAll((heads) => heads.findIndex((th) => th.textContent.trim() === 'التأخير'));
    if (lateColumn < 0) throw new Error(`${label}: P13.S5.2 no «التأخير» column`);
    const lateTag = (await first.locator('td').nth(lateColumn).locator('.standard-status-chip--danger').first().textContent()).trim();
    if (!/^\d+ (أيام|يوماً)$|^(يوم واحد|يومان)$/.test(lateTag)) throw new Error(`${label}: the late row's lateness tag reads «${lateTag}»`);
  }
  // A row's call button is named with the number it dials, as 050 000 1234 (the line under the name holds the stage's
  // status, the study's client column); a phone card leaves the number to the client's page (P13.S9.4).
  if (phone) {
    if (await page.locator('.standard-data-list__card bdi[dir="ltr"]').count()) throw new Error(`${label}: P13.S9.4 a card carries the phone number`);
  } else {
    const call = page.locator('.standard-data-list__table a[href^="tel:"]').first();
    const phoneText = (await call.getAttribute('aria-label')) ?? '';
    if (!/^اتصال 05\d \d{3} \d{4}$/.test(phoneText) || !/^tel:\+9665\d{8}$/.test((await call.getAttribute('href')) ?? '')) throw new Error(`${label}: a call reads «${phoneText}»`);
  }
  const mine = page.getByRole('button', { name: 'عملائي', exact: true });
  if (role === 'manager' ? !await mine.count() : await mine.count()) throw new Error(`${label}: the «عملائي» chip is ${role === 'manager' ? 'missing for the manager' : 'shown to a rep'}`);

  const { controls, overflow, contrast } = await checkBasics(page, label, width, 1);

  // FF-BW-1: «بدون المغلقين» right after «بدون إجراء» leaves out closed clients, is kept in the URL, and turns off again.
  const quickNames = await page.locator('.standard-list-controls__quick .standard-filter-chip').allTextContents();
  if (quickNames.indexOf('بدون المغلقين') !== quickNames.indexOf('بدون إجراء') + 1) throw new Error(`${label}: «بدون المغلقين» is not right after «بدون إجراء»: ${quickNames.join(', ')}`);
  const resultCount = async () => Number((await page.locator('.standard-list-controls__count').textContent()).match(/\d+/)?.[0]);
  const quietRows = phone ? '.standard-data-list__card--quiet' : '.standard-data-list__row--quiet';
  const before = await resultCount();
  if (!await page.locator(quietRows).count()) throw new Error(`${label}: the sample list has no closed client to hide`);
  const hideClosed = page.getByRole('button', { name: 'بدون المغلقين', exact: true });
  await hideClosed.click();
  await page.waitForFunction(() => (new URLSearchParams(window.location.search).get('clients-f') ?? '').split(',').includes('open'), null, { timeout: 5000 })
    .catch(() => { throw new Error(`${label}: «بدون المغلقين» is not kept in the URL: ${page.url()}`); });
  const openOnly = await resultCount();
  if (!(openOnly > 0 && openOnly < before) || await page.locator(quietRows).count()) throw new Error(`${label}: «بدون المغلقين» left ${openOnly} of ${before} with ${await page.locator(quietRows).count()} closed rows`);
  await hideClosed.click();
  if (await resultCount() !== before) throw new Error(`${label}: turning «بدون المغلقين» off did not bring the closed clients back`);

  // F5: choose a view, a search and (for the manager) a rep in the sheet; open a client; back keeps them.
  await page.getByRole('button', { name: /^المتأخرون/ }).click();
  await page.getByRole('searchbox', { name: 'بحث بالاسم أو رقم الجوال', exact: true }).fill('عميل');
  let person = '';
  if (role === 'manager') {
    await page.getByRole('button', { name: 'المزيد من التصفية', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'المزيد من التصفية', exact: true });
    await sheet.waitFor({ state: 'visible' });
    // K3: values first, matching «يشمل أياً» by default, the method behind one control per field, no logic words.
    // fix-filter: values only — no matching method under any field and no AND / OR control.
    await checkSimpleSheet(sheet, label, 'ar', phone);
    const titles = await sheet.locator('h3').allTextContents();
    if (titles.slice(0, 3).join('|') !== 'المشاريع|المرحلة|الإجراء التالي') throw new Error(`${label}: the sheet starts with ${titles.slice(0, 3).join(', ')}`);
    // The shared person choice (PersonPicker): radio buttons on a computer, a row of chips on a phone (P8.3).
    await sheet.getByRole(phone ? 'button' : 'radio', { name: 'مستشار تجريبي 1', exact: true }).click();
    // P8.4: with a filter on, the sheet offers «مسح الكل» too. FF-UI-3: it clears the sheet's own filters only — the
    // view and the search stay. Then the rep is chosen again for the back test below.
    await sheet.getByRole('button', { name: 'مسح الكل', exact: true }).click();
    await page.waitForFunction(() => {
      const params = new URLSearchParams(window.location.search);
      return !params.has('clients-x-person') && params.get('clients-view') === 'late' && params.get('clients-q') === 'عميل';
    }, null, { timeout: 5000 }).catch(() => { throw new Error(`${label}: the sheet's «مسح الكل» did not keep the view and search: ${page.url()}`); });
    await sheet.getByRole(phone ? 'button' : 'radio', { name: 'مستشار تجريبي 1', exact: true }).click();
    // UI-5: the sheet closes through a button that carries the live count.
    await sheet.getByRole('button', { name: /^عرض النتائج \(\d+\)$/ }).click();
    await sheet.waitFor({ state: 'detached' });
    person = new URL(page.url()).searchParams.get('clients-x-person') ?? '';
    if (!person) throw new Error(`${label}: the rep filter is not kept in the URL`);
  }
  await page.waitForFunction(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('clients-view') === 'late' && params.get('clients-q') === 'عميل';
  }, null, { timeout: 5000 }).catch(() => { throw new Error(`${label}: the view and search are not kept in the URL: ${page.url()}`); });
  const opener = phone ? page.locator('.standard-data-list__card-open').first() : page.locator('.standard-data-list__row-open').first();
  const name = (await opener.getAttribute('aria-label')).replace(/^فتح /, '');
  await opener.click();
  await page.locator('#destination-title').waitFor({ state: 'visible' });
  if (await page.locator('#destination-title').textContent() !== name) throw new Error(`${label}: opened ${await page.locator('#destination-title').textContent()} instead of ${name}`);
  await page.getByRole('button', { name: 'رجوع إلى عملائي', exact: true }).click();
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.getByRole('button', { name: /^المتأخرون/ }).getAttribute('aria-pressed') !== 'true') throw new Error(`${label}: back lost the saved view`);
  if (await page.getByRole('searchbox', { name: 'بحث بالاسم أو رقم الجوال', exact: true }).inputValue() !== 'عميل') throw new Error(`${label}: back lost the search`);
  if (person && !await page.getByText('مسؤول المبيعات: مستشار تجريبي 1', { exact: true }).count()) throw new Error(`${label}: back lost the rep filter`);
  const rows = await page.locator(phone ? '.standard-data-list__card' : '.standard-data-list__table tbody tr').evaluateAll((elements) => elements.map((element) => element.className));
  if (!rows.length || rows.some((className) => !className.includes('late'))) throw new Error(`${label}: after back the list is not the late view`);
  console.log(`ok ${label}: P13.K2 order, boxes that filter with the count, ${phone ? 'cards of at most three lines and the bottom main button' : 'table rows 56–64 px with the open chevron, identifying column first, the list/board switch and the main button in the header row'}, late first with red edge and reason, phone as 050 000 1234, ${role === 'manager' ? 'manager chip, rep filter and the sheet\'s «مسح الكل» keeping view and search' : 'no manager controls'}, «بدون المغلقين» (${openOnly} of ${before}), back keeps view, search${person ? ' and rep' : ''} (F5), one-main-button (1), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked} text nodes)`);
}

/** UI-7: at 1366 the table fits its box (no sideways scroll), no cell overlaps another and no header is cut off. */
async function checkClientsTableFit(page, origin, role, lang) {
  const label = `clients-1366-${role}-${lang}-table`;
  await openClients(page, origin, 1366, 900, `?role=${role}${lang === 'en' ? '&lang=en' : ''}`);
  await page.locator('.standard-data-list__table').waitFor({ state: 'visible' });
  const fit = await page.evaluate(() => {
    const box = document.querySelector('.standard-data-list__table-scroll');
    const problems = [];
    if (box.scrollWidth > box.clientWidth + 1) problems.push(`the table scrolls sideways: ${box.scrollWidth} > ${box.clientWidth}`);
    const boxRect = box.getBoundingClientRect();
    const rows = [...box.querySelectorAll('thead tr, tbody tr')].slice(0, 21);
    for (const row of rows) {
      const cells = [...row.children].map((cell) => ({ text: cell.textContent.trim().slice(0, 30), rect: cell.getBoundingClientRect() }));
      for (const cell of cells) {
        if (cell.rect.left < boxRect.left - 1 || cell.rect.right > boxRect.right + 1) problems.push(`«${cell.text}» is outside the table box`);
      }
      for (let i = 0; i < cells.length; i += 1) {
        for (let j = i + 1; j < cells.length; j += 1) {
          const overlap = Math.min(cells[i].rect.right, cells[j].rect.right) - Math.max(cells[i].rect.left, cells[j].rect.left);
          if (overlap > 1) problems.push(`«${cells[i].text}» and «${cells[j].text}» overlap by ${Math.round(overlap)} px`);
        }
      }
    }
    for (const header of box.querySelectorAll('thead th, thead th button, tbody td > *')) {
      if (header.scrollWidth > header.clientWidth + 1 && getComputedStyle(header).overflow !== 'visible') problems.push(`«${header.textContent.trim().slice(0, 30)}» is cut off`);
    }
    return { problems: [...new Set(problems)], width: box.scrollWidth, columns: box.querySelectorAll('thead th').length };
  });
  if (fit.problems.length) throw new Error(`${label}: ${fit.problems.slice(0, 6).join('; ')}`);
  console.log(`ok ${label}: ${fit.columns} columns fit ${fit.width} px with no overlap and no sideways scroll`);
}

export async function checkClientsScreen(page, url) {
  const origin = new URL(url).origin;
  // The preview runs on sample data only: no request leaves this dev server or reaches the app's API.
  const outside = [];
  const watch = (request) => {
    const target = new URL(request.url());
    if (!['http:', 'https:'].includes(target.protocol)) return;
    if (target.origin !== origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
  };
  page.on('request', watch);
  try {
    for (const [width, height] of [[clientsPhoneWidth(), 844], [1366, 900]]) {
      for (const role of ['agent', 'manager']) await checkClientsReady(page, origin, width, height, role);
      for (const status of Object.keys(CLIENT_STATUSES)) await checkClientsStatus(page, origin, width, height, status);
      for (const lang of ['ar', 'en']) await checkClientsLegacy(page, origin, width, height, lang);
    }
    for (const role of ['agent', 'manager']) for (const lang of ['ar', 'en']) await checkClientsTableFit(page, origin, role, lang);
  } finally {
    page.off('request', watch);
  }
  if (outside.length) throw new Error(`clients preview: requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
  console.log('ok clients preview: no request to another origin, /api or /rest');
}

async function checkEnglish(page, url) {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`${url}?state=computer&lang=en`, { waitUntil: 'networkidle' });
  await page.waitForSelector('main[lang="en"][dir="ltr"]');
  if (!(await page.locator('h1').textContent()).includes('Buttons, messages and pickers')) throw new Error('English preview heading is missing');
  if (!(await page.locator('.standard-date-picker [data-picker-trigger]').textContent()).includes('Monday 16 November')) {
    throw new Error('English preview did not use en-GB Gregorian formatting');
  }
  if (!(await page.locator('.standard-failure-banner').textContent()).includes('Not saved: no connection.')) {
    throw new Error('English failure banner did not follow the app language');
  }
  const save = page.locator('button[data-save-count]');
  await save.click();
  await page.waitForSelector('button[data-save-count][data-result="saved"]');
  if (!(await save.textContent()).includes('Saved') || await save.locator('..').getAttribute('dir') !== 'ltr') {
    throw new Error('English saved feedback or direction is missing');
  }
  if (!await page.getByRole('heading', { name: 'Form fields', exact: true }).isVisible()) throw new Error('English batch 3 headings are missing');
  if (!(await page.locator('.standard-field__support').first().textContent()).includes('Saudi riyals')) throw new Error('English amount words are missing');
  if (await page.locator('.standard-list-controls').first().getAttribute('dir') !== 'ltr') throw new Error('English list controls did not follow direction');
  if (await page.locator('button[data-tone="main"]:visible').count() !== 1) throw new Error('English preview must have one main button');
  if (!(await page.locator('.standard-files-checklist').textContent()).includes('2 of 4 missing')) throw new Error('English files checklist is missing');
  const englishFiles = await page.locator('section[aria-labelledby="standard-files"]').textContent();
  for (const label of ['ID photo', 'Salary letter', '3-month bank statement', 'Accepted by Abdullah', 'Quote B-204.pdf', 'Deposit receipt.jpg']) {
    if (!englishFiles.includes(label)) throw new Error(`English files card is missing "${label}"`);
  }
  if (/[\u0600-\u06FF]/.test(englishFiles)) throw new Error('English files card still shows Arabic text');
  const englishTabs = page.locator('section[aria-labelledby="standard-tabs"]');
  await englishTabs.getByRole('tab', { name: /Activity/ }).click();
  await page.keyboard.press('ArrowRight');
  if (await englishTabs.getByRole('tab', { name: /Files/ }).getAttribute('aria-selected') !== 'true') throw new Error('English ArrowRight did not move to the next tab');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${url}?state=phone&lang=en`, { waitUntil: 'networkidle' });
  await page.waitForSelector('main[lang="en"]');
  const englishPhoneWidth = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
  if (englishPhoneWidth > 390) throw new Error(`English phone scrolls sideways (${englishPhoneWidth})`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${url}?state=phone-record&lang=en`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.standard-frame[dir="ltr"][lang="en"]');
  const back = page.getByRole('button', { name: 'Back to Today', exact: true });
  if (!await back.locator('.lucide-arrow-left').count()) throw new Error('English back does not point left');
  const contact = await page.locator('.standard-contact-bar__label').allTextContents();
  if (contact.join(',') !== 'Call,WhatsApp,Appointment,Activity,File') throw new Error(`English contact bar is ${contact.join(',')}`);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`${url}?state=computer-record&lang=en`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.standard-frame[dir="ltr"][lang="en"]');
  const recordFiles = await page.locator('.standard-files-checklist').textContent();
  if (!recordFiles.includes('ID photo') || /[\u0600-\u06FF]/.test(recordFiles)) throw new Error('English record checklist still shows Arabic names');
  console.log('ok English preview: LTR, English controls, batch 3 fields/lists, en-GB Gregorian dates and saved/failure feedback, files and the record frame');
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
    // Reduced motion, the optional CPU throttle, and checkBasics waits until nothing moves (settle).
    const { page } = await openSteadyPage(browser);
    await checkState(page, 'phone', 390, 844, server.url);
    await checkState(page, 'computer', 1366, 900, server.url);
    await checkState(page, 'undo', 390, 844, server.url);
    await checkState(page, 'phone-overlay', 390, 844, server.url);
    await checkState(page, 'computer-overlay', 1366, 900, server.url);
    await checkState(page, 'phone-list', 390, 844, server.url);
    await checkState(page, 'computer-list', 1366, 900, server.url);
    await checkState(page, 'phone-form', 390, 844, server.url);
    await checkState(page, 'computer-form', 1366, 900, server.url);
    for (const state of ['home', 'home&status=loading', 'home&status=empty', 'home&status=failed', 'home&status=no-access',
      'record', 'record&status=loading', 'record&status=empty', 'record&status=failed', 'record&status=no-access']) {
      await checkState(page, `phone-${state}`, 390, 844, server.url);
      await checkState(page, `computer-${state}`, 1366, 900, server.url);
    }
    await checkEnglish(page, server.url);
    await checkClientsScreen(page, server.url);
    console.log('Design rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL design rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
