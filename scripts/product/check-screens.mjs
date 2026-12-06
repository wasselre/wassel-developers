#!/usr/bin/env node
/**
 * One screen per view. Fails when a screen file in a watched folder cannot be reached from the
 * app's entry (src/main.tsx) by its imports. An old view that a newer one replaced must be
 * deleted, not left behind for reviewers and design checks to find.
 *
 * Reachability follows static `import`/`export … from`, dynamic `import()`, and the `@/` alias.
 * Tests, previews (src/dev) and declaration files are never screens; a type-only import still counts. A file that is mounted some
 * other way goes on SCREEN_EXCEPTIONS with the reason.
 *
 *   node scripts/product/check-screens.mjs          check; exit 1 on unreachable screens
 *   node scripts/product/check-screens.mjs --list   print every unreachable file under src/
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = join(ROOT, 'src');
const ENTRY = join(SRC, 'main.tsx');
const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mjs'];

/** Folders whose files must all be reachable. Grows one workspace at a time. */
export const WATCHED = [
  'src/pages/Sales',
  'src/pages/Brokers',
  'src/pages/Chats',
  'src/pages/Clients',
  'src/pages/Followups',
  'src/pages/WhatsAppCloud',
  'src/components/clients',
];

/**
 * Reachable some other way than an import; each entry says why.
 *
 * Pending (Sales V1 S0, claims held by older sessions): remove the page entries of the deleted
 * Requests and Portals sections, `sw_unanswered` and `sw_portals`, from src/lib/customPages.ts,
 * src/lib/access/pages.ts, config/modules.json (regenerate config/moduleBindings.ts) and the
 * AGENTS.md example. Both are hidden from the sidebar and redirect to the first allowed section.
 */
export const SCREEN_EXCEPTIONS = {
  // WhatsApp settings redesign (Task 1, 6 Dec 2026): taken off Settings → WhatsApp at the owner's request; one short line
  // next to Connect replaces them (OfficialConnect.tsx). Kept, not deleted, until the owner confirms nothing else needs them.
  'src/pages/Chats/components/WhatsAppReadiness.tsx': 'off the WhatsApp settings page since Task 1; delete once the owner confirms',
  'src/pages/WhatsAppCloud/OfficialReadinessCard.tsx': 'off the WhatsApp settings page since Task 1; delete once the owner confirms (the S2 preview still draws it)',
};

const toPosix = (p) => p.split(sep).join('/');

export function isScreenCandidate(rel) {
  if (!/\.(tsx?|jsx?|mjs)$/.test(rel)) return false;
  if (/\.(test|spec|render\.test|node)\.[a-z]+$/.test(rel) || /\.test\.[a-z]+$/.test(rel)) return false;
  if (/(^|\/)__tests__\//.test(rel) || rel.startsWith('src/dev/')) return false;
  if (/\.d\.ts$/.test(rel)) return false;
  return true;
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function resolveImport(fromFile, spec) {
  let base;
  if (spec.startsWith('@/')) base = join(SRC, spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(fromFile), spec);
  else return null;
  const tries = [base, ...EXTENSIONS.map((e) => base + e), ...EXTENSIONS.map((e) => join(base, 'index' + e))];
  // `./x.js` written for a `./x.ts` source.
  const stripped = base.replace(/\.(m?js|jsx)$/, '');
  if (stripped !== base) tries.push(...EXTENSIONS.map((e) => stripped + e));
  for (const t of tries) if (existsSync(t) && statSync(t).isFile()) return t;
  return null;
}

const IMPORT_RE = /(?:import|export)\s+(?:type\s+)?(?:[^'"`;]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

/** Drops comments so an import written inside one never counts as live. Strings are kept. */
export function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

export function importsOf(file, text = readFileSync(file, 'utf8')) {
  const found = [];
  for (const m of stripComments(text).matchAll(IMPORT_RE)) {
    // Type-only imports count too: any importer means the file is in use.
    const spec = m[1] ?? m[2];
    const target = resolveImport(file, spec);
    if (target) found.push(target);
  }
  return found;
}

export function reachableFrom(entry) {
  const seen = new Set();
  const stack = [entry];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    if (!/\.(tsx?|jsx?|mjs)$/.test(f)) continue;
    for (const next of importsOf(f)) if (!seen.has(next)) stack.push(next);
  }
  return seen;
}

export function unreachable({ watched = WATCHED, exceptions = SCREEN_EXCEPTIONS, all = false } = {}) {
  const reach = reachableFrom(ENTRY);
  const files = walk(SRC).map((f) => ({ full: f, rel: toPosix(relative(ROOT, f)) }));
  return files
    .filter(({ rel }) => isScreenCandidate(rel))
    .filter(({ rel }) => all || watched.some((w) => rel === w || rel.startsWith(w + '/')))
    .filter(({ full, rel }) => !reach.has(full) && !(rel in exceptions))
    .map(({ rel }) => rel)
    .sort();
}

/**
 * An exception that no longer applies is an error: its file was deleted, or the app imports it
 * again. So the list shrinks by itself and never hides a screen that came back to life.
 */
export function staleExceptions(exceptions = SCREEN_EXCEPTIONS) {
  const reach = reachableFrom(ENTRY);
  return Object.keys(exceptions).filter((rel) => {
    const full = join(ROOT, rel);
    return !existsSync(full) || reach.has(full);
  }).sort();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const list = process.argv.includes('--list');
  const bad = unreachable({ all: list });
  if (list) {
    console.log(bad.join('\n'));
    process.exit(0);
  }
  const stale = staleExceptions();
  if (bad.length || stale.length) {
    if (bad.length) {
      console.error(`check-screens: ${bad.length} screen file(s) the app never imports. Delete the old view, or add it to SCREEN_EXCEPTIONS with the reason:`);
      for (const f of bad) console.error('  ' + f);
    }
    if (stale.length) {
      console.error(`check-screens: ${stale.length} SCREEN_EXCEPTIONS entr(ies) no longer apply (deleted, or imported again). Remove them:`);
      for (const f of stale) console.error('  ' + f);
    }
    process.exit(1);
  }
  const outside = unreachable({ all: true }).filter((f) => !WATCHED.some((w) => f.startsWith(w + '/')) && f.startsWith('src/pages/')).length;
  console.log(`check-screens: every file in ${WATCHED.length} watched folders is reachable from src/main.tsx (${Object.keys(SCREEN_EXCEPTIONS).length} pending exceptions). Unused page files in folders not watched yet: ${outside}.`);
}
