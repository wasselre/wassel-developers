/**
 * A brochure's HTML (layouts.ts) to a vector PDF and one JPEG preview per page, with Chromium on the AI
 * worker (its image carries Chromium and the fonts). Ported from the source system. The fit script runs
 * first: it shrinks type that does not fit and reports what still overflows, so a page never prints cut-off
 * words without the person knowing. The page loads only data: URIs: the browser draws without the network.
 */
import { chromium } from 'playwright-core';
import { brochureHtml, FIT_SCRIPT, PAGE_PX, type BrochureLook, type BrochureTheme, type RenderPage } from './layouts.js';

export interface FitNote { page: number; over?: number; shrunk?: number }
export interface Rendered { pdf: Buffer; previews: Buffer[]; fit: FitNote[] }

const race = <T>(p: Promise<T>, ms: number, what: string) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} timed out after ${Math.round(ms / 1000)}s`)), ms))]);

export async function renderBrochure(pages: RenderPage[], theme: BrochureTheme, orientation: 'portrait' | 'landscape', look: BrochureLook): Promise<Rendered> {
  const { w, h } = PAGE_PX[orientation];
  const html = brochureHtml(pages, theme, orientation, look);
  const executablePath = process.env.CHROMIUM_PATH || '/usr/bin/chromium-browser';
  const browser = await chromium.launch({
    executablePath, headless: true, timeout: 60_000,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--font-render-hinting=none'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1.5 });
    // Nothing the page asks for may leave the machine: only data: URIs are embedded.
    await page.route('**/*', (route) => (route.request().url().startsWith('data:') ? route.continue() : route.abort()));
    await page.setContent(html, { waitUntil: 'load', timeout: 60_000 });
    await page.evaluate('document.fonts.ready.then(() => true)');
    const fit = (await page.evaluate(FIT_SCRIPT)) as FitNote[];
    const previews: Buffer[] = [];
    for (let i = 1; i <= pages.length; i++) {
      previews.push(Buffer.from(await race(page.locator(`#p${i}`).screenshot({ type: 'jpeg', quality: 82 }), 30_000, `page ${i} preview`)));
    }
    const pdf = await race(page.pdf({ width: `${w}px`, height: `${h}px`, printBackground: true, margin: { top: '0', right: '0', bottom: '0', left: '0' } }), 90_000, 'brochure pdf');
    return { pdf: Buffer.from(pdf), previews, fit };
  } finally {
    await browser.close().catch((e: unknown) => console.error('[brochures] browser close failed:', e instanceof Error ? e.message : String(e)));
  }
}
