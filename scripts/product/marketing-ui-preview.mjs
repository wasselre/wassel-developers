#!/usr/bin/env node
/*
 * Starts the marketing redesign's preview (marketing-ui-preview.html) on a fake project, and takes its pictures.
 *
 *   node scripts/product/marketing-ui-preview.mjs --port 5410            keeps it open; prints the address
 *   node scripts/product/marketing-ui-preview.mjs --out <folder> --shots '<json>'   takes pictures, then stops
 *     <json>: [{"name":"home","route":"/m","click":["New content"],"wait":400}]
 *     Each is taken in English and Arabic at 1366x900 and 390x844 as <name>-<en|ar>-<desktop|phone>.png.
 *     Add "only":["en-desktop"] for fewer, "query":"menu=side" for another layout, "full":true for the whole page.
 *   --shots @file.json reads the list from a file.
 *
 * Development only. Sample data; no request leaves the page.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort } from './check-design-rendered.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const REF = 'fakelocalproject0000';

/** `database: false` leaves the key out, for the sample pages that refuse any database; `cacheDir` keeps two servers apart;
 *  `config` is for sample pages with a server set-up of their own. */
export async function startMarketingPreview(port, { database = true, cacheDir, config } = {}) {
  const at = port ?? await freePort();
  const url = `https://${REF}.supabase.co`;
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', ...(config ? ['--config', config] : []), '--host', '127.0.0.1', '--port', String(at), '--strictPort'], {
    cwd: root, stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, APP_PROJECT_REF: REF, VITE_APP_PROJECT_REF: REF, SUPABASE_URL: url, VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: database ? 'synthetic-rendered-key' : '', APP_ORIGIN: 'https://app.invalid', FORCE_COLOR: '0',
      ...(cacheDir ? { DESIGN_VITE_CACHE_DIR: cacheDir } : {}) },
  });
  const origin = `http://127.0.0.1:${at}`;
  for (const end = Date.now() + 60_000; Date.now() < end;) {
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
    try { if ((await fetch(`${origin}/marketing-ui-preview.html`)).ok) return { origin, child }; } catch { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill();
  throw new Error('The marketing preview did not start within a minute.');
}

async function main() {
  const given = arg('shots');
  const server = await startMarketingPreview(arg('port') ? Number(arg('port')) : undefined);
  if (!given) {
    console.log(`${server.origin}/marketing-ui-preview.html?lang=en#/m`);
    return;
  }
  const shots = JSON.parse(given.startsWith('@') ? readFileSync(given.slice(1), 'utf8') : given);
  const out = arg('out') ?? '.';
  mkdirSync(out, { recursive: true });
  const executablePath = process.env.DESIGN_BROWSER_EXE || chromium.executablePath();
  const browser = await chromium.launch({ executablePath, headless: true });
  let failed = 0;
  try {
    for (const shot of shots) for (const lang of ['en', 'ar']) for (const [size, width, height] of [['desktop', 1366, 900], ['phone', 390, 844]]) {
      if (shot.only && !shot.only.includes(`${lang}-${size}`)) continue;
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => { if (message.type() === 'error' && !/favicon|React Router Future/.test(message.text())) errors.push(message.text()); });
      const name = `${shot.name}-${lang}-${size}`;
      try {
        await page.goto(`${server.origin}/marketing-ui-preview.html?lang=${lang}${shot.query ? `&${shot.query}` : ''}#${shot.route}`, { waitUntil: 'load', timeout: 180_000 });
        await page.locator('body[data-ready=true]').waitFor({ timeout: 60_000 });
        await page.waitForLoadState('networkidle').catch(() => undefined);
        await page.evaluate(() => document.fonts.ready);
        for (const label of [].concat(shot.click ?? [])) {
          const [en, ar = en] = label.split('|');
          await page.getByRole('button', { name: lang === 'ar' ? ar : en }).first().click({ timeout: 8000 });
        }
        await page.waitForTimeout(shot.wait ?? 500);
        await page.screenshot({ path: join(out, `${name}.png`), fullPage: Boolean(shot.full) });
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        console.log(`ok  ${name}${wide > 0 ? ` · SIDEWAYS ${wide}px` : ''}${errors.length ? ` · errors: ${[...new Set(errors)].slice(0, 3).join(' | ').slice(0, 400)}` : ''}`);
      } catch (error) {
        failed += 1;
        console.log(`ERR ${name}: ${error.message.slice(0, 300)}${errors.length ? ` · errors: ${[...new Set(errors)].slice(0, 3).join(' | ').slice(0, 600)}` : ''}`);
      }
      await context.close();
    }
  } finally {
    await browser.close();
    server.child.kill();
  }
  process.exit(failed ? 1 : 0);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
