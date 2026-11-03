/**
 * Composition → pixels, with the same renderer the browser previews with
 * (core/renderHtml.ts) and the same font files (core/fontData.ts, generated from
 * public/brand/fonts). Pictures and the company's logo are embedded as data URIs,
 * so a render never depends on the network.
 *
 * Runs on the designer's own machine (chromium; 2 GB). One browser per job, closed
 * at the end of it.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createHash } from 'node:crypto';
import {
  MEASURE_SCRIPT, renderCompositionHtml,
  type Composition, type ImageSource, type MeasureResult, type RenderAssets,
} from './core/index.js';
import { FONT_AMIRI_400_WOFF2, FONT_TAJAWAL_500_WOFF2, FONT_TAJAWAL_700_WOFF2 } from './core/fontData.js';
import { downloadFile, getPicture } from './context.js';
import { toJpeg } from './img.js';

const FONT_CSS = [
  `@font-face{font-family:'Tajawal';font-weight:500;font-style:normal;font-display:block;src:url(data:font/woff2;base64,${FONT_TAJAWAL_500_WOFF2}) format('woff2')}`,
  `@font-face{font-family:'Tajawal';font-weight:700;font-style:normal;font-display:block;src:url(data:font/woff2;base64,${FONT_TAJAWAL_700_WOFF2}) format('woff2')}`,
  `@font-face{font-family:'Amiri';font-weight:400;font-style:normal;font-display:block;src:url(data:font/woff2;base64,${FONT_AMIRI_400_WOFF2}) format('woff2')}`,
].join('\n');

/** A picture the designer made (more sky) lives in its own bucket; every other id is a project file. */
const SKY_PREFIX = 'sky:';

/** Pictures for one job, downloaded once and embedded. */
export class ImageCache {
  private uris = new Map<string, string>();
  constructor(private sb: SupabaseClient) {}

  async ensure(fileIds: string[]): Promise<void> {
    for (const id of fileIds) {
      if (this.uris.has(id)) continue;
      const bytes = id.startsWith(SKY_PREFIX) ? await getPicture(this.sb, id.slice(SKY_PREFIX.length)) : (await downloadFile(this.sb, id)).bytes;
      const jpeg = await toJpeg(bytes, 90, 2400);
      this.uris.set(id, `data:image/jpeg;base64,${jpeg.toString('base64')}`);
    }
  }

  url(src: ImageSource): string | null {
    return this.uris.get(src.fileId) ?? null;
  }

  /** A picture made during this job (more sky), so it is drawn without a download. */
  put(fileId: string, jpeg: Buffer): void {
    this.uris.set(fileId, `data:image/jpeg;base64,${jpeg.toString('base64')}`);
  }

  /** The exact bytes the renderer draws, for checks that look at the picture itself. */
  bytes(fileId: string): Buffer | null {
    const uri = this.uris.get(fileId);
    return uri ? Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64') : null;
  }
}

/** What the renderer draws with: the product's fonts, the job's pictures and the company's logo (null: an empty box). */
export function workerAssets(images: ImageCache, logoDataUri: string | null): RenderAssets {
  return {
    fontFaceCss: FONT_CSS,
    logoUrl: () => logoDataUri,
    imageUrl: (src) => images.url(src),
  };
}

export function imageIdsOf(comp: Composition): string[] {
  return comp.elements.filter((e) => e.kind === 'image').map((e) => (e.kind === 'image' ? e.src.fileId : '')).filter(Boolean);
}

export class Renderer {
  private browser: Browser | null = null;
  private page: Page | null = null;

  async open(): Promise<void> {
    if (this.browser) return;
    const executablePath = process.env.CHROMIUM_PATH || '/usr/bin/chromium-browser';
    // Same flags as unitPdf.ts: no --single-process (crashes), no --disable-software-rasterizer (hangs).
    this.browser = await chromium.launch({
      executablePath, headless: true, timeout: 60_000,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--font-render-hinting=none'],
    });
  }

  async close(): Promise<void> {
    const b = this.browser;
    this.browser = null;
    this.page = null;
    if (b) await b.close().catch((e: unknown) => console.error('[studio-designer] browser close failed', e));
  }

  private async pageFor(w: number, h: number): Promise<Page> {
    await this.open();
    if (this.page) {
      await this.page.setViewportSize({ width: w, height: h });
      return this.page;
    }
    const ctx = await this.browser!.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    this.page = await ctx.newPage();
    return this.page;
  }

  /** Lay out the HTML and measure it (no screenshot). */
  async measure(comp: Composition, assets: RenderAssets): Promise<{ measure: MeasureResult; html: string }> {
    const html = renderCompositionHtml(comp, assets, { mode: 'export', title: comp.format });
    const page = await this.pageFor(comp.width, comp.height);
    await page.setContent(html, { waitUntil: 'load', timeout: 45_000 });
    await page.evaluate('document.fonts.ready');
    await page.evaluate('Promise.all(Array.from(document.images).map((i) => i.decode().catch(() => null)))');
    const measure = (await page.evaluate(MEASURE_SCRIPT)) as MeasureResult;
    return { measure, html };
  }

  /** Measure, then capture the exact pixels as PNG. */
  async render(comp: Composition, assets: RenderAssets): Promise<{ png: Buffer; measure: MeasureResult; htmlHash: string }> {
    const { measure, html } = await this.measure(comp, assets);
    const page = this.page!;
    const shot = await Promise.race([
      page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: comp.width, height: comp.height } }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('screenshot timed out after 45s')), 45_000)),
    ]);
    return { png: Buffer.from(shot), measure, htmlHash: createHash('sha256').update(html).digest('hex').slice(0, 32) };
  }
}
