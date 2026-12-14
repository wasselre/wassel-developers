#!/usr/bin/env node
/**
 * Which screen checks (scripts/product/rendered/*.mjs) a change runs: verify.mjs and GitHub's checks
 * (scripts/ci/github-screens.mjs: pull requests, main, and the check/ branches of ship and release-test) all choose
 * here.
 *
 * Owner decision, 7 Dec 2026: "It should only review screens where the code was edited. If there is a button which is
 * used across different screens, it doesn't mean it needs to review all of the screens. Just one time is enough. Even
 * if there is a database change ... It should follow the same rule: only the screen it touches." All of them run once a
 * day (GitHub, 12:17 am Riyadh) as an extra check that never holds a release. This decides only which checks run; no
 * check's own assertions change. (It replaces the rule of 6 Dec, under which every doubt ran all of them.)
 *
 * The owner's one exception, 8 Dec 2026 ("ok", relayed by the coordinating session, to: changes to the layout frame
 * files plus TaskPage, the page header and the board run the 15 representative workspace checks plus home and shell;
 * buttons, chips and tokens keep the check-once rule; no mapping gets narrower): a change to the layout frame
 * (LAYOUT_FRAME below) also runs every workspace's representative (WORKSPACES), GENERAL and shell.mjs. Every page of
 * every workspace sits in that frame, and once-only missed it: the P13 frame change of 7 Dec (9cad7ac6, WorkspaceFrame
 * and shell.css) ran only shell.mjs and broke chats.mjs.
 *
 * A second exception, coordinator decision 8 Dec 2026, owner may reverse (BW-SPC-1 and RV-SPC-1 of the P13 use-of-space
 * gate): a change to a file in space.mjs's own map (Property management's pages, the layout frame, the files of each
 * workspace's representative page) also runs space.mjs (SPACE_GATE below), whose baseline may only go down. Once-only
 * never chose it for the page edits it guards: it loads the most files, so it is never the most specific check. Shared
 * buttons, chips, tokens and the other areas keep the check-once rule (the layout frame excepted). This only adds a run;
 * no other pick changes.
 *
 * A check that runs in groups of pages (scripts/product/screen-groups.mjs: property.mjs's work, money and leasing pages;
 * coordinator, 14 Dec 2026) runs only the groups a change reaches when every file that chose it is imported by some
 * groups' pages only. Anything else that chose it (a file its preview imports outside the pages, its own script, a
 * database name, a representative, the frame or the space gate) runs every group. This only narrows which parts of a
 * chosen check run; it chooses no check and drops none.
 *
 * So each changed file is checked once (the layout frame also on every workspace's representative):
 *   - a file one check loads: that check;
 *   - a file several checks load is used across screens: once, on the most specific of them (one whose own script
 *     names the file, else the one that loads the fewest files), or on one already chosen that loads it;
 *   - a page (a ...Page.tsx under src/pages/) several checks load: once, always on the most specific of them, its own check,
 *     also when another one is already chosen (13 Dec 2026: the clients list changed and its own check did not run);
 *   - shared code (AREAS below: the standard controls and tokens, the shell and router, the access helpers, the screen
 *     runners and GitHub's workflow, the build and package settings): once, on a check that loads it (one already
 *     chosen, else the most specific); on its area's representative only when that check loads it or no check does;
 *   - the layout frame (LAYOUT_FRAME: src/components/layout/, the page header PageTop with Frame.css, TaskPage): what the rules here
 *     pick for it, unchanged, and besides that every workspace's representative, GENERAL and shell.mjs (owner's
 *     exception, 8 Dec 2026);
 *   - a file space.mjs loads that is not shared code (AREAS), a Property management page or a layout frame file:
 *     what the rules here pick for it, and space.mjs too (SPACE_GATE; coordinator decision 8 Dec 2026, owner may
 *     reverse);
 *   - a migration (supabase/migrations/*.sql): each public table, view or function it creates, alters, drops or writes
 *     rows to, once, on the most specific check whose code names it; a migration none of whose names a check's code
 *     names runs its workspace's representative (WORKSPACES below, from its file name and the names it touches), or
 *     GENERAL;
 *   - any other file in src/, public/, scripts/product/, config/ or a folder this list does not know that no check
 *     loads (a type-only module, a new page): its workspace's representative by path, or GENERAL;
 *   - api/, supabase/ (other than migrations), server/ and scripts/ other than scripts/product/ that no check loads:
 *     none (such code reaches a screen only through what the map follows);
 *   - tests (*.test.*), Markdown at the top of the repository, docs/, cloudbuild/, .github/ (but the CI workflow,
 *     which decides how the checks run), worker/, runner/, control/, infra/ (NEVER below): none.
 * All of them run only when there is no diff to read (no merge base, --full), the map cannot be built (esbuild fails,
 * a check names no preview page, a page has no module script), a representative named here is not a check, or the
 * change reaches every check anyway. Every choice says which file chose which check, and why.
 *
 * The map: each check, the preview pages it opens (any `*-preview.html` named in the check or in the local modules it
 * imports, RUNNER left out), and every file those pages' module scripts import, followed by esbuild (CSS @imports, `?raw` imports and
 * an `import.meta.glob` folder included). A check's own file and the local modules it imports (fixtures, a sibling
 * check) belong to it as well, and so does what it names by path: its own Vite configuration (src/dev/screens/...,
 * started by path) with what that imports and the files it swaps in (`new URL('./x.ts', import.meta.url)`), and any
 * repository file or folder it names in quotes (a file it reads while it runs). A path built at run time from a
 * variable cannot be seen: name it in quotes. The database names a check's code uses are the quoted lower-case names
 * in the files it loads from src/ and scripts/product/ (an RPC's or table's name, a fixture's key).
 *
 *   node scripts/product/screen-map.mjs [files...]   prints the chosen checks and why for those files
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECK_GROUPS } from './screen-groups.mjs';

const defaultRoot = fileURLToPath(new URL('../..', import.meta.url));

/**
 * Shared code, by area: a change to any of it is checked once (owner decision, 7 Dec 2026). Prefixes, or exact files.
 * A shared file that screen checks load is checked on one of them (chooseScreenChecks); the area's check stands in only
 * when it loads the file itself or no check loads it (the build and package settings, the screen runners, GitHub's
 * workflow). standard-controls.mjs renders the shared standard controls (the menu, the list's filter row); shell.mjs
 * renders the real header, sidebar and section bar of every workspace, whose sections the access helpers decide.
 */
