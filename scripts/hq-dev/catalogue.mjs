// The app's screens for the HQ development space: every page and tab of PAGE_GRANTS (src/lib/access/pages.ts and
// the workspaces' pageGrants files), with the address that opens it and its Arabic and English names. It reads the
// source with the same parsers as scripts/product/check-access.mjs, so the list is exactly what the access check
// enforces. No module of the app is imported.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { WORKSPACE_SLOTS, parsePageGrants, parseRoutes } from '../product/check-access.mjs';

/** The development space's workspaces; a grant of another kind ('any') is a shared screen. */
const WORKSPACES = new Set(['property', 'sales', 'marketing', 'inventory', 'brokers', 'finance', 'procurement', 'legal', 'hr', 'website', 'technical']);

/** CUSTOM_PAGES rows: id → { route, labelAr, labelEn, hidden }. */
export function parseCustomPages(source) {
  const rows = new Map();
  for (const block of source.matchAll(/\{\s*id:\s*'([a-z_]+)'([\s\S]*?)\n\s*\}/g)) {
    const body = block[2];
    const text = (name) => /^\s*['"](.*)['"],?\s*$/.exec((new RegExp(`${name}:\\s*(['"][^\\n]*['"])`).exec(body)?.[1]) ?? '')?.[1]
      ?? new RegExp(`${name}:\\s*'([^']*)'`).exec(body)?.[1] ?? new RegExp(`${name}:\\s*"([^"]*)"`).exec(body)?.[1] ?? null;
    rows.set(block[1], {
      route: /route:\s*'([^']+)'/.exec(body)?.[1] ?? null,
      labelAr: text('label_ar'),
      labelEn: text('label_en'),
      hidden: /hidden_from_sidebar:\s*true/.test(body),
    });
  }
  return rows;
}

/** app_permission_catalog labels from the company migrations: key → { labelEn, labelAr }. */
export function parsePermissionLabels(sql, into = new Map()) {
  const tuple = /\(\s*'([a-z0-9_.]+)'\s*,\s*'[a-z_]+'\s*,\s*(?:true|false)\s*,\s*(?:true|false)\s*,\s*'((?:[^']|'')*)'\s*,\s*'((?:[^']|'')*)'/g;
  for (const match of sql.matchAll(tuple)) into.set(match[1], { labelEn: match[2].replace(/''/g, "'"), labelAr: match[3].replace(/''/g, "'") });
  return into;
}

/** A screen's name from its permission's label: the part before a colon («ملف الشركة: الاسم…» → «ملف الشركة»). */
const shortLabel = (text) => text.split(/[:：]/)[0].trim().slice(0, 200);

/** The address of a page: its own non-redirect route without parameters, else its custom-page route. */
function routeFor(page, routes, custom) {
  const own = routes.filter((route) => route.page === page && !route.redirect && !route.path.includes(':') && !route.path.includes('*'))
    .map((route) => (route.path.startsWith('/') ? route.path : `/${route.path}`))
    .sort((a, b) => a.length - b.length);
  return custom?.route ?? own[0] ?? null;
}

export function buildCatalogue(root) {
  const read = (file) => readFileSync(join(root, file), 'utf8');
  const grantFiles = ['src/lib/access/pages.ts', ...WORKSPACE_SLOTS.map((slot) => slot.grants), 'src/lib/setup/pageGrants.ts'].filter((file) => existsSync(join(root, file)));
  const grants = new Map();
  for (const file of grantFiles) for (const [page, grant] of parsePageGrants(read(file))) grants.set(page, grant);
  const routeFiles = ['src/App.tsx', ...WORKSPACE_SLOTS.map((slot) => slot.routes)].filter((file) => existsSync(join(root, file)));
  const routes = routeFiles.flatMap((file) => parseRoutes(read(file)));
  const pageFiles = ['src/lib/customPages.ts', ...WORKSPACE_SLOTS.map((slot) => slot.pages), 'src/lib/brokers/navigation.ts'].filter((file) => existsSync(join(root, file)));
  const custom = new Map();
  for (const file of pageFiles) for (const [id, row] of parseCustomPages(read(file))) custom.set(id, row);
  // Screens the sidebar does not name are called by the permission that opens them, never by their code key.
  const labels = new Map();
  const migrations = join(root, 'supabase/migrations');
  if (existsSync(migrations)) for (const file of readdirSync(migrations).filter((name) => name.endsWith('.sql')).sort()) parsePermissionLabels(read(`supabase/migrations/${file}`), labels);
  const screens = [...grants.entries()].map(([key, grant]) => {
    const row = custom.get(key);
    const route = routeFor(key, routes, row);
    const named = (grant.keys ?? []).map(([, permission]) => labels.get(permission)).find(Boolean);
    return {
      key,
      // A row the sidebar shows, or the root address of a workspace, is a page; everything else opens inside one.
      kind: (row && !row.hidden) || (route && route.split('/').filter(Boolean).length === 1) ? 'page' : 'tab',
      workspace: WORKSPACES.has(grant.kind) ? grant.kind : 'general',
      route,
      labelAr: row?.labelAr || (named ? shortLabel(named.labelAr) : key),
      labelEn: row?.labelEn || (named ? shortLabel(named.labelEn) : key),
    };
  });
  // Two screens that borrow one permission's label would read the same: add each one's address (or key) to tell them apart.
  for (const field of ['labelAr', 'labelEn']) {
    const seen = new Map();
    for (const screen of screens) seen.set(screen[field], (seen.get(screen[field]) ?? 0) + 1);
    // In Arabic the address is isolated left to right (U+2066…U+2069) so it never reads reversed, in every place the label is drawn.
    const wrap = field === 'labelAr' ? (text) => `\u2066${text}\u2069` : (text) => text;
    for (const screen of screens) if (seen.get(screen[field]) > 1) screen[field] = `${screen[field]} (${wrap(screen.route ?? screen.key)})`;
  }
  return screens.sort((a, b) => a.key.localeCompare(b.key));
}
