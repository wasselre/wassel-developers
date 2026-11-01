#!/usr/bin/env node
/**
 * The worker cannot import from src/, so the writer's pure core is copied there.
 *
 *   node scripts/sync-writer-core.mjs           write the copies
 *   node scripts/sync-writer-core.mjs --check   fail when a copy differs
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SOURCE = 'src/lib/studioWriter/core';
const TARGET = 'worker/src/studioWriter/core';
const NOTE = (file) => `// GENERATED from ${SOURCE}/${file} by scripts/sync-writer-core.mjs. Edit that file and re-run the script.\n`;

export function expectedCopies() {
  return readdirSync(SOURCE).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .map((file) => ({ file, text: NOTE(file) + readFileSync(join(SOURCE, file), 'utf8').replaceAll('\r\n', '\n') }));
}

if (import.meta.url === `file://${process.argv[1].replaceAll('\\', '/')}` || process.argv[1]?.endsWith('sync-writer-core.mjs')) {
  const check = process.argv.includes('--check');
  const stale = [];
  mkdirSync(TARGET, { recursive: true });
  for (const { file, text } of expectedCopies()) {
    const path = join(TARGET, file);
    const current = existsSync(path) ? readFileSync(path, 'utf8').replaceAll('\r\n', '\n') : null;
    if (current === text) continue;
    if (check) stale.push(path);
    else writeFileSync(path, text);
  }
  if (stale.length) {
    console.error(`Run node scripts/sync-writer-core.mjs: these copies differ:\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
  console.log(check ? 'Writer core copies match.' : 'Writer core copied.');
}
