#!/usr/bin/env node
/**
 * Renames the source company's names to the product's neutral names.
 *
 *   node scripts/product/neutralize.mjs --tree            rewrite every tracked text file and path
 *   node scripts/product/neutralize.mjs --patch in out    rewrite a patch taken from the source repository
 *   node scripts/product/neutralize.mjs --check           report name collisions, change nothing
 *
 * The rules are the product's only record of the mapping, so changes from the source
 * repository pass through the same rules before they are applied here. Words the rules
 * cannot place (legal text, brand copy, company facts) are handled by hand, and
 * scripts/product/check-neutral.mjs fails while any of them remain.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

const BINARY = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|pdf|mp4|zip)$/i;
// The contract names the source repository on purpose, so the rules leave it alone.
const SELF = ['scripts/product/neutralize.mjs', 'scripts/product/check-neutral.mjs', 'AGENTS.md'];

/** Order matters: hosts and whole phrases first, then prefixes, then bare words. */
export const TEXT_RULES = [
  [/alkhoyool-os-wassel1\.vercel\.app/g, 'wassel-developers.vercel.app'],
  [/alkhoyool-os\.vercel\.app/g, 'wassel-developers.vercel.app'],
  [/alkhoyool\.wassel\.re/g, 'demo.app.wassel.re'],
  [/Alkhoyool OS/g, 'Wassel for Developers'],
  [/alkhoyool-os/g, 'wassel-developers'],
  [/(\d{14})_alkhoyool_/g, '$1_'],
  [/\bALKHOYOOL_/g, 'APP_'],
  [/\bALKHOYOOL\b/g, 'APP'],
  [/\bALK_/g, 'APP_'],
  [/\balkhoyool_/g, 'app_'],
  [/_alkhoyool_/g, '_app_'],
  // Custom settings such as alkhoyool.inventory_action; never file names or domains.
  [/\balkhoyool\.(?!com\b|ts\b|test\b|tsx\b|md\b|sa\b)([a-z_]+)/g, 'app.$1'],
  [/\balkhoyool-/g, 'app-'],
  [/\balkhoyool([A-Z])/g, 'app$1'],
  [/\bAlkhoyool([A-Z])/g, 'App$1'],
  [/\balk_/g, 'app_'],
  [/\balk-/g, 'app-'],
  [/\balk([A-Z])/g, 'app$1'],
  [/\bAlk([A-Z])/g, 'App$1'],
  [/\balkhoyool\b/g, 'app'],
];

export const neutralizeText = (text) => TEXT_RULES.reduce((out, [from, to]) => out.replace(from, to), text);

export const neutralizePath = (path) => path
  .replace(/(\d{14})_alkhoyool_/g, '$1_')
  .replace(/alkhoyool-/g, 'app-')
  .replace(/alkhoyool([A-Z])/g, 'app$1')
  .replace(/Alkhoyool([A-Z])/g, 'App$1')
  .replace(/alkhoyool/g, 'app');

const tracked = () => execFileSync('git', ['ls-files'], { maxBuffer: 1 << 28 }).toString().trim().split('\n');

function readable(file) {
  if (BINARY.test(file) || SELF.includes(file) || !existsSync(file)) return null;
  const buffer = readFileSync(file);
  return buffer.includes(0) ? null : buffer.toString('utf8');
}

function check() {
  const words = /\b(?:alkhoyool_|alk_|alkhoyool[A-Z]|Alkhoyool[A-Z]|alk[A-Z]|Alk[A-Z])[A-Za-z0-9_]*/g;
  const existing = /\b(?:app_|app[A-Z]|App[A-Z])[A-Za-z0-9_]*/g;
  const sources = new Map();
  const present = new Set();
  for (const file of tracked()) {
    const text = readable(file);
    if (text === null) continue;
    for (const [word] of text.matchAll(words)) {
      const mapped = neutralizeText(word);
      if (mapped === 'app_') continue; // a bare prefix in a pattern, not a name
      if (!sources.has(mapped)) sources.set(mapped, new Set());
      sources.get(mapped).add(word);
    }
    for (const [word] of text.matchAll(existing)) present.add(word);
  }
  let problems = 0;
  for (const [mapped, from] of sources) {
    if (from.size > 1 || present.has(mapped)) {
      problems += 1;
      console.log(`${mapped} <- ${[...from].join(', ')}${present.has(mapped) ? ' (already exists)' : ''}`);
    }
  }
  const paths = new Map();
  for (const file of tracked()) {
    const mapped = neutralizePath(file);
    if (paths.has(mapped)) { problems += 1; console.log(`path ${mapped} <- ${paths.get(mapped)}, ${file}`); }
    paths.set(mapped, file);
  }
  console.log(`${problems} collision(s) across ${sources.size} renamed names`);
  return problems;
}

function rewriteTree() {
  let changed = 0;
  for (const file of tracked()) {
    const text = readable(file);
    if (text === null) continue;
    const next = neutralizeText(text);
    if (next !== text) { writeFileSync(file, next); changed += 1; }
  }
  let moved = 0;
  for (const file of tracked()) {
    const next = neutralizePath(file);
    if (next === file || !existsSync(file)) continue;
    mkdirSync(dirname(next), { recursive: true });
    execFileSync('git', ['mv', file, next]);
    moved += 1;
  }
  console.log(`rewrote ${changed} files, moved ${moved}`);
}

function rewritePatch(input, output) {
  writeFileSync(output, neutralizeText(readFileSync(input, 'utf8')));
  console.log(`wrote ${output}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === '--check') process.exit(check() ? 1 : 0);
  else if (mode === '--tree') { if (check()) process.exit(1); rewriteTree(); }
  else if (mode === '--patch' && rest.length === 2) rewritePatch(rest[0], rest[1]);
  else { console.error('Use --check, --tree or --patch <in> <out>'); process.exit(2); }
}
