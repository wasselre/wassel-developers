/**
 * Pictures of the screens a check passes (owner, 14 Dec 2026, step 7 of the test-speed job: "The branch check saves
 * screenshots per checked screen as an artifact and writes a short evidence summary, so reviewers read evidence
 * instead of running tests").
 *
 * scripts/product/check-design-screens.mjs loads this before a check (node --import) when DESIGN_EVIDENCE_DIR names a
 * folder, which scripts/ci/screens.mjs --evidence does on GitHub's branch checks. Then, in that check's process:
 *   - a page about to close, or a browser or context about to close with it, that has no picture since it last moved
 *     gets one of how it ended;
 *   - a check's own "ok <screen>: …" line names that closing picture when nothing opened or moved since (checks that
 *     close a page, then report it), or else takes a picture of the page the check last opened or moved;
 *   - at most EVIDENCE_MAX pictures, JPEG at CSS size.
 * Pictures only: no check, assertion, wait or limit changes, nothing waits for a picture but a closing, and a picture
 * that fails is skipped.
 */
import { mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

export const EVIDENCE_MAX = 120;

/** The file of the n-th picture: "007-HOME-DESIGN-1-390-ar.jpg". */
export function evidenceName(count, label) {
  const name = String(label).trim().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  return `${String(count).padStart(3, '0')}-${name || 'screen'}.jpg`;
}

/** The screen an "ok" line names ("ok HOME-DESIGN-1 390-ar: …" → "HOME-DESIGN-1 390-ar"), or null for any other line. */
export function evidenceLabel(line) {
  const match = typeof line === 'string' ? /^ok\s+([^:\n]{1,120}?)\s*:/.exec(line) : null;
  return match ? match[1] : null;
}

/** "closing-<page path>" for a picture taken as a page closes. */
function closingLabel(page) {
  try {
    const url = new URL(page.url());
    return `closing-${url.pathname.replace(/^\/+|\.html$/g, '') || 'page'}`;
  } catch {
    return 'closing';
  }
}

/**
 * Wraps `chromium.launch` so every browser the check launches takes the pictures above into `dir`. `out` is where the
 * "ok" lines are watched (console). Returns the state, for tests.
 */
export function installEvidence({ dir, chromium, out = console, max = EVIDENCE_MAX }) {
  mkdirSync(dir, { recursive: true });
  // `unnamed`: the last closing picture, while nothing has opened or moved since, for the next "ok" line to name.
  const state = { count: 0, last: null, pages: new Map(), pending: new Set(), unnamed: null };

  const track = (promise) => {
    state.pending.add(promise);
    promise.finally(() => state.pending.delete(promise));
    return promise;
  };

  const picture = (page, label) => {
    if (!page || page.isClosed() || state.count >= max) return null;
    state.count += 1;
    state.pages.set(page, true);
    const count = state.count;
    const path = join(dir, evidenceName(count, label));
    const shot = track(Promise.resolve()
      .then(() => page.screenshot({ path, type: 'jpeg', quality: 70, scale: 'css', caret: 'initial', timeout: 10_000 }))
      .then(() => true, () => false)); // a picture is evidence only
    return { count, path, shot };
  };

  const beforeClosing = async (pages) => {
    const unpictured = pages.filter((page) => state.pages.get(page) === false && !page.isClosed() && /^https?:/.test(page.url()));
    for (const page of unpictured) {
      const taken = picture(page, closingLabel(page));
      if (taken) state.unnamed = taken;
    }
    await Promise.allSettled([...state.pending]);
  };

  const named = (label) => {
    const closing = state.unnamed;
    state.unnamed = null;
    if (closing) {
      const path = join(dir, evidenceName(closing.count, label));
      track(closing.shot.then((ok) => { if (ok) renameSync(closing.path, path); }).catch(() => { /* keeps its closing name */ }));
    } else {
      picture(state.last, label);
    }
  };

  const watch = (page) => {
    if (state.pages.has(page)) return;
    state.pages.set(page, false);
    state.last = page;
    state.unnamed = null;
    page.on('framenavigated', (frame) => {
      if (frame !== page.mainFrame()) return;
      state.pages.set(page, false);
      state.last = page;
      state.unnamed = null;
    });
    page.on('close', () => {
      state.pages.delete(page);
      if (state.last === page) state.last = [...state.pages.keys()].at(-1) ?? null;
    });
    const close = page.close;
    page.close = async function closeWithEvidence(...args) {
      await beforeClosing([page]);
      return close.apply(this, args);
    };
    // A picture is taken after its "ok" line, while the check goes on: it is finished before the check moves or resizes
    // the page, or it shows the next page loading (a blank chats picture in run 49251528593, UI-NC-4, 14 Dec 2026).
    for (const method of ['goto', 'reload', 'goBack', 'goForward', 'setContent', 'setViewportSize']) {
      const original = page[method];
      if (typeof original !== 'function') continue;
      page[method] = async function afterPictures(...args) {
        await Promise.allSettled([...state.pending]);
        return original.apply(this, args);
      };
    }
  };

  const log = out.log;
  out.log = function logWithEvidence(...args) {
    log.apply(this, args);
    const label = evidenceLabel(args[0]);
    if (label) named(label);
  };

  const launch = chromium.launch;
  chromium.launch = async function launchWithEvidence(...args) {
    const browser = await launch.apply(this, args);
    const newPage = browser.newPage;
    browser.newPage = async function newPageWithEvidence(...pageArgs) {
      const page = await newPage.apply(this, pageArgs);
      watch(page);
      return page;
    };
    const newContext = browser.newContext;
    browser.newContext = async function newContextWithEvidence(...contextArgs) {
      const context = await newContext.apply(this, contextArgs);
      context.on('page', watch);
      const closeContext = context.close;
      context.close = async function closeWithEvidence(...closeArgs) {
        await beforeClosing(context.pages());
        return closeContext.apply(this, closeArgs);
      };
      return context;
    };
    const closeBrowser = browser.close;
    browser.close = async function closeWithEvidence(...closeArgs) {
      await beforeClosing(browser.contexts().flatMap((context) => context.pages()));
      return closeBrowser.apply(this, closeArgs);
    };
    return browser;
  };
  return state;
}

if (process.env.DESIGN_EVIDENCE_DIR) {
  const { chromium } = await import('playwright-core');
  installEvidence({ dir: process.env.DESIGN_EVIDENCE_DIR, chromium });
}