export const AREAS = [
  { area: 'the standard controls and design tokens', check: 'standard-controls.mjs', match: ['src/components/ui/standard/', 'src/index.css', 'tailwind.config', 'postcss.config'] },
  { area: 'the app shell and router', check: 'shell.mjs', match: ['src/components/layout/', 'src/App.tsx', 'src/main.tsx'] },
  { area: 'the access helpers', check: 'shell.mjs', match: ['src/lib/access/'] },
  { area: 'the screen check runners and this map', check: 'standard-controls.mjs', match: ['scripts/product/check-design-rendered.mjs', 'scripts/product/check-design-screens.mjs', 'scripts/product/screen-map.mjs', 'scripts/ci/screens.mjs', 'scripts/ci/github-screens.mjs', '.github/workflows/ci.yml'] },
  { area: 'the build and package settings', check: 'shell.mjs', match: ['vite.config.ts', 'package.json', 'package-lock.json', 'tsconfig', '.env.example'] },
];
/** Every shared prefix or file. */
export const SHARED = AREAS.flatMap(({ match }) => match);

/**
 * Each workspace's representative check, for code no check loads and a migration no check's code names: by the file's
 * path, or by the words of a migration's file name (then of the names it touches). The first workspace that matches.
 */
export const WORKSPACES = [
  { name: 'Property management', check: 'property-buildings.mjs', paths: ['src/pages/PropertyManagement/', 'src/lib/property', 'src/lib/pm/'], words: ['pm', 'property', 'properties', 'lease', 'leases', 'ejar', 'tenant', 'tenants', 'rent', 'rents', 'owner', 'owners'] },
  { name: 'Human resources', check: 'hr.mjs', paths: ['src/pages/HR/', 'src/lib/hr/'], words: ['hr', 'employee', 'employees', 'payroll', 'leave', 'leaves', 'attendance'] },
  { name: 'Financing', check: 'financing.mjs', paths: ['src/pages/Financing/', 'src/lib/financing'], words: ['financing', 'mortgage', 'mortgages'] },
  { name: 'Finance', check: 'finance-home.mjs', paths: ['src/pages/Finance/', 'src/lib/finance'], words: ['finance', 'fin', 'ledger', 'ledgers', 'invoice', 'invoices', 'payee', 'payees', 'expense', 'expenses', 'journal'] },
  { name: 'Procurement', check: 'procurement.mjs', paths: ['src/pages/Procurement/', 'src/lib/procurement'], words: ['procurement', 'purchase', 'purchases', 'supplier', 'suppliers', 'vendor', 'vendors'] },
  { name: 'Legal', check: 'legal.mjs', paths: ['src/pages/Legal/', 'src/lib/legal'], words: ['legal', 'lawsuit', 'lawsuits', 'court'] },
  { name: 'Projects and inventory', check: 'inventory.mjs', paths: ['src/pages/ProjectsInventory/', 'src/pages/Projects/', 'src/lib/inventory/', 'src/lib/projects/', 'src/lib/reservations/'], words: ['inventory', 'unit', 'units', 'project', 'projects', 'reservation', 'reservations'] },
  { name: 'Marketing', check: 'marketing.mjs', paths: ['src/pages/Marketing/', 'src/pages/MarketAutomation/', 'src/lib/marketing'], words: ['mos', 'marketing', 'studio', 'campaign', 'campaigns', 'social', 'ad', 'ads', 'meta', 'tiktok', 'snapchat', 'linkedin', 'instagram', 'brochure', 'brochures'] },
  { name: 'Conversations', check: 'chats.mjs', paths: ['src/pages/Chats/', 'src/pages/WhatsAppCloud/', 'src/lib/whatsapp'], words: ['whatsapp', 'wa', 'chat', 'chats', 'conversation', 'conversations', 'message', 'messages', 'broadcast', 'broadcasts'] },
  { name: 'Calling', check: 'calling-onboarding.mjs', paths: ['src/lib/telephony', 'src/lib/maqsam/'], words: ['telephony', 'call', 'calls', 'maqsam', 'hatif'] },
  { name: 'Files', check: 'files.mjs', paths: ['src/pages/Files/', 'src/pages/Documents/', 'src/pages/DocumentTemplates/', 'src/lib/files/'], words: ['file', 'files', 'folder', 'folders', 'document', 'documents'] },
  { name: 'Sales', check: 'mywork.mjs', paths: ['src/pages/Sales/', 'src/pages/Clients/', 'src/pages/Followups/', 'src/pages/Brokers/', 'src/pages/Records/', 'src/lib/commerce/'], words: ['sales', 'client', 'clients', 'followup', 'followups', 'broker', 'brokers', 'deal', 'deals', 'lead', 'leads', 'record', 'records'] },
  { name: 'Website', check: 'website.mjs', paths: ['src/pages/Website/'], words: ['website', 'site'] },
  { name: 'Setup', check: 'setup.mjs', paths: ['src/pages/Setup/'], words: ['setup', 'onboarding'] },
  { name: 'Settings and access', check: 'workspace-settings.mjs', paths: ['src/pages/Settings/'], words: ['permission', 'permissions', 'role', 'roles', 'workspace', 'workspaces', 'module', 'modules', 'entitlement', 'entitlements', 'settings'] },
];
/** The check for anything no workspace claims: the home page, which every person opens first. */
export const GENERAL = 'home.mjs';

