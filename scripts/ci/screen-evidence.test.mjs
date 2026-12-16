import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { evidenceLabel, evidenceName, installEvidence } from './screen-evidence.mjs';
import { evidenceFolder, evidenceSummary } from './screens.mjs';

/** A browser as far as the hook uses one: pages that take pictures, contexts, and closing. */
function fakeChromium(shots) {
  const makePage = (url) => {
    const handlers = {};
    const page = {
      closed: false,
      url: () => url,
      isClosed: () => page.closed,
      mainFrame: () => 'main',
      on: (event, handler) => { (handlers[event] ??= []).push(handler); },
      emit: (event, value) => (handlers[event] ?? []).forEach((handler) => handler(value)),
      navigate: (to) => { url = to; page.emit('framenavigated', 'main'); },
      goto: async (to) => { page.navigate(to); },
      screenshot: async ({ path }) => { shots.push(path.split(/[\\/]/).at(-1)); writeFileSync(path, 'jpeg'); },
      close: async () => { page.closed = true; page.emit('close'); },
    };
    return page;
  };
  const makeContext = () => {
    const pages = []; const handlers = [];
    return {
      pages: () => pages.filter((page) => !page.closed),
      on: (event, handler) => { if (event === 'page') handlers.push(handler); },
      newPage: async (url = 'http://127.0.0.1:5173/a.html') => { const page = makePage(url); pages.push(page); handlers.forEach((handler) => handler(page)); return page; },
      close: async () => { for (const page of pages) if (!page.closed) await page.close(); },
    };
  };
  return {
    launch: async () => {
      const contexts = [];
      return {
        contexts: () => contexts,
        newContext: async () => { const context = makeContext(); contexts.push(context); return context; },
        newPage: async (url) => { const context = makeContext(); contexts.push(context); return context.newPage(url); },
        close: async () => { for (const context of contexts) for (const page of context.pages()) page.closed = true; },
      };
    },
  };
}

