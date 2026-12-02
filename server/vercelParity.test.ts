import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * Off Vercel (Cloud Run, docs/cloud-run.md) nothing Vercel provides is there unless the app server
 * provides it. Every Vercel value the runtime reads has a neutral fallback, and the only Vercel
 * package used is @vercel/functions' next(), rewrite() and waitUntil(), which server/app.ts serves.
 */
const root = process.cwd();
function files(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : files(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}
const runtime = [...files('api'), ...files('src'), 'middleware.ts'].map(file => relative(root, join(root, file)).split(sep).join('/'));

/** Reads with no fallback, and why that is right off Vercel. */
const ALLOWED: Record<string, string> = {
  'src/lib/isolation/tiktokAdsRelay.ts': 'Off Vercel, TikTok ads calls go direct; whether Dammam addresses are accepted is sandbox question W2-8.',
};

describe('the runtime off Vercel', () => {
  it('reads no Vercel value without a neutral fallback', () => {
    const bare: string[] = [];
    for (const file of runtime) {
      readFileSync(join(root, file), 'utf8').split('\n').forEach((line, i) => {
        if (/\benv\.VERCEL[A-Z_]*/.test(line) && !/\?\?\s*process\.env\.APP_[A-Z_]+/.test(line) && !ALLOWED[file]) bare.push(`${file}:${i + 1}`);
      });
    }
    expect(bare).toEqual([]);
  });

  it('uses only what the app server provides from @vercel/functions', () => {
    for (const file of runtime) {
      for (const [, names, pkg] of readFileSync(join(root, file), 'utf8').matchAll(/import\s*\{([^}]*)\}\s*from\s*'(@vercel\/[^']+)'/g)) {
        expect(pkg, file).toBe('@vercel/functions');
        for (const name of names.split(',').map(part => part.trim()).filter(Boolean)) expect(['next', 'rewrite', 'waitUntil'], `${file}: ${name}`).toContain(name);
      }
      expect(readFileSync(join(root, file), 'utf8'), file).not.toMatch(/from\s*'@vercel\/(?!functions')/);
    }
  });

  it('keeps vercel.json\'s one timer listed for Cloud Scheduler', () => {
    const crons = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8')).crons as { path: string; schedule: string }[];
    const doc = readFileSync(join(root, 'docs', 'cloud-run.md'), 'utf8');
    for (const cron of crons) expect(doc, cron.path).toContain(`\`${cron.path}\` every`);
  });
});
