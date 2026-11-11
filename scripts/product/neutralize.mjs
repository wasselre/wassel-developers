#!/usr/bin/env node
/**
 * Renames the selected source company's names to the product's neutral names.
 *
 *   node scripts/product/neutralize.mjs [--source alkhoyool|marketers] --tree
 *   node scripts/product/neutralize.mjs [--source alkhoyool|marketers] --patch in out
 *   node scripts/product/neutralize.mjs [--source alkhoyool|marketers] --check
 *
 * --tree rewrites tracked text files and paths, --patch rewrites a patch, and --check
 * reports name collisions without changing anything. The default source is alkhoyool.
 * Ordered text rules and company-fact patterns live in scripts/product/sources/<name>.json.
 * Words the rules cannot place (legal text, brand copy, company facts) are handled by hand,
 * and scripts/product/check-neutral.mjs fails while any of them remain.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

const BINARY = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|pdf|mp4|zip)$/i;
// The contract and the source rules name source repositories on purpose, so leave them alone.
const SELF = ['scripts/product/neutralize.mjs', 'scripts/product/check-neutral.mjs', 'scripts/product/check-neutral.test.mjs', 'AGENTS.md'];
const SOURCES_DIR = new URL('./sources/', import.meta.url);
const sourceCache = new Map();
const ruleCache = new Map();

export function readSource(name) {
  if (!/^[a-z][a-z0-9_-]*$/.test(name ?? '')) throw new Error(`Unknown neutralization source: ${name ?? ''}`);
  if (sourceCache.has(name)) return sourceCache.get(name);
  const document = JSON.parse(readFileSync(new URL(`${name}.json`, SOURCES_DIR), 'utf8'));
  if (!Array.isArray(document.textRules) || !Array.isArray(document.facts)) {
    throw new Error(`Source ${name} must have textRules and facts arrays`);
  }
  sourceCache.set(name, document);
  return document;
}

export function listSources() {
  return readdirSync(SOURCES_DIR).filter((file) => file.endsWith('.json')).sort()
    .map((file) => readSource(file.slice(0, -5)));
}

export function textRulesFor(source = 'alkhoyool') {
  if (ruleCache.has(source)) return ruleCache.get(source);
  const rules = readSource(source).textRules.map((rule) => [new RegExp(rule.source, rule.flags), rule.replacement]);
  ruleCache.set(source, rules);
  return rules;
}

/** The default export retains the original Alkhoyool rule order and replacements. */
export const TEXT_RULES = textRulesFor();

export const neutralizeText = (text, source = 'alkhoyool') => textRulesFor(source)
  .reduce((out, [from, to]) => out.replace(from, to), text);

export function neutralizePath(path, source = 'alkhoyool') {
  readSource(source);
  if (source !== 'alkhoyool') return path;
  return path
    .replace(/(\d{14})_alkhoyool_/g, '$1_')
    .replace(/alkhoyool-/g, 'app-')
    .replace(/alkhoyool([A-Z])/g, 'app$1')
    .replace(/Alkhoyool([A-Z])/g, 'App$1')
    .replace(/alkhoyool/g, 'app');
}

const tracked = () => execFileSync('git', ['ls-files'], { maxBuffer: 1 << 28 }).toString().trim().split('\n');

function readable(file) {
  if (BINARY.test(file) || SELF.includes(file) || file.startsWith('scripts/product/sources/') || !existsSync(file)) return null;
  const buffer = readFileSync(file);
  return buffer.includes(0) ? null : buffer.toString('utf8');
}

function check(source) {
  const words = source === 'alkhoyool'
    ? /\b(?:alkhoyool_|alk_|alkhoyool[A-Z]|Alkhoyool[A-Z]|alk[A-Z]|Alk[A-Z])[A-Za-z0-9_]*/g
    : /$^/g;
  const existing = /\b(?:app_|app[A-Z]|App[A-Z])[A-Za-z0-9_]*/g;
  const sources = new Map();
  const present = new Set();
  for (const file of tracked()) {
    const text = readable(file);
    if (text === null) continue;
    for (const [word] of text.matchAll(words)) {
      const mapped = neutralizeText(word, source);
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
    const mapped = neutralizePath(file, source);
    if (paths.has(mapped)) { problems += 1; console.log(`path ${mapped} <- ${paths.get(mapped)}, ${file}`); }
    paths.set(mapped, file);
  }
  console.log(`${problems} collision(s) across ${sources.size} renamed names`);
  return problems;
}

function rewriteTree(source) {
  let changed = 0;
  for (const file of tracked()) {
    const text = readable(file);
    if (text === null) continue;
    const next = neutralizeText(text, source);
    if (next !== text) { writeFileSync(file, next); changed += 1; }
  }
  let moved = 0;
  for (const file of tracked()) {
    const next = neutralizePath(file, source);
    if (next === file || !existsSync(file)) continue;
    mkdirSync(dirname(next), { recursive: true });
    execFileSync('git', ['mv', file, next]);
    moved += 1;
  }
  console.log(`rewrote ${changed} files, moved ${moved}`);
}

function rewritePatch(input, output, source) {
  writeFileSync(output, neutralizeText(readFileSync(input, 'utf8'), source));
  console.log(`wrote ${output}`);
}

function main(argv) {
  let source = 'alkhoyool';
  const args = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--source') {
      source = argv[i + 1];
      if (!source) { console.error('Use --source alkhoyool|marketers'); process.exit(2); }
      readSource(source);
      i += 1;
    } else args.push(argv[i]);
  }
  const [mode, ...rest] = args;
  if (mode === '--check') process.exit(check(source) ? 1 : 0);
  else if (mode === '--tree') { if (check(source)) process.exit(1); rewriteTree(source); }
  else if (mode === '--patch' && rest.length === 2) rewritePatch(rest[0], rest[1], source);
  else { console.error('Use [--source alkhoyool|marketers] --check, --tree or --patch <in> <out>'); process.exit(2); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