/**
 * The layout frame (owner's exception, 8 Dec 2026), what every workspace's pages are drawn in:
 *   - the app shell, src/components/layout/: the header, the side menu, the section bar (WorkspaceFrame) and the board,
 *     the content area they leave each workspace's pages (about 972 px at 1366; AppLayout, WorkspaceFrame, shell.css);
 *   - the page header: PageTop and its row (PageTop.css, PageTopRow.css) and Frame.css, which PageTop and TaskPage both
 *     import (the header's heading, row, crumb and count, and the phone action bar);
 *   - the task page: TaskPage and TaskPageHost.
 * A change to any of it, a deleted file included, runs every workspace's representative (WORKSPACES), GENERAL and
 * `checks`, besides the check its own rule picks. Buttons, chips, pickers, fields and the design tokens are not in it:
 * they keep the check-once rule. Tests (*.test.*) of these files run nothing, as everywhere. StandardFrame.tsx and its
 * side and phone menus (SideMenu, PhoneMenu, PhoneTopBar) are left out: no app screen draws them, only previews.
 */
export const LAYOUT_FRAME = {
  area: 'the layout frame',
  match: [
    'src/components/layout/',
    'src/components/ui/standard/PageTop.tsx', 'src/components/ui/standard/PageTop.css', 'src/components/ui/standard/PageTopRow.css',
    'src/components/ui/standard/Frame.css',
    'src/components/ui/standard/TaskPage.tsx', 'src/components/ui/standard/TaskPage.css', 'src/components/ui/standard/TaskPageHost.ts',
  ],
  checks: ['shell.mjs'],
};

/** What a layout frame change runs besides its own pick: every workspace's representative, GENERAL and the frame's checks. */
export function frameChecks({ workspaces = WORKSPACES, general = GENERAL, frame = LAYOUT_FRAME } = {}) {
  return [...new Set([...workspaces.map(({ check }) => check), general, ...frame.checks])];
}

/**
 * The helper every check imports to open its page. It is also a check of its own ("design rendered"), and names that
 * check's preview pages; they are not the pages of the checks that import it. Read as theirs, they made all 70 checks
 * load the clients list, so a change to it ran on a check that never draws it (Sales' release 4a5e5043, 13 Dec 2026).
 */