describe('screen evidence', () => {
  const dirs = [];
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
  const setUp = (max) => {
    const dir = mkdtempSync(join(tmpdir(), 'evidence-')); dirs.push(dir);
    const shots = []; const lines = [];
    const chromium = fakeChromium(shots);
    const out = { log: (...args) => lines.push(args.join(' ')) };
    const state = installEvidence({ dir, chromium, out, max });
    return { chromium, out, shots, lines, state, dir };
  };

  it('finishes an "ok" line\'s picture before the check moves the page on (a blank picture, UI-NC-4)', async () => {
    const { chromium, out } = setUp();
    const browser = await chromium.launch();
    const page = await browser.newPage();
    const events = [];
    let release = null;
    page.screenshot = ({ path }) => new Promise((resolve) => { release = () => { events.push('picture'); writeFileSync(path, 'jpeg'); resolve(); }; });
    out.log('ok chats-both-panes-ar: both panes');
    const moving = page.goto('http://127.0.0.1:5173/b.html').then(() => events.push(`goto ${page.url()}`));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events).toEqual([]);
    expect(release).toBeTypeOf('function');
    release();
    await moving;
    expect(events).toEqual(['picture', 'goto http://127.0.0.1:5173/b.html']);
  });

  it('names a picture by the screen its "ok" line names', () => {
    expect(evidenceLabel('ok HOME-DESIGN-1 390-ar: 12 cards')).toBe('HOME-DESIGN-1 390-ar');
    expect(evidenceLabel('ok   company-admin.mjs (81 s)')).toBeNull();
    expect(evidenceLabel('FAIL x: y')).toBeNull();
    expect(evidenceLabel({})).toBeNull();
    expect(evidenceName(7, 'HOME-DESIGN-1 390-ar')).toBe('007-HOME-DESIGN-1-390-ar.jpg');
    expect(evidenceName(12, '///')).toBe('012-screen.jpg');
  });

  it('takes a picture of the last page on each "ok" line, and of a page that closes without one', async () => {
    const { chromium, out, shots, lines } = setUp();
    const browser = await chromium.launch();
    const context = await browser.newContext();
    const first = await context.newPage('http://127.0.0.1:5173/followups.html');
    out.log('ok followups-390-ar: three rows');
    await Promise.resolve(); await new Promise((resolve) => setImmediate(resolve));
    expect(lines).toEqual(['ok followups-390-ar: three rows']);
    expect(shots).toEqual(['001-followups-390-ar.jpg']);
    // Pictured since its last move: closing adds nothing.
    await first.close();
    expect(shots).toHaveLength(1);
    // A page that moved and reported nothing gets its closing picture once, when its context closes.
    const second = await context.newPage('http://127.0.0.1:5173/chats.html');
    second.navigate('http://127.0.0.1:5173/chats.html?pane=2');
    out.log('a line that is not a pass');
    await context.close();
    expect(shots).toEqual(['001-followups-390-ar.jpg', '002-closing-chats.jpg']);
    await browser.close();
    expect(shots).toHaveLength(2);
  });

  it('an "ok" line right after a page closed names that closing picture; a page opened since takes its own', async () => {
    const { chromium, out, shots, dir } = setUp();
    const browser = await chromium.launch();
    const context = await browser.newContext();
    const page = await context.newPage('http://127.0.0.1:5173/design-standard-controls-preview.html');
    await page.close();
    out.log('ok rows 390x844 ar: compact cards');
    // A helper page closed unreported, then another page reported while open: that one is pictured.
    const helper = await context.newPage('http://127.0.0.1:5173/b.html');
    await helper.close();
    const shown = await context.newPage('http://127.0.0.1:5173/c.html');
    out.log('ok menu 390x844 ar: a bottom sheet');
    await browser.close();
    expect(shots).toEqual(['001-closing-design-standard-controls-preview.jpg', '002-closing-b.jpg', '003-menu-390x844-ar.jpg']);
    expect(readdirSync(dir).sort()).toEqual(['001-rows-390x844-ar.jpg', '002-closing-b.jpg', '003-menu-390x844-ar.jpg']);
    expect(shown.isClosed()).toBe(true);
  });

  it('stops at the most pictures allowed, and a failed picture fails nothing', async () => {
    const { chromium, out, shots } = setUp(2);
    const browser = await chromium.launch();
    const page = await browser.newPage();
    for (const n of [1, 2, 3, 4]) out.log(`ok screen-${n}: fine`);
    await new Promise((resolve) => setImmediate(resolve));
    expect(shots).toEqual(['001-screen-1.jpg', '002-screen-2.jpg']);
    page.navigate('http://127.0.0.1:5173/b.html');
    await page.close();
    expect(shots).toHaveLength(2);
  });

  it('a picture that fails is skipped', async () => {
    const { chromium, out, shots } = setUp();
    const browser = await chromium.launch();
    const page = await browser.newPage();
    page.screenshot = async () => { throw new Error('page crashed'); };
    out.log('ok screen-1: fine');
    page.navigate('http://127.0.0.1:5173/b.html');
    await expect(page.close()).resolves.toBeUndefined();
    await expect(browser.close()).resolves.toBeUndefined();
    expect(shots).toEqual([]);
  });
});

describe('the evidence summary', () => {
  it('lists each check with its result, the screens it reported passed, its pictures and time', () => {
    const results = [
      { name: 'legal.mjs (phone)', ok: true, seconds: 50.4, output: 'ok legal-390-ar: fine\nok legal-390-en: fine\nok   not a screen line\n' },
      { name: 'chats.mjs', ok: true, seconds: 120, first: { output: 'FAIL x' }, output: 'ok chats-inbox: fine\n' },
      { name: 'home.mjs', ok: false, seconds: 9, output: 'FAIL home: cut at 920 px\n' },
    ];
    const pictures = { 'legal.mjs (phone)': 2, 'chats.mjs': 1 };
    const summary = evidenceSummary(results, { head: '0123456789abcdef', pictures: (name) => pictures[name] ?? 0 });
    expect(summary).toContain('### Screen check evidence for 0123456789ab');
    expect(summary).toContain('| chats.mjs | passed on its retry (unreliable) | 1 | 1 | 120 s |');
    expect(summary).toContain('| home.mjs | FAILED | 0 | 0 | 9 s |');
    expect(summary).toContain('| legal.mjs (phone) | passed | 2 | 2 | 50 s |');
    expect(summary.indexOf('chats.mjs')).toBeLessThan(summary.indexOf('home.mjs'));
    expect(evidenceFolder('legal.mjs (phone)')).toBe('legal.mjs-phone');
  });
});
