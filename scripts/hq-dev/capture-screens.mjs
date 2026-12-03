#!/usr/bin/env node
/**
 * Captures a current picture of every page and tab of the app on the TEST company and files it in the HQ
 * development space. Run after each TEST release (.github/workflows/hq-screens.yml does it on a successful TEST
 * deployment), or by hand:
 *
 *   node scripts/hq-dev/capture-screens.mjs [--only key,key] [--dry-run]
 *
 * 1. Builds the screen catalogue from the source (scripts/hq-dev/catalogue.mjs) and sends it to HQ (screens.sync):
 *    new pages and tabs appear, removed ones are marked removed, nothing is deleted.
 * 2. Signs in to the TEST company as the capture account (a one-time sign-in link made with the TEST service key,
 *    exchanged here; no password), opens each address that has one in Arabic at 1366 × 900, waits for it to settle,
 *    and uploads the picture to HQ through the hq-dev connector, marked as captured with the release's commit.
 *
 * Environment (never printed):
 *   HQ_DEV_URL            https://<wd-control ref>.supabase.co/functions/v1/hq-dev, or after the move to Google
 *                         https://control-data.app.wassel.re/functions/v1/hq-dev
 *   HQ_DEV_TOKEN          a development-space connection made in HQ (hqd_…) by the capture operator
 *   TEST_ORIGIN           https://test.app.wassel.re
 *   TEST_SUPABASE_URL     the TEST company's project URL; APP_PROJECT_REF must name the same project
 *   TEST_SUPABASE_ANON_KEY, TEST_SERVICE_ROLE_KEY
 *   CAPTURE_EMAIL         a TEST user who can open every workspace (a system owner of the test company)
 *   RELEASE               the commit the pictures belong to (defaults to git HEAD)
 *   CAPTURE_BROWSER_EXE   optional browser path (else Playwright's Chromium or an installed Chrome/Edge)
 *
 * It touches only the TEST company (read-only browsing as the capture account) and the development space in HQ.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright-core';
import { getIndependentServiceClient } from '../_lib/serviceClient.mjs';
import { buildCatalogue } from './catalogue.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const only = (() => {
  const i = args.indexOf('--only');
  const list = (i === -1 ? process.env.CAPTURE_ONLY : args[i + 1])?.split(',').map((key) => key.trim()).filter((key) => /^[a-z][a-z0-9_]{0,79}$/.test(key));
  return list?.length ? new Set(list) : null;
})();
const env = (name, required = true) => {
  const value = process.env[name]?.trim();
  if (!value && required) throw new Error(`${name} is not set`);
  return value;
};

/** One development-space call through the connector. */
/** Control's own stack in Dammam (docs/cloud-run.md): its hq-dev function once Control has moved there. */
const CONTROL_STACK_HQ_DEV = 'https://control-data.app.wassel.re/functions/v1/hq-dev';

/** HQ_DEV_URL must be Control's hq-dev function: its hosted address, or its own stack's in Dammam. */
export function hqDevAddressAllowed(base) {
  return /^https:\/\/[a-z0-9]{20}\.supabase\.co\/functions\/v1\/hq-dev$/.test(base) || base === CONTROL_STACK_HQ_DEV;
}