export const RUNNER = 'scripts/product/check-design-rendered.mjs';
/** A page of the app: it always runs its own check. */
const PAGE = /^src\/pages\/(?:.+\/)?[A-Z]\w*Page\.tsx$/;

/**
 * The P13 use-of-space gate (coordinator decision 8 Dec 2026, owner may reverse; BW-SPC-1, RV-SPC-1): space.mjs measures
 * every Property management page, the layout frame and each workspace's representative page, against a baseline that
 * may only go down. A changed file it loads (its map, built here as every check's is) that is not shared code, and a
 * Property management or layout frame file by its path (so a deleted page counts too), also run it, besides the file's
 * own pick. Shared areas (buttons, chips, tokens, the shell and router, access) keep the check-once rule.
 */
export const SPACE_GATE = { check: 'space.mjs', area: 'the P13 use-of-space gate', paths: ['src/pages/PropertyManagement/'] };

const toPosix = (path) => path.split(sep).join('/');
const matches = (file, prefixes) => prefixes.some((prefix) => file === prefix || file.startsWith(prefix));
const isTest = (file) => /\.test\.[cm]?[jt]sx?$/.test(file) || file.includes('/__tests__/');
/** Files no screen check can load: never a reason to run one. GitHub's CI workflow decides how they run (AREAS). */
const NEVER = (file) => isTest(file) || /^[^/]+\.md$/.test(file) || (/^(docs|cloudbuild|\.github|worker|runner|control|infra)\//.test(file) && file !== '.github/workflows/ci.yml');
/** A migration: its tables and functions decide (migrationNames). */
const MIGRATION = (file) => /^supabase\/migrations\/[^/]+\.sql$/.test(file);
/** Server-side files: they reach a check only through what the map follows, so the map decides. */
const SERVER = (file) => /^(api|supabase|server)\//.test(file) || (file.startsWith('scripts/') && !file.startsWith('scripts/product/'));
/** A file that could change what a screen shows or how a check runs when no map holds it: its workspace's check. */
const couldReachScreens = (file) => !NEVER(file) && !SERVER(file);
/** Repository paths a file names in quotes (a check's Vite configuration, a fixture it reads while it runs). */
const NAMED = /['"`]\/?((?:src|public|api|supabase|server|config|scripts)\/[\w@./-]+?)\/?['"`]/g;
/** A quoted lower-case name, as code names a table, view or function (`.rpc('app_x')`, `.from('records')`). */
const QUOTED_NAME = /['"`]([a-z][a-z0-9_]{2,62})['"`]/g;
/** Files a Vite configuration swaps in: new URL('./x.ts', import.meta.url). */
const SWAPPED = /new URL\(\s*['"`]([^'"`]+)['"`]\s*,\s*import\.meta\.url\s*\)/g;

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

/** esbuild's import graph of these entries (its metafile's inputs), npm packages left out. */
async function graphOf(esbuild, root, entries, platform) {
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
        // A package's own file (`maplibre-gl/dist/…?url`) stays outside, as every package does; our own `@/…` does not.
        build.onResolve({ filter: /^([^./@]|@[^/]).*\?/ }, (args) => ({ path: args.path, external: true }));
        build.onResolve({ filter: /\?/ }, (args) => ({ path: resolve(args.path.startsWith('/') ? root : args.resolveDir, `.${args.path.startsWith('/') ? '' : '/'}${args.path.split('?')[0]}`) }));
        // A root path (/src/..., as a check's page.evaluate imports a module through Vite) is the repository's file.
        build.onResolve({ filter: /^\/(src|public)\// }, (args) => ({ path: join(root, args.path) }));
      },
    }],
  });
  return result.metafile.inputs;
}

/**
 * Every module these files import, followed through the whole graph (Vite's dev server loads each one, even one a
 * production bundle would shake out), repository-relative and outside node_modules, with the folders an
 * `import.meta.glob` names. A file in `stop` is neither included nor followed.
 */
function closure(root, graph, starts, stop = new Set()) {
  const files = new Set();
  const queue = [...starts];
  while (queue.length) {
    const file = queue.pop();
    if (files.has(file) || stop.has(file) || !graph[file]) continue;
    files.add(file);
    for (const edge of graph[file].imports) if (!edge.external && !edge.path.includes('node_modules/')) queue.push(toPosix(edge.path));
  }
  for (const file of [...files]) {
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
    for (const folder of globFolders(root, file)) for (const match of filesUnder(root, folder)) files.add(match);
  }
  return files;
}

/** The files esbuild reaches from these entries, per entry, repository-relative and outside node_modules. */
async function reach(esbuild, root, entries, platform) {
  if (!entries.length) return {};
  const graph = await graphOf(esbuild, root, entries, platform);
  const byEntry = {};
  for (const entry of entries) {
    const files = closure(root, graph, [entry]);
    if (!files.size) throw new Error(`esbuild did not load ${entry}`);
    byEntry[entry] = files;
  }
  return byEntry;
}

/**
 * For a check that runs in groups of pages (scripts/product/screen-groups.mjs): which groups each file reaches. A file
 * only some groups' pages import maps to those groups. What the preview imports outside the pages (the preview itself,
 * its fixtures, what they import) reaches every group and is left out, as is a page another such file imports.
 */
async function groupsOf(esbuild, root, check, spec) {
  const graph = await graphOf(esbuild, root, [spec.preview], 'browser');
  const pages = Object.values(spec.groups).flatMap((group) => group.pages);
  const missing = [spec.preview, ...pages].find((file) => !graph[file]);
  if (missing) throw new Error(`${missing}, which scripts/product/screen-groups.mjs names for ${check}, is not in its preview`);
  let common = closure(root, graph, [spec.preview], new Set(pages));
  const imported = pages.filter((page) => [...common].some((file) => file !== spec.preview
    && graph[file]?.imports.some((edge) => toPosix(edge.path) === page)));
  if (imported.length) common = new Set([...common, ...closure(root, graph, imported)]);
  const byFile = new Map();
  for (const [name, group] of Object.entries(spec.groups)) {
    for (const file of closure(root, graph, group.pages)) if (!common.has(file)) (byFile.get(file) ?? byFile.set(file, []).get(file)).push(name);
  }
  return { variable: spec.variable, names: Object.keys(spec.groups), byFile };
}

/**
 * Builds the map: { checks: [names], owners: Map<file, Set<check>> } or { error } when any part cannot be mapped.
 */
export async function buildScreenMap(start = defaultRoot, { registry = CHECK_GROUPS } = {}) {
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
    const configsOf = {};
    for (const [index, check] of checks.entries()) {
      const local = nodeSide[scripts[index]] ?? new Set([scripts[index]]);
      local.add(scripts[index]);
      for (const file of local) own(file, check);
      const pages = new Set();
      const configs = new Set();
      for (const file of local) {
        if (!/\.[cm]?js$/.test(file)) continue;
        const text = readFileSync(join(root, file), 'utf8');
        if (file !== RUNNER) for (const [page] of text.matchAll(/[a-z0-9-]+-preview\.html/g)) if (existsSync(join(root, page))) pages.add(page);
        for (const [, path] of text.matchAll(NAMED)) {
          if (!existsSync(join(root, path))) continue;
          if (statSync(join(root, path)).isDirectory()) { for (const inside of filesUnder(root, join(root, path))) own(inside, check); continue; }
          own(path, check);
          if (/\.config\.[cm]?[jt]s$/.test(path)) configs.add(path);
        }
      }
      if (!pages.size) return { error: `${check} names no preview page that exists` };
      pagesOf[check] = [...pages];
      configsOf[check] = [...configs];
    }
    // A check's own Vite configuration: what it imports, and the files it swaps in with what they import.
    const configSide = await reach(esbuild, root, [...new Set(Object.values(configsOf).flat())], 'node');
    const swappedOf = {};
    for (const config of Object.keys(configSide)) {
      swappedOf[config] = [];
      for (const file of configSide[config]) {
        if (!/\.[cm]?[jt]s$/.test(file)) continue;
        for (const [, target] of readFileSync(join(root, file), 'utf8').matchAll(SWAPPED)) {
          const path = toPosix(relative(root, resolve(dirname(join(root, file)), target)));
          if (!path.startsWith('..') && existsSync(join(root, path)) && statSync(join(root, path)).isFile()) swappedOf[config].push(path);
        }
      }
    }
    const swappedSide = await reach(esbuild, root, [...new Set(Object.values(swappedOf).flat().filter((path) => /\.[cm]?[jt]sx?$/.test(path)))], 'browser');
    for (const check of checks) {
      for (const config of configsOf[check]) {
        for (const file of configSide[config] ?? [config]) own(file, check);
        for (const swapped of swappedOf[config] ?? []) for (const file of swappedSide[swapped] ?? [swapped]) own(file, check);
      }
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
    // The database names each check's code uses, the files each check loads, and each check's own script.
    const names = new Map();
    const sizes = new Map(checks.map((check) => [check, 0]));
    for (const [file, users] of owners) {
      for (const check of users) sizes.set(check, sizes.get(check) + 1);
      if (!/^(src|scripts\/product)\/.*\.[cm]?[jt]sx?$/.test(file) || !existsSync(join(root, file))) continue;
      for (const [, name] of readFileSync(join(root, file), 'utf8').matchAll(QUOTED_NAME)) {
        const set = names.get(name) ?? names.set(name, new Set()).get(name);
        for (const check of users) set.add(check);
      }
    }
    const scriptsText = new Map(checks.map((check, index) => [check, readFileSync(join(root, scripts[index]), 'utf8')]));
    // Checks that run in groups of pages: which groups each of their preview's files reaches.
    const groups = {};
    for (const [check, spec] of Object.entries(registry)) if (checks.includes(check)) groups[check] = await groupsOf(esbuild, root, check, spec);
    return { checks, owners, names, sizes, scriptsText, root, groups };
  } catch (error) {
    const detail = error?.errors?.slice(0, 3).map((item) => `${item.location?.file ?? ''} ${item.text}`.trim()).join('; ');
    return { checks, error: `the screen map could not be built: ${detail || error?.message || error}` };
  }
}

/**
 * Whether any changed file could reach a screen check at all, decided without building the map (and without esbuild,
 * so before `npm ci`): false only for a known diff of files no screen check can load (NEVER: tests, docs, top-level
 * Markdown, the build files, the worker, the runner, HQ, infra). Anything else may: the map decides.
 */
export function mayReachScreens(changed) {
  return !changed || changed.some((file) => !NEVER(file));
}

/**
 * The public tables, views and functions a migration creates, alters, drops or writes rows to (with the tables its
 * triggers, policies and indexes are on), in the order they first appear. Comments and function bodies are left out:
 * a body's statements run later, they are not what the migration changes. Another schema's names (app_private, auth,
 * cron, storage) are left out too: no screen calls them.
 */
export function migrationNames(sql) {
  const text = String(sql)
    .replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/gi, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .toLowerCase();
  const id = String.raw`(?:"?([a-z_][a-z0-9_]*)"?\s*\.\s*)?"?([a-z_][a-z0-9_]*)"?`;
  const statements = [
    String.raw`\bcreate\s+(?:or\s+replace\s+)?(?:(?:temp|temporary|unlogged)\s+)?table\s+(?:if\s+not\s+exists\s+)?${id}`,
    String.raw`\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${id}`,
    String.raw`\bdrop\s+table\s+(?:if\s+exists\s+)?${id}`,
    String.raw`\bcreate\s+(?:or\s+replace\s+)?(?:function|procedure)\s+${id}`,
    String.raw`\b(?:alter|drop)\s+(?:function|procedure)\s+(?:if\s+exists\s+)?${id}`,
    String.raw`\bcreate\s+(?:or\s+replace\s+)?(?:materialized\s+)?view\s+(?:if\s+not\s+exists\s+)?${id}`,
    String.raw`\b(?:alter|drop)\s+(?:materialized\s+)?view\s+(?:if\s+exists\s+)?${id}`,
    String.raw`\bcreate\s+(?:or\s+replace\s+)?(?:constraint\s+)?trigger\s+[a-z0-9_"]+[\s\S]*?\bon\s+${id}`,
    String.raw`\b(?:create|alter|drop)\s+policy\s+(?:if\s+exists\s+)?(?:"[^"]*"|[a-z0-9_]+)\s+on\s+${id}`,
    String.raw`\bcreate\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?(?:[a-z0-9_"]+\s+)?on\s+(?:only\s+)?${id}`,
    String.raw`\binsert\s+into\s+${id}`,
    String.raw`\bupdate\s+(?:only\s+)?${id}\s+set\b`,
    String.raw`\bdelete\s+from\s+(?:only\s+)?${id}`,
  ];
  const found = [];
  for (const statement of statements) {
    for (const match of text.matchAll(new RegExp(statement, 'g'))) {
      const [schema, name] = [match[1], match[2]];
      if (schema && schema !== 'public') continue;
      found.push({ at: match.index, name });
    }
  }
  return [...new Set(found.sort((a, b) => a.at - b.at).map(({ name }) => name))];
}

/** The words of a name or a migration's file name (its timestamp left out). */
const wordsOf = (text) => text.toLowerCase().replace(/^.*\//, '').replace(/^\d+_?/, '').replace(/\.sql$/, '').split(/[^a-z0-9]+/).filter(Boolean);

/** The workspace a file's path, or a migration's words, belongs to (or null). */
export function workspaceOf({ path, words = [] }, workspaces = WORKSPACES) {
  if (path) return workspaces.find((space) => matches(path, space.paths)) ?? null;
  return workspaces.find((space) => words.some((word) => space.words.includes(word))) ?? null;
}

/**
 * The most specific of several checks that load one file (or whose code names one database name): one whose own script
 * names it (a file by path, `/name.` or `/name'`; a database name as it is), else the one that loads the fewest files;
 * then by name.
 */
function mostSpecific(users, thing, map, { database = false } = {}) {
  const stem = thing.replace(/^.*\//, '').replace(/\.[^.]+$/, '');
  const names = (check) => {
    const text = map.scriptsText?.get(check) ?? '';
    return database ? text.includes(thing) : [`/${stem}.`, `/${stem}'`, `/${stem}"`].some((mention) => text.includes(mention));
  };
  return [...users].sort((a, b) => Number(names(b)) - Number(names(a)) || (map.sizes?.get(a) ?? 0) - (map.sizes?.get(b) ?? 0) || a.localeCompare(b))[0];
}

/**
 * The checks a change runs. `changed` is the changed files (null: unknown). Returns { all, checks, reason, why }: all
 * true with every check and the reason, or the chosen checks (possibly none) with `why`, one line per check naming the
 * files that chose it. A file several checks load is checked on one already chosen for this change when there is one,
 * so files used by the same screens choose one check between them. A layout frame file (LAYOUT_FRAME) keeps that pick and
 * also runs frameChecks() (owner's exception, 8 Dec 2026). `options` replaces AREAS, WORKSPACES, GENERAL, LAYOUT_FRAME
 * or how a migration is read (tests).
 */
export function chooseScreenChecks(changed, map, options = {}) {
  const { areas = AREAS, workspaces = WORKSPACES, general = GENERAL, frame = LAYOUT_FRAME, gate = SPACE_GATE } = options;
  const read = options.read ?? ((file) => readFileSync(join(map.root ?? defaultRoot, file), 'utf8'));
  const every = (reason) => ({ all: true, checks: map.checks ?? [], reason, why: [] });
  if (!changed) return every('there is no diff to read');
  if (map.error) return every(map.error);
  const known = new Set(map.checks);
  const chosen = new Map();
  // The changed file behind each choice (null: a database name, a representative, the frame or the space gate).
  const sources = new Map();
  const choose = (check, because, file = null) => {
    (chosen.get(check) ?? chosen.set(check, []).get(check)).push(because);
    (sources.get(check) ?? sources.set(check, new Set()).get(check)).add(file);
  };
  const several = []; // { users, thing, database, because(check, reused) }: decided after every definite choice
  const quiet = [];
  for (const file of changed.filter((path) => !NEVER(path))) {
    const area = areas.find(({ match }) => matches(file, match));
    const owners = [...(map.owners.get(file) ?? [])];
    // A shared file goes to its area's check only when that check loads it or no check does (UI-1, 7 Dec 2026).
    if (area && (!owners.length || owners.includes(area.check))) { choose(area.check, `${file} (${area.area}: shared, checked once here)`, file); continue; }
    if (MIGRATION(file)) {
      let sql = null;
      try { sql = read(file); } catch { /* a migration that is gone: its file name decides */ }
      const touched = sql === null ? [] : migrationNames(sql);
      const namers = (name) => [...(map.names?.get(name) ?? [])];
      const mapped = touched.filter((name) => namers(name).length);
      for (const name of mapped) {
        const users = namers(name);
        if (users.length === 1) choose(users[0], `${file} changes ${name} (only this check's code names it)`);
        else several.push({ users, thing: name, database: true, because: (reused) => `${file} changes ${name} (named in ${users.length} checks' code: checked once, ${reused ? 'on one already chosen' : 'on the most specific'})` });
      }
      if (mapped.length) continue;
      const space = workspaceOf({ words: wordsOf(file) }, workspaces) ?? workspaceOf({ words: touched.flatMap(wordsOf) }, workspaces);
      const listed = touched.length ? `${touched.slice(0, 6).join(', ')}${touched.length > 6 ? ', …' : ''}` : 'no public table or function';
      choose(space?.check ?? general, `${file} changes ${listed}, which no check's code names: ${space ? `${space.name}'s check` : 'the general check'}`);
      continue;
    }
    const users = owners;
    const shared = area ? `${area.area}, which ${area.check} does not load; ` : '';
    if (users.length === 1) { choose(users[0], `${file} (${shared}loaded only here)`, file); continue; }
    if (users.length > 1) {
      several.push({ users, thing: file, database: false, because: (reused) => `${file} (${shared}used by ${users.length} checks: checked once, ${reused ? 'on one already chosen' : 'on the most specific'})` });
      continue;
    }
    if (couldReachScreens(file)) {
      const space = workspaceOf({ path: file }, workspaces);
      choose(space?.check ?? general, `${file} (in no check's map: ${space ? `${space.name}'s check` : 'the general check'})`);
      continue;
    }
    quiet.push(file);
  }
  // Fewest users first, so a narrow file's choice can cover the wider ones after it.
  for (const item of several.sort((a, b) => a.users.length - b.users.length || a.thing.localeCompare(b.thing))) {
    const file = item.database ? null : item.thing;
    if (!item.database && PAGE.test(item.thing)) { choose(mostSpecific(item.users, item.thing, map, item), `${item.thing} (a page: checked once, on its own check)`, file); continue; }
    const covered = item.users.filter((check) => chosen.has(check));
    if (covered.length) choose(mostSpecific(covered, item.thing, map, item), item.because(true), file);
    else choose(mostSpecific(item.users, item.thing, map, item), item.because(false), file);
  }
  // The layout frame (owner's exception, 8 Dec 2026): after every file's own pick, so no pick changes; this only adds.
  const framed = changed.filter((path) => !NEVER(path) && matches(path, frame.match));
  if (framed.length) {
    const listed = framed.length === 1 ? framed[0] : `${framed.length} files (${framed.slice(0, 3).join(', ')}${framed.length > 3 ? ', …' : ''})`;
    for (const check of frameChecks({ workspaces, general, frame })) choose(check, `${listed} (${frame.area}: every workspace's representative runs too, owner's exception of 8 Dec 2026)`);
  }
  // The P13 use-of-space gate (coordinator decision 8 Dec 2026, owner may reverse): also after every pick; it only adds.
  const shared = (path) => areas.some(({ match }) => matches(path, match)) && !matches(path, frame.match);
  const gated = gate && known.has(gate.check) ? changed.filter((path) => !NEVER(path)
    && (matches(path, [...gate.paths, ...frame.match]) || ((map.owners.get(path) ?? new Set()).has?.(gate.check) && !shared(path)))) : [];
  if (gated.length) {
    const listed = gated.length === 1 ? gated[0] : `${gated.length} files (${gated.slice(0, 3).join(', ')}${gated.length > 3 ? ', …' : ''})`;
    choose(gate.check, `${listed} (${gate.area}: measured by it, so it runs too; coordinator decision of 8 Dec 2026, owner may reverse)`);
  }
  const missing = [...chosen.keys()].find((check) => !known.has(check));
  if (missing) return every(`${missing}, which this map names, is not a screen check`);
  if (chosen.size && chosen.size === map.checks.length) return every('the change reaches every screen check');
  const checks = [...chosen.keys()].sort();
  const parts = groupParts(map, sources);
  const only = (check) => (parts[check] ? `; only its ${parts[check].values.join(' and ')} pages (${parts[check].variable}), the only group${parts[check].values.length === 1 ? '' : 's'} these files reach` : '');
  const why = checks.map((check) => `${check}: ${chosen.get(check).join('; ')}${only(check)}`);
  if (quiet.length) why.push(`no check loads ${quiet.length === 1 ? quiet[0] : `${quiet.length} other changed files (${quiet.slice(0, 3).join(', ')}${quiet.length > 3 ? ', …' : ''})`}`);
  const count = `${checks.length} screen check${checks.length === 1 ? '' : 's'}`;
  const reason = !checks.length ? 'no screen check loads these files'
    : framed.length ? `each changed file checked once, and the layout frame changed, so every workspace's representative runs too (owner's exception, 8 Dec 2026): ${count}`
      : gated.length ? `each changed file checked once, and a page the P13 use-of-space gate measures changed, so space.mjs runs too (coordinator decision, 8 Dec 2026): ${count}`
        : `each changed file checked once: ${count}`;
  return { all: false, checks, reason, why, parts };
}

/**
 * For a check that runs in groups of pages (scripts/product/screen-groups.mjs): the groups to run when every file that
 * chose it reaches only some of them, as { [check]: { variable, values } }. Any other reason to run it (a file outside
 * its pages, a database name, a representative, the frame or the space gate) runs every group: no entry.
 */
function groupParts(map, sources) {
  const parts = {};
  for (const [check, spec] of Object.entries(map.groups ?? {})) {
    const from = sources.get(check);
    if (!from || from.has(null)) continue;
    const reached = new Set();
    if (![...from].every((file) => spec.byFile.get(file)?.every((name) => reached.add(name)))) continue;
    if (reached.size < spec.names.length) parts[check] = { variable: spec.variable, values: spec.names.filter((name) => reached.has(name)) };
  }
  return parts;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const map = await buildScreenMap();
  const choice = chooseScreenChecks(process.argv.slice(2), map);
  console.log(choice.all ? `all ${choice.checks.length} screen checks: ${choice.reason}` : `${choice.checks.length} screen checks (${choice.reason}): ${choice.checks.join(', ')}`);
  for (const line of choice.why) console.log(`  ${line}`);
}
