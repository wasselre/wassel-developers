#!/usr/bin/env node
/**
 * Which screen checks (scripts/product/rendered/*.mjs) a change can reach, so a diff runs only those (verify.mjs, the
 * cloud ship checks). Owner-approved 6 Dec 2026: never drop a check to save money, so every doubt runs them all.
 *
 * The map: each check, the preview pages it opens (any `*-preview.html` named in the check or in the local modules it
 * imports), and every file those pages' module scripts import, followed by esbuild (CSS @imports, `?raw` imports and
 * an `import.meta.glob` folder included). A check's own file and the local modules it imports (fixtures, a sibling
 * check) belong to it as well.
 *
 * All checks run when:
 *   - there is no diff to read (no merge base, or --full);
 *   - a changed file is shared by every screen (SHARED below: the standard components, src/index.css, the layout,
 *     the router, access, the screen runners, Vite and package settings);
 *   - a changed file under src/, public/ or scripts/product/, or a page at the top of the repository, is in no check's
 *     map (a fixture fetched at run time, a type-only module, a deleted file): outside the map means unknown;
 *   - the map cannot be built (esbuild fails, a check names no preview page, a page has no module script).
 * Migration releases and the nightly run use --full, so they run everything. Tests (*.test.*) never reach a screen.
 *
 *   node scripts/product/screen-map.mjs [files...]   prints the chosen checks (or the reason for all) for those files
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRoot = fileURLToPath(new URL('../..', import.meta.url));

/** Changes every screen depends on: they run all checks. Prefixes, or exact files. */
export const SHARED = [
  'src/components/ui/standard/', 'src/index.css', 'src/main.tsx', 'src/App.tsx', 'src/components/layout/', 'src/lib/access/',
  'scripts/product/check-design-rendered.mjs', 'scripts/product/check-design-screens.mjs', 'scripts/product/screen-map.mjs',
  'scripts/ci/screens.mjs', 'vite.config.ts', 'package.json', 'package-lock.json', 'tsconfig', 'tailwind.config', 'postcss.config',
  '.env.example',
];

const toPosix = (path) => path.split(sep).join('/');
const isShared = (file) => SHARED.some((prefix) => file === prefix || file.startsWith(prefix));
const isTest = (file) => /\.test\.[cm]?[jt]sx?$/.test(file) || file.includes('/__tests__/');
/** A file that could change what a screen shows or how a check runs, when no map holds it. */
const couldReachScreens = (file) => !isTest(file) && !file.endsWith('.md')
  && (file.startsWith('src/') || file.startsWith('public/') || file.startsWith('scripts/product/') || /^[^/]+\.html$/.test(file));

const ASSET_LOADERS = Object.fromEntries(['.png', '.svg', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico', '.woff', '.woff2', '.ttf',
  '.otf', '.pdf', '.sql', '.md', '.txt', '.csv', '.wasm', '.data', '.mp3', '.mp4', '.webm'].map((ext) => [ext, 'empty']));

/** Every file under a folder (repository-relative), for an `import.meta.glob` whose matches esbuild does not follow. */
function filesUnder(root, folder) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { if (name !== 'node_modules') walk(path); } else out.push(toPosix(relative(root, path)));
    }
  };
  if (existsSync(folder)) walk(folder);
  return out;
}