export async function hqCall(base, token, path, body) {
  const response = await fetch(`${base.replace(/\/$/, '')}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`HQ refused ${path}: ${answer.error ?? response.status}`);
  return answer.result;
}

function browserExecutable() {
  const configured = process.env.CAPTURE_BROWSER_EXE;
  if (configured) return configured;
  return [chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/chromium', '/usr/bin/google-chrome']
    .find((candidate) => candidate && existsSync(candidate)) ?? null;
}

/** A TEST session for the capture account, without a password: a one-time link made and used here. */
async function testSession(url, anonKey, serviceKey, email) {
  // The project's own service-client factory: it refuses any project but APP_PROJECT_REF (the TEST company here).
  const admin = getIndependentServiceClient(url, serviceKey, 'scripts:hq-dev-capture');
  const link = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  if (link.error || !link.data?.properties?.hashed_token) throw new Error(`TEST sign-in link refused: ${link.error?.message ?? 'no token'}`);
  const anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const verified = await anon.auth.verifyOtp({ token_hash: link.data.properties.hashed_token, type: 'magiclink' });
  if (verified.error || !verified.data.session) throw new Error(`TEST sign-in refused: ${verified.error?.message ?? 'no session'}`);
  return verified.data.session;
}

async function settled(page) {
  await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
  // The app's own loading skeletons and spinners are gone, then one more frame.
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"], .animate-spin'), null, { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(600);
}

async function main() {
  const release = env('RELEASE', false) || execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const catalogue = buildCatalogue(root);
  console.log(`Catalogue: ${catalogue.length} pages and tabs, ${catalogue.filter((s) => s.route).length} with an address (release ${release.slice(0, 8)}).`);
  if (dryRun) {
    for (const screen of catalogue) console.log(`${screen.kind.padEnd(4)} ${screen.workspace.padEnd(12)} ${screen.key.padEnd(32)} ${screen.route ?? '(no address)'}`);
    return;
  }
  const base = env('HQ_DEV_URL');
  const token = env('HQ_DEV_TOKEN');
  if (!hqDevAddressAllowed(base)) throw new Error('HQ_DEV_URL must be the control project’s hq-dev function address');
  const synced = await hqCall(base, token, '/api', { op: 'screens.sync', args: { items: catalogue, release } });
  console.log(`HQ catalogue: ${synced.synced} kept, ${synced.retired} marked removed.`);

  // HQ may hold addresses set by hand for pages the source gives none.
  const known = await hqCall(base, token, '/api', { op: 'screens.list', args: {} });
  const routes = new Map(known.filter((screen) => screen.kind !== 'view').map((screen) => [screen.key, screen.route]));
  const targets = catalogue.map((screen) => ({ ...screen, route: routes.get(screen.key) ?? screen.route }))
    .filter((screen) => screen.route && !/[:*]/.test(screen.route) && (!only || only.has(screen.key)));

  const origin = env('TEST_ORIGIN').replace(/\/$/, '');
  const testUrl = env('TEST_SUPABASE_URL');
  const ref = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(testUrl)?.[1];
  if (!ref) throw new Error('TEST_SUPABASE_URL must be a Supabase project URL');
  // The browser is found before the TEST session exists, so a missing browser leaves no session behind.
  const executablePath = browserExecutable();
  if (!executablePath) throw new Error('No browser found: set CAPTURE_BROWSER_EXE or install Playwright Chromium');
  const session = await testSession(testUrl, env('TEST_SUPABASE_ANON_KEY'), env('TEST_SERVICE_ROLE_KEY'), env('CAPTURE_EMAIL'));
  const failed = [];
  let browser = null;
  try {
    browser = await chromium.launch({ executablePath, headless: true });
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'ar-SA', reducedMotion: 'reduce' });
    // The app keeps its session under its own key (src/lib/supabase.ts: CACHE_NAMESPACE + 'auth').
    await context.addInitScript(({ key, value }) => {
      try { window.localStorage.setItem(key, value); } catch { /* the first page sets it again */ }
    }, { key: `wassel-developers:${ref}:auth`, value: JSON.stringify(session) });
    const page = await context.newPage();
    for (const screen of targets) {
      try {
        await page.goto(`${origin}${screen.route}`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await settled(page);
        const picture = await page.screenshot({ type: 'png', fullPage: false });
        await hqCall(base, token, '/upload', {
          ownerKind: 'screen', ownerId: screen.key, role: 'picture', name: `${screen.key}.png`, mime: 'image/png',
          data: picture.toString('base64'), capture: true, release,
        });
        console.log(`ok   ${screen.key}`);
      } catch (error) {
        failed.push(screen.key);
        console.error(`FAIL ${screen.key}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  } finally {
    await browser?.close().catch(() => undefined);
    // The capture's TEST session ends with the run.
    await getIndependentServiceClient(testUrl, env('TEST_SERVICE_ROLE_KEY'), 'scripts:hq-dev-capture').auth.admin.signOut(session.access_token, 'global').catch(() => undefined);
  }
  console.log(`Captured ${targets.length - failed.length} of ${targets.length}.`);
  if (failed.length) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
