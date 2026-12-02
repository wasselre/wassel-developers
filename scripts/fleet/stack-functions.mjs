#!/usr/bin/env node
/**
 * Edge Functions for a company's own Supabase stack in Dammam (docs/cloud-run.md).
 *
 * Hosted Supabase bundles each function when `supabase functions deploy` sends it. A self-run stack
 * runs the files in its functions folder as they are, and our functions import files outside their
 * own folder (../../../config/*.json, ../_shared/, and control's functions ../../../../supabase/...).
 * So each function is bundled here into one file, with npm:, jsr:, node: and https: imports left
 * for the stack's edge runtime to fetch, exactly as hosted Supabase leaves them.
 *
 *   node scripts/fleet/stack-functions.mjs --out <dir>            the company functions (supabase/functions)
 *   node scripts/fleet/stack-functions.mjs --out <dir> --control  control's functions (control/supabase/functions)
 *
 * Each lands in <dir>/<name>/index.ts. That folder replaces the stack's functions folder (the compose
 * stack's volumes/functions), and the functions container restarts. Its "main" function routes to them.
 */
import { build } from 'esbuild';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

/** The function folders: every folder but _shared, with an index.ts. */
export function functionNames(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_') && existsSync(join(dir, entry.name, 'index.ts')))
    .map((entry) => entry.name).sort();
}

/** One function as one file: local imports (TypeScript, JSON, .mjs) inlined, remote ones left as they are. */
export async function bundleFunction(entry, outfile) {
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    external: ['npm:*', 'jsr:*', 'node:*', 'https://*', 'http://*'],
    loader: { '.json': 'json' },
    logLevel: 'warning',
    legalComments: 'none',
  });
  return readFileSync(outfile, 'utf8');
}

/** Bundles every function of one stack into <out>/<name>/index.ts and returns their names. */
export async function bundleAll(out, { control = false } = {}) {
  const dir = join(root, control ? 'control/supabase/functions' : 'supabase/functions');
  const names = functionNames(dir);
  for (const name of names) {
    mkdirSync(join(out, name), { recursive: true });
    const code = await bundleFunction(join(dir, name, 'index.ts'), join(out, name, 'index.ts'));
    // Nothing relative may remain: the stack's folder holds only these files.
    const relative = [...code.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => m[1]);
    if (relative.length) throw new Error(`${name} still imports ${relative.join(', ')}`);
    if (!/Deno\.serve\(/.test(code)) throw new Error(`${name} does not serve requests`);
  }
  return names;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const out = args[args.indexOf('--out') + 1];
  if (!args.includes('--out') || !out) { console.error('Pass --out <dir> (and --control for control\'s functions).'); process.exit(2); }
  const names = await bundleAll(resolve(out), { control: args.includes('--control') });
  console.log(`bundled ${names.length} functions into ${out}: ${names.join(', ')}`);
}
