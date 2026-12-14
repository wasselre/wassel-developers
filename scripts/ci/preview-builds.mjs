#!/usr/bin/env node
/**
 * Build once (owner, 14 Dec 2026): the screen checks open pages built ahead of time instead of having each check's Vite
 * dev server compile the app's roughly 2,000 modules again, for every page it opens. On GitHub each screens part builds
 * the pages its checks open before it runs them (.github/workflows/ci.yml, job screens).
 *
 * Nothing about a check changes. Each still starts its own Vite dev server with its own configuration and environment,
 * as it always did; with DESIGN_PREVIEW_BUILDS set, the server's plugin (scripts/ci/prebuilt-previews.mjs, added by
 * vite.config.ts) looks
 * for a build of exactly this commit, made with exactly that configuration and the same VITE_ values, and serves its
 * pages and their modules. Everything else (a page or module not built, a configuration or environment nobody built
 * for, any other commit, a changed file) is Vite's, exactly as before: a build only ever saves time. The builds are
 * development builds (React's development build, import.meta.env.DEV true), the same code the dev server runs, in a few
 * files instead of thousands; the browser keeps far fewer responses, so far less of its shared memory on disk
 * (scripts/ci/free-disk.sh).
 *
 *   - What a check needs is read from its source (needsOf): the configuration it starts Vite with (screens.mjs
 *     screenConfigOf), the VITE_ values it gives the server, the .html pages it names, and the /src modules it imports
 *     into the page at run time (built as entries of their own, so the page and the check share one copy of each;
 *     each built page carries an import map to them, withImportMap).
 *     A check read wrongly only runs on Vite as before.
 *   - Pages are served with a <meta name="wassel-built-from"> naming each source module, so a check that asks the
 *     server whether it serves its preview finds the source's name there as before.
 *   - Each server writes which pages it served from the build and which from Vite to `used.log` in the folder.
 *
 *   node scripts/ci/preview-builds.mjs [--only a.mjs,b.mjs] [--out <folder>] [--jobs <n>]
 *   node scripts/ci/preview-builds.mjs --report <folder>    what the servers served from the builds (used.log)
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSETS, buildKey, sourceState, viteValues } from './prebuilt-previews.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const CHECKS = join(root, 'scripts', 'product', 'rendered');
/** Where the built page sets go (each in a folder named by its key) and where the plugin looks by default. */
export const DEFAULT_DIR = join(root, 'node_modules', '.preview-builds');
const APP_CONFIG = 'vite.config.ts';

// ---- What a check needs, from its source -------------------------------------------------------------------------

/** The configuration a check starts Vite with: the app's own, or the one src/dev/screens/…/vite.config.mjs it names. */
export function configOf(source) {
  const named = [...new Set(source.match(/src\/dev\/screens\/[\w./-]*vite\.config\.mjs/g) ?? [])];
  return named.length > 1 ? null : named[0] ?? APP_CONFIG;
}

/**
 * The VITE_ values a check gives its server on top of its own environment ({ name: value }), or null when they cannot
 * be read (a value that is not a plain string, or the project ref, or a URL made of it).
 */
export function envOverridesOf(source) {
  const ref = /\bref\s*=\s*'(fake[a-z0-9]+)'/.exec(source)?.[1] ?? null;
  const overrides = {};
  for (const match of source.matchAll(/\b(VITE_[A-Z0-9_]+)\s*:\s*('(?:[^'\\\n]|\\.)*'|`[^`\n]*`|ref\b)/g)) {
    const [, name, expression] = match;
    let value;
    if (expression === 'ref') value = ref;
    else if (expression.startsWith("'")) value = expression.slice(1, -1).replace(/\\(.)/g, '$1');
    else value = /\$\{(?!ref\})/.test(expression) || (expression.includes('${ref}') && !ref) ? null : expression.slice(1, -1).replaceAll('${ref}', ref);
    if (value === null || (name in overrides && overrides[name] !== value)) return null;
    overrides[name] = value;
  }
  return overrides;
}

/** The root .html pages a check names (only those that exist). */
export function pagesOf(source, pages = rootPages()) {
  const named = new Set([...source.matchAll(/([\w.-]+\.html)\b/g)].map((m) => m[1]));
  return pages.filter((page) => named.has(page));
}

