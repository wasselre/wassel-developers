#!/usr/bin/env node
/**
 * The worker cannot import from src/, so the designer's pure core is copied there,
 * with the product's two fonts embedded so a worker render draws the same glyphs
 * as the browser preview (which loads them from public/brand/fonts).
 *
 *   node scripts/sync-designer-core.mjs           write the copies
 *   node scripts/sync-designer-core.mjs --check   fail when a copy differs
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SOURCE = 'src/lib/studioDesigner/core';
const TARGET = 'worker/src/studioDesigner/core';
const FONTS = 'public/brand/fonts';
const NOTE = (file) => `// GENERATED from ${SOURCE}/${file} by scripts/sync-designer-core.mjs. Edit that file and re-run the script.\n`;

export function expectedCopies() {
  const copies = readdirSync(SOURCE).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .map((file) => ({ file, text: NOTE(file) + readFileSync(join(SOURCE, file), 'utf8').replaceAll('\r\n', '\n') }));
  const b64 = (name) => JSON.stringify(readFileSync(join(FONTS, name)).toString('base64'));
  copies.push({
    file: 'fontData.ts',
    text: `// GENERATED from ${FONTS} by scripts/sync-designer-core.mjs. The product's fonts (SIL Open Font License), embedded for the worker's renders.\n`
      + `export const FONT_TAJAWAL_500_WOFF2 = ${b64('Tajawal-Medium.woff2')};\n`
      + `export const FONT_TAJAWAL_700_WOFF2 = ${b64('Tajawal-Bold.woff2')};\n`
      + `export const FONT_AMIRI_400_WOFF2 = ${b64('Amiri-Regular.woff2')};\n`,
  });
  return copies;
}

if (import.meta.url === `file://${process.argv[1].replaceAll('\\', '/')}` || process.argv[1]?.endsWith('sync-designer-core.mjs')) {
  const check = process.argv.includes('--check');
  const stale = [];
  mkdirSync(TARGET, { recursive: true });
  const expected = expectedCopies();
  for (const { file, text } of expected) {
    const path = join(TARGET, file);
    const current = existsSync(path) ? readFileSync(path, 'utf8').replaceAll('\r\n', '\n') : null;
    if (current === text) continue;
    if (check) stale.push(path);
    else writeFileSync(path, text);
  }
  const extra = readdirSync(TARGET).filter((f) => f.endsWith('.ts') && !expected.some((x) => x.file === f));
  stale.push(...extra.map((f) => `${join(TARGET, f)} (not in the source)`));
  if (stale.length) {
    console.error(`Run node scripts/sync-designer-core.mjs: these copies differ:\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
  console.log(check ? 'Designer core copies match.' : 'Designer core copied.');
}
