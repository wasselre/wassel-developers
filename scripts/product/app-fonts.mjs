/**
 * The app's own fonts for rendered checks. The app loads src/brand.css (src/main.tsx): Tajawal 500 and 700 from its
 * bundled files, and no synthesised weights. Most design previews do not import it, so their text falls back to each
 * machine's system font, and a Mac and GitHub's screen image (Linux) measure the same commit differently: in run
 * 48081181863 the space check's PM Today rows were 121 against 65 px off, and in run 48088648480 the list header at
 * 820 px wrapped on a Mac but not on Linux (coordinator decision, 8 Dec 2026: the checks measure in the app's fonts).
 *
 * withAppFonts(context) gives every page of the context brand.css's own @font-face rules, their files inlined so
 * serving them does not matter, and its `html { font-synthesis: none; }`, first in the page's head before any of its
 * scripts run, as the app has them before its first render: a face added after the page drew would miss the fits
 * that measure again once fonts load (PageTop's compact menu, Tabs, ListControls). appFontsLoaded(page, label) then
 * waits for each Tajawal weight and throws if one did not load, so a check never measures in another font.
 *
 * It lives beside check-design-rendered.mjs, not in scripts/product/rendered/: screen-map.mjs takes every .mjs there for
 * a screen check that names a preview page (GitHub run 48103334750 failed screen-map.test.mjs on it). The map still
 * runs the checks that import it when it changes.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const STYLE_ID = 'rendered-check-app-fonts';

export const APP_FONTS = (() => {
  const css = readFileSync(`${root}src/brand.css`, 'utf8');
  const faces = css.match(/@font-face\s*{[^}]*}/g) ?? [];
  const synthesis = css.match(/html\s*{\s*font-synthesis:[^}]*}/)?.[0];
  if (![/font-family:\s*Tajawal/, /font-family:\s*'Wassel Tajawal'/].every((family) => faces.some((face) => family.test(face))) || !synthesis) throw new Error('appFonts: src/brand.css no longer declares the Tajawal faces and font-synthesis the rendered checks draw in');
  const inline = faces.map((face) => face.replace(/url\("?(\/brand\/fonts\/[^")]+\.woff2)"?\)/g,
    (_, path) => `url(data:font/woff2;base64,${readFileSync(`${root}public${path}`).toString('base64')})`));
  if (inline.some((face) => face.includes('url("/') || face.includes('url(/'))) throw new Error('appFonts: a brand.css font is not a bundled .woff2 under public/brand/fonts');
  return [...inline, synthesis].join('\n');
})();

export const APP_FONT_WEIGHTS = [...new Set((APP_FONTS.match(/font-family:\s*Tajawal;[^}]*font-weight:\s*(\d+)/g) ?? []).map((face) => face.match(/(\d+)$/)[1]))];

/** Runs in the page before its own scripts (an init script): the app's fonts first in its head. */
function addAppFonts({ css, id }) {
  const add = () => {
    if (document.getElementById(id)) return true;
    if (!document.head) return false;
    const style = document.createElement('style');
    style.id = id;
    style.textContent = css;
    document.head.prepend(style);
    return true;
  };
  if (add()) return;
  const watch = new MutationObserver(() => { if (add()) watch.disconnect(); });
  watch.observe(document, { childList: true, subtree: true });
}

/** Every page opened in `context` from now on draws in the app's fonts from its first render. */
export async function withAppFonts(context) {
  await context.addInitScript(addAppFonts, { css: APP_FONTS, id: STYLE_ID });
}

/** Waits until each Tajawal weight of the app's fonts has loaded in the page; throws if the fonts are missing. */
export async function appFontsLoaded(page, label) {
  if (!await page.evaluate((id) => Boolean(document.getElementById(id)), STYLE_ID)) throw new Error(`${label}: the app's fonts were not put in the page (withAppFonts before it opened)`);
  const missing = await page.evaluate(async (weights) => {
    await Promise.all(weights.flatMap((weight) => [document.fonts.load(`${weight} 16px 'Wassel Tajawal'`), document.fonts.load(`${weight} 16px Tajawal`)]));
    await document.fonts.ready;
    const loaded = (family) => [...document.fonts].filter((face) => face.family.replace(/["']/g, '') === family && face.status === 'loaded').map((face) => face.weight);
    // 'Wassel Tajawal' is the copy the screens draw in (with the riyal symbol); plain Tajawal is for documents.
    return weights.filter((weight) => ['Wassel Tajawal', 'Tajawal'].some((family) => !loaded(family).includes(weight)));
  }, APP_FONT_WEIGHTS);
  if (missing.length) throw new Error(`${label}: the app's Tajawal ${missing.join(', ')} did not load, so the page would be checked in another font`);
}