/** The /src modules a check names that no page loads as its entry: what it imports into the page at run time. */
export function runtimeModulesOf(source, entries = pageEntries()) {
  const named = new Set([...source.matchAll(/['"`](\/src\/[\w./-]+\.(?:tsx?|jsx?|mjs))['"`]/g)].map((m) => m[1]));
  return [...named].filter((path) => !entries.has(path) && existsSync(join(root, path))).sort();
}

export function rootPages() {
  return readdirSync(root).filter((name) => name.endsWith('.html')).sort();
}

/** The module scripts of every root page, as served paths. */
export function pageEntries() {
  const entries = new Set();
  for (const page of rootPages()) for (const src of moduleScripts(readFileSync(join(root, page), 'utf8'))) entries.add(src);
  return entries;
}

const moduleScripts = (html) => [...html.matchAll(/<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+)["']/g)].map((m) => m[1]);

/** What one check needs: { file, config, overrides, pages, modules }, or null when it cannot be read. */
export function needsOf(file, source = readFileSync(join(CHECKS, file), 'utf8')) {
  // A check that starts no Vite server of its own (it reads files, or drives another check's) needs no build.
  if (!/vite['"\/, ]+bin['"\/, ]+vite\.js/.test(source)) return null;
  const config = configOf(source);
  const overrides = envOverridesOf(source);
  if (!config || !overrides) return null;
  return { file, config, overrides, pages: pagesOf(source), modules: runtimeModulesOf(source) };
}

// ---- Building --------------------------------------------------------------------------------------------------------

/** The builds the chosen checks need: one per configuration and VITE_ values, with the pages and modules of each. */
export function plan(files, { env = process.env, read = (file) => readFileSync(join(CHECKS, file), 'utf8') } = {}) {
  const builds = new Map();
  const unread = [];
  const base = viteValues(loadEnvValues(env));
  for (const file of files) {
    const needs = needsOf(file, read(file));
    if (!needs || !needs.pages.length) { unread.push(file); continue; }
    const values = { ...base, ...needs.overrides };
    const key = buildKey(needs.config, values);
    const entry = builds.get(key) ?? { key, config: needs.config, overrides: needs.overrides, values, pages: new Set(), modules: new Set(), checks: [] };
    for (const page of needs.pages) entry.pages.add(page);
    for (const module of needs.modules) entry.modules.add(module);
    entry.checks.push(file);
    builds.set(key, entry);
  }
  return { builds: [...builds.values()].map((b) => ({ ...b, pages: [...b.pages].sort(), modules: [...b.modules].sort() })), unread };
}

/** VITE_ values from .env files below the environment's own, as Vite's loadEnv reads them in development mode. */
function loadEnvValues(env) {
  const values = {};
  for (const name of ['.env', '.env.local', '.env.development', '.env.development.local']) {
    let text;
    try { text = readFileSync(join(root, name), 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      const match = /^\s*(?:export\s+)?(VITE_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (match) values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  return { ...values, ...Object.fromEntries(Object.entries(env).filter(([name]) => name.startsWith('VITE_'))) };
}

/** Builds one page set in this process (run as a child: its environment is the check's). */
/**
 * A built page with an import map for the modules a check imports into it at run time: the browser resolves such an
 * import (`import('/src/stores/appStore.ts')` from page.evaluate) to the build's own copy of that module, the one the
 * page itself runs, in that page only. A page Vite serves has no map, so its imports stay Vite's. (The server cannot
 * tell the two apart: the browser sends no Referer for an import made from the check's script.)
 */
export function withImportMap(html, exported) {
  const entries = Object.entries(exported);
  if (!entries.length) return html;
  const map = JSON.stringify({ imports: Object.fromEntries(entries.map(([path, { file }]) => [path, `/${file}`])) });
  const at = /<head\b[^>]*>/i.exec(html);
  if (!at) throw new Error('a built page without <head>');
  const end = at.index + at[0].length;
  return `${html.slice(0, end)}\n    <script type="importmap">${map}</script>${html.slice(end)}`;
}

async function buildOne({ config, pages, modules, out }) {
  const { build, loadConfigFromFile, loadEnv } = await import(join(root, 'node_modules', 'vite', 'dist', 'node', 'index.js'));
  const key = buildKey(config, loadEnv('development', root, 'VITE_'));
  const folder = join(out, key);
  const loaded = await loadConfigFromFile({ command: 'serve', mode: 'development', isSsrBuild: false, isPreview: false }, join(root, config), root, 'silent');
  const entries = {};
  for (const page of pages) entries[page.replace(/\.html$/, '')] = join(root, page);
  modules.forEach((module, i) => { entries[`module-${i}-${module.split('/').pop().replace(/\W+/g, '-')}`] = join(root, module); });
  const exported = {};
  const started = Date.now();
  await build({
    ...loaded.config,
    configFile: false,
    root,
    mode: 'development',
    logLevel: 'warn',
    cacheDir: join(out, '.vite-cache', key),
    plugins: [
      ...(loaded.config.plugins ?? []),
      {
        name: 'wassel-built-from',
        transformIndexHtml: { order: 'pre', handler: (html) => html.replace(/<\/head>/i, `${moduleScripts(html).map((src) => `<meta name="wassel-built-from" content="${src}">`).join('')}</head>`) },
      },
      {
        name: 'wassel-built-modules',
        generateBundle(_, bundle) {
          for (const chunk of Object.values(bundle)) {
            if (chunk.type !== 'chunk' || !chunk.isEntry || !chunk.facadeModuleId) continue;
            const path = `/${relative(root, chunk.facadeModuleId).split('\\').join('/')}`;
            if (modules.includes(path)) exported[path] = { file: chunk.fileName };
          }
        },
      },
    ],
    build: {
      ...(loaded.config.build ?? {}),
      outDir: folder,
      emptyOutDir: true,
      assetsDir: ASSETS,
      copyPublicDir: false,
      minify: false,
      sourcemap: false,
      reportCompressedSize: false,
      chunkSizeWarningLimit: 1e9,
      rollupOptions: { ...(loaded.config.build?.rollupOptions ?? {}), input: entries, preserveEntrySignatures: 'exports-only' },
    },
  });
  const missing = modules.filter((module) => !exported[module]);
  if (missing.length) throw new Error(`no entry chunk for ${missing.join(', ')}`);
  for (const page of pages) writeFileSync(join(folder, page), withImportMap(readFileSync(join(folder, page), 'utf8'), exported));
  const { head } = sourceState(root);
  writeFileSync(join(folder, 'build.json'), `${JSON.stringify({ head, key, config, pages, modules: exported, seconds: Math.round((Date.now() - started) / 1000) }, null, 2)}\n`);
  return { key, seconds: (Date.now() - started) / 1000 };
}

/** Builds every planned set, `jobs` at once, each in its own process with the check's VITE_ values. */
export async function buildAll({ builds, out, jobs, log = console.log }) {
  mkdirSync(out, { recursive: true });
  const results = [];
  const queue = [...builds].sort((a, b) => b.pages.length - a.pages.length);
  const runOne = (b) => new Promise((done) => {
    const started = Date.now();
    // The configuration's project guard (scripts/validate-project-env.mjs) compares the browser's project with the
    // server's: a check that names another fake project names it for both, so the build does too. Only VITE_ values
    // reach the pages.
    const server = {
      ...(b.overrides.VITE_APP_PROJECT_REF ? { APP_PROJECT_REF: b.overrides.VITE_APP_PROJECT_REF } : {}),
      ...(b.overrides.VITE_SUPABASE_URL ? { SUPABASE_URL: b.overrides.VITE_SUPABASE_URL } : {}),
    };
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--one', JSON.stringify({ config: b.config, pages: b.pages, modules: b.modules, out })], {
      cwd: root, env: { ...process.env, ...server, ...b.overrides, NODE_ENV: 'development', NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --max-old-space-size=8192`.trim() }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('close', (code) => {
      const seconds = Math.round((Date.now() - started) / 1000);
      const what = `${b.config === APP_CONFIG ? 'app' : b.config.split('/').at(-2)} ${JSON.stringify(b.overrides)}: ${b.pages.length} page${b.pages.length === 1 ? '' : 's'}${b.modules.length ? ` and ${b.modules.length} module${b.modules.length === 1 ? '' : 's'}` : ''} for ${b.checks.join(', ')}`;
      if (code === 0) log(`built ${b.key} in ${seconds} s: ${what}`);
      else {
        // A build that fails only costs time: its checks run on Vite, which reports any real error itself.
        rmSync(join(out, b.key), { recursive: true, force: true });
        log(`could not build ${b.key} (${seconds} s; its checks run on Vite): ${what}\n${output.trim().split('\n').slice(-15).join('\n')}`);
      }
      results.push({ key: b.key, ok: code === 0, seconds });
      done();
    });
  });
  const running = new Set();
  for (const b of queue) {
    const task = runOne(b).then(() => running.delete(task));
    running.add(task);
    if (running.size >= jobs) await Promise.race(running);
  }
  await Promise.all(running);
  rmSync(join(out, '.vite-cache'), { recursive: true, force: true });
  return results;
}

/** used.log in a few lines: pages served from a build, pages Vite served, and servers that found no build to use. */
export function report(text) {
  const built = new Set(); const vite = new Set(); const without = new Set();
  for (const line of text.split('\n')) {
    const [, , ...rest] = line.split(' ');
    const what = rest.join(' ');
    if (what.startsWith('built ')) built.add(what.slice(6));
    else if (what.startsWith('not built ')) vite.add(what.slice(10).replace(/: Vite serves it$/, ''));
    else if (what.startsWith('none for ') || what.startsWith('stale ')) without.add(what.replace(/: Vite serves everything$/, ''));
  }
  const list = (set) => [...set].sort().join(', ');
  return [
    `Pages served from the build made once: ${built.size}${built.size ? ` (${list(built)})` : ''}.`,
    ...(vite.size ? [`Pages Vite served as before (not built): ${list(vite)}.`] : []),
    ...(without.size ? [`Servers that used no build: ${list(without)}.`] : []),
  ].join('\n');
}

async function main(args) {
  if (args[0] === '--report') {
    const log = join(resolve(args[1] ?? DEFAULT_DIR), 'used.log');
    console.log(existsSync(log) ? report(readFileSync(log, 'utf8')) : 'No build was used: every page came from Vite.');
    return;
  }
  if (args[0] === '--one') {
    const { key, seconds } = await buildOne(JSON.parse(args[1]));
    console.log(`${key} ${seconds.toFixed(1)} s`);
    return;
  }
  const value = (name) => { const i = args.indexOf(name); return i === -1 ? null : args[i + 1]; };
  const out = resolve(value('--out') ?? DEFAULT_DIR);
  const all = readdirSync(CHECKS).filter((name) => name.endsWith('.mjs')).sort();
  const only = value('--only');
  const files = only ? [...new Set(only.split(/[|,]/).map((name) => name.trim().replace(/ \(\w+\)$/, '')).filter(Boolean))] : all;
  const unknown = files.filter((file) => !all.includes(file));
  if (unknown.length) throw new Error(`Not screen checks: ${unknown.join(', ')}`);
  // Each build takes up to about 3 GB: no more at once than the memory and cores allow.
  const jobs = Number(value('--jobs') ?? Math.max(1, Math.min(cpus().length, Math.floor(totalmem() / (3.5 * 1024 ** 3)))));
  const { builds, unread } = plan(files);
  const started = Date.now();
  console.log(`${builds.length} page set${builds.length === 1 ? '' : 's'} to build for ${files.length - unread.length} of ${files.length} checks, ${jobs} at once.${unread.length ? ` On Vite as before (what they need is not read from their source): ${unread.join(', ')}.` : ''}`);
  rmSync(out, { recursive: true, force: true });
  const results = await buildAll({ builds, out, jobs });
  const failed = results.filter((r) => !r.ok).length;
  console.log(`Built ${results.length - failed} of ${results.length} in ${Math.round((Date.now() - started) / 1000)} s${failed ? ` (${failed} not built: their checks run on Vite)` : ''}.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