/** The static folder of each `import.meta.glob('...')` pattern in a file. */
function globFolders(root, file) {
  const text = readFileSync(join(root, file), 'utf8');
  return [...text.matchAll(/import\.meta\.glob\(\s*(\[[^\]]*\]|['"`][^'"`]+['"`])/g)].flatMap((match) =>
    [...match[1].matchAll(/['"`]([^'"`]+)['"`]/g)].map(([, pattern]) => {
      const stem = pattern.split(/[*{[?]/)[0];
      const base = pattern.startsWith('/') ? join(root, stem) : resolve(dirname(join(root, file)), stem);
      return stem.endsWith('/') || !stem ? base : dirname(base);
    }));
}

/** The files esbuild reaches from these entries, per entry, repository-relative and outside node_modules. */
async function reach(esbuild, root, entries, platform) {
  if (!entries.length) return {};
  const result = await esbuild.build({
    entryPoints: entries.map((entry) => join(root, entry)), bundle: true, write: false, metafile: true, splitting: false,
    outdir: join(root, 'node_modules', '.screen-map'), outbase: root, platform, format: 'esm', logLevel: 'silent',
    // Paths in the metafile are relative to absWorkingDir. npm packages are left out: only the repository's files count.
    absWorkingDir: root, jsx: 'automatic', alias: { '@': join(root, 'src') }, loader: ASSET_LOADERS, packages: 'external',
    plugins: [{
      name: 'screen-map',
      setup(build) {
        // Vite and public/ serve CSS's bare and absolute references (tailwindcss, /brand/fonts/...); relative @imports stay.
        build.onResolve({ filter: /.*/ }, (args) => ((args.kind === 'import-rule' || args.kind === 'url-token') && !args.path.startsWith('.')
          ? { path: args.path, external: true } : undefined));
        // `?raw`, `?url` and similar: the file itself.
        build.onResolve({ filter: /\?/ }, (args) => ({ path: resolve(args.path.startsWith('/') ? root : args.resolveDir, `.${args.path.startsWith('/') ? '' : '/'}${args.path.split('?')[0]}`) }));
        // A root path (/src/..., as a check's page.evaluate imports a module through Vite) is the repository's file.
        build.onResolve({ filter: /^\/(src|public)\// }, (args) => ({ path: join(root, args.path) }));
      },
    }],
  });
  // Every module an entry imports, followed through the whole import graph: Vite's dev server loads each one, even
  // one a production bundle would shake out.
  const graph = result.metafile.inputs;
  const byEntry = {};
  for (const entry of entries) {
    const files = new Set();
    const queue = [entry];
    while (queue.length) {
      const file = queue.pop();
      if (files.has(file) || !graph[file]) continue;
      files.add(file);
      for (const edge of graph[file].imports) if (!edge.external && !edge.path.includes('node_modules/')) queue.push(toPosix(edge.path));
    }
    if (!files.size) throw new Error(`esbuild did not load ${entry}`);
    for (const file of [...files]) {
      if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
      for (const folder of globFolders(root, file)) for (const match of filesUnder(root, folder)) files.add(match);
    }
    byEntry[entry] = files;
  }
  return byEntry;
}

/**
 * Builds the map: { checks: [names], owners: Map<file, Set<check>> } or { error } when any part cannot be mapped.
 */
export async function buildScreenMap(start = defaultRoot) {
  const root = realpathSync(start);
  const folder = join(root, 'scripts', 'product', 'rendered');
  const checks = readdirSync(folder).filter((name) => name.endsWith('.mjs')).sort();
  try {
    const esbuild = await import('esbuild');
    const owners = new Map();
    const own = (file, check) => (owners.get(file) ?? owners.set(file, new Set()).get(file)).add(check);
    const scripts = checks.map((name) => `scripts/product/rendered/${name}`);
    const nodeSide = await reach(esbuild, root, scripts, 'node');
    const pagesOf = {};
    for (const [index, check] of checks.entries()) {
      const local = nodeSide[scripts[index]] ?? new Set([scripts[index]]);
      local.add(scripts[index]);
      for (const file of local) own(file, check);
      const pages = new Set();
      for (const file of local) {
        if (!/\.[cm]?js$/.test(file)) continue;
        for (const [page] of readFileSync(join(root, file), 'utf8').matchAll(/[a-z0-9-]+-preview\.html/g)) if (existsSync(join(root, page))) pages.add(page);
      }
      if (!pages.size) return { error: `${check} names no preview page that exists` };
      pagesOf[check] = [...pages];
    }
    const entriesOf = {};
    for (const page of new Set(Object.values(pagesOf).flat())) {
      const sources = [...readFileSync(join(root, page), 'utf8').matchAll(/<script\b[^>]*\btype="module"[^>]*\bsrc="\/([^"]+)"/g)].map((match) => match[1]);
      if (!sources.length) return { error: `${page} has no module script` };
      entriesOf[page] = sources;
    }
    const browserSide = await reach(esbuild, root, [...new Set(Object.values(entriesOf).flat())], 'browser');
    for (const check of checks) {
      for (const page of pagesOf[check]) {
        own(page, check);
        for (const entry of entriesOf[page]) for (const file of browserSide[entry] ?? [entry]) own(file, check);
      }
    }
    return { checks, owners };
  } catch (error) {
    const detail = error?.errors?.slice(0, 3).map((item) => `${item.location?.file ?? ''} ${item.text}`.trim()).join('; ');
    return { checks, error: `the screen map could not be built: ${detail || error?.message || error}` };
  }
}

/**
 * Whether any changed file could reach a screen check at all, decided without building the map (and without esbuild,
 * so before `npm ci`): false only for a known diff of files no screen can load (docs, tests, the server, migrations).
 */
export function mayReachScreens(changed) {
  return !changed || changed.some((file) => !isTest(file) && (isShared(file) || couldReachScreens(file)));
}

/**
 * The checks a change reaches. `changed` is the changed files (null: unknown). Returns { all, checks, reason }:
 * all true with every check and the reason, or the checks the map gives (possibly none).
 */
export function chooseScreenChecks(changed, map) {
  const every = (reason) => ({ all: true, checks: map.checks ?? [], reason });
  if (!changed) return every('there is no diff to read');
  if (map.error) return every(map.error);
  const relevant = changed.filter((file) => !isTest(file));
  const shared = relevant.find(isShared);
  if (shared) return every(`${shared} is shared by every screen`);
  const chosen = new Set();
  for (const file of relevant) {
    const owners = map.owners.get(file);
    if (owners) owners.forEach((check) => chosen.add(check));
    else if (couldReachScreens(file)) return every(`${file} is outside the screen map`);
  }
  if (chosen.size === map.checks.length) return every('the change reaches every screen check');
  return { all: false, checks: [...chosen].sort(), reason: chosen.size ? 'the screen map' : 'no screen check loads these files' };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const map = await buildScreenMap();
  const choice = chooseScreenChecks(process.argv.slice(2), map);
  console.log(choice.all ? `all ${choice.checks.length} screen checks: ${choice.reason}` : `${choice.checks.length} screen checks (${choice.reason}): ${choice.checks.join(', ')}`);
}
