#!/usr/bin/env node
/**
 * No feature without a permission (AGENTS.md, Product rule 1). Fails when:
 *   - an app route or tab has no entry in PAGE_GRANTS and is not on the public list below;
 *   - an api/ entry point neither checks a permission nor is on the webhook and service list below;
 *   - a key used in code is not in the permission catalogue (the migrations).
 * The lists stay short, and each entry says why it needs no permission.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Routes open before sign-in: a customer's link, or the way into the app. */
export const PUBLIC_ROUTES = {
  '/login': 'sign-in',
  '/auth/reset-password': 'sign-in',
  '/auth/mfa-setup': 'sign-in',
  '/public/dashboard/:token': 'a notice that old share links ended',
  '/share/:token': 'a file shared by secret link',
  '/rate/:token': 'a customer rates a visit from a secret link',
  '/brokers/:token': 'an outside broker opens a secret link',
  '/r/:token': 'a customer signs a reservation from a secret link',
  '/privacy': 'the public privacy policy',
  '/v/:token': 'a customer opens a tracked link',
  '/v/:token/:section': 'a customer opens a tracked link',
};

/** Signed-in routes whose access is decided inside, by something other than a page. */
export const OPEN_ROUTES = {
  '/': 'the home page: its dashboards check sw_dashboard',
  '/profile': 'each person\'s own account',
  '/settings': 'a list of cards, each filtered by its page in PAGE_GRANTS',
  '/model/:modelName': 'app_model_grants decides each record type',
  '/model/:modelName/new': 'app_model_grants decides each record type',
  '/model/:modelName/:recordId': 'app_model_grants decides each record type',
  '/model/followups/:recordId/projects': 'a follow-up record, by app_model_grants',
  '/model/clients/:recordId/projects': 'a client record, by app_model_grants',
  '/files/doc/:fileId': 'one document, opened from the record it is on: the row security of its file decides',
};

/** Top-level tab lists: every entry must name its PAGE_GRANTS page. */
export const TAB_SOURCES = [
  { file: 'src/pages/Sales/SalesWorkspace.tsx', list: 'sections' },
  { file: 'src/pages/ProjectsInventory/InventoryHome.tsx', list: 'tabs' },
  { file: 'src/pages/Marketing/workspace/nav.ts', list: 'WORKSPACE_TABS' },
  { file: 'src/pages/Settings/settingsHome.ts', list: 'CARDS' },
  { file: 'src/pages/Settings/TeamAccessPage.tsx', list: 'tabs' },
  { file: 'src/pages/Brokers/sections.ts', list: 'BROKERS_SECTIONS' },
];

/**
 * The new workspaces' own files in the shared areas (docs/shared-groundwork.md): routes that
 * src/App.tsx renders, page grants that pages.ts spreads, sidebar rows that customPages.ts
 * spreads, and the tab list. A slot's tab list may be empty until its workspace has tabs.
 */
export const WORKSPACE_SLOTS = [
  { name: 'Procurement', routes: 'src/pages/Procurement/routes.tsx', render: '{procurementRoutes}', grants: 'src/lib/procurement/pageGrants.ts', spread: '...PROCUREMENT_PAGE_GRANTS',
    pages: 'src/lib/procurement/navigation.ts', rows: '...PROCUREMENT_CUSTOM_PAGES', tabs: { file: 'src/pages/Procurement/sections.ts', list: 'PROCUREMENT_SECTIONS' } },
  { name: 'Finance', routes: 'src/pages/Finance/routes.tsx', render: '{financeRoutes}', grants: 'src/lib/finance/pageGrants.ts', spread: '...FINANCE_PAGE_GRANTS',
    pages: 'src/lib/finance/navigation.ts', rows: '...FINANCE_CUSTOM_PAGES', tabs: { file: 'src/pages/Finance/sections.ts', list: 'FINANCE_SECTIONS' } },
  { name: 'Legal', routes: 'src/pages/Legal/routes.tsx', render: '{legalRoutes}', grants: 'src/lib/legal/pageGrants.ts', spread: '...LEGAL_PAGE_GRANTS',
    pages: 'src/lib/legal/navigation.ts', rows: '...LEGAL_CUSTOM_PAGES', tabs: { file: 'src/pages/Legal/sections.ts', list: 'LEGAL_SECTIONS' } },
  { name: 'HR', routes: 'src/pages/HR/routes.tsx', render: '{hrRoutes}', grants: 'src/lib/hr/pageGrants.ts', spread: '...HR_PAGE_GRANTS',
    pages: 'src/lib/hr/navigation.ts', rows: '...HR_CUSTOM_PAGES', tabs: { file: 'src/pages/HR/sections.ts', list: 'HR_SECTIONS' } },
  { name: 'WhatsApp', routes: 'src/pages/WhatsApp/routes.tsx', render: '{whatsappRoutes}', grants: 'src/lib/whatsapp/pageGrants.ts', spread: '...WHATSAPP_PAGE_GRANTS',
    pages: 'src/lib/whatsapp/navigation.ts', rows: '...WHATSAPP_CUSTOM_PAGES', tabs: { file: 'src/pages/WhatsApp/sections.ts', list: 'WHATSAPP_SECTIONS' } },
];

/** A slot is wired in: App.tsx renders its routes, pages.ts and customPages.ts spread its lists. */
export function slotProblems(slots, read) {
  const problems = [];
  const app = read('src/App.tsx'); const pages = read('src/lib/access/pages.ts'); const custom = read('src/lib/customPages.ts');
  for (const slot of slots) {
    if (!app.includes(slot.render)) problems.push(`src/App.tsx does not render ${slot.name}'s routes (${slot.render})`);
    if (!pages.includes(slot.spread)) problems.push(`src/lib/access/pages.ts does not spread ${slot.name}'s pages (${slot.spread})`);
    if (!custom.includes(slot.rows)) problems.push(`src/lib/customPages.ts does not spread ${slot.name}'s rows (${slot.rows})`);
    const entries = tabEntries(read(slot.tabs.file), slot.tabs.list);
    if (entries === null) problems.push(`${slot.tabs.file}: tab list ${slot.tabs.list} not found`);
  }
  return problems;
}

/** api/ entry points with no signed-in person, or none needed. */
export const API_WITHOUT_PERMISSION = {
  'api/cron/ads.ts': 'machine-only: constant-time bearer ADS_MONITOR_SECRET, bound company, paid_ads entitlement and a separately reviewed default-off monitor capability',
  'api/version.ts': 'public: the deployed commit and nothing else',
  'api/connect/google-signin-check.ts': 'machine-only: constant-time bearer CRON_SECRET, GET only, Connect and Google Connect on, bound company and its marketing module; renews each connected Google sign-in once a day and answers counts only (board E9)',
  'api/connect/callback.ts': 'public OAuth return: exact signed company origin and platform plus a single-use nonce; provider redirects carry no caller JWT',
  'api/reservation-link.ts': 'public: a customer acts on a secret link, with no account',
  'api/broker-portal.ts': 'public: an outside broker opens a secret link; app_broker_portal_public checks the link, broker and mandates',
  'api/broker-portal-send.ts': 'public: the same secret link; app_broker_portal_public checks it',
  'api/tracked-link.ts': 'public: a customer opens a tracked link; app_tracked_link_public decides what shows',
  'api/campaign-link.ts': 'public: someone scans a campaign QR code or opens its short link; app_mkt_campaign_link_hit counts the scan (no personal data, rate-limited) and returns only the stored destination',
  'api/tiktok-media.ts': 'public: TikTok\'s servers download one approved video by a signed link that expires after 90 minutes (key derived from APP_CONNECT_STATE_SECRET, bound to the exact file row), only while TikTok posting is on; also TikTok\'s URL-prefix verification file from the environment',
  'api/fleet/monitor.ts': 'machine-only: the fleet monitor reads counts with this company\'s own monitor token; no person uses it, so no role permission',
  'api/tiktok-ads-relay.ts': 'machine-only: this deployment\'s own TikTok ads requests, signed with a key derived from APP_CONNECT_STATE_SECRET within 60 seconds, only to TikTok\'s two ads hosts and only while TikTok ads are on; the calling route already checked the person\'s permission; no person uses it',
  'api/platform-data/deletion.ts': 'machine-only: timestamped HMAC from the connect relay (key derived from APP_CONNECT_STATE_SECRET) forwarding a platform\'s data deletion request; no person uses it',
  'api/webhook/waha.ts': 'webhook: signed by the gateway (WAHA_WEBHOOK_SECRET)',
  'api/webhook/whatsapp-cloud.ts': 'webhook: signed by Meta (APP_WA_CLOUD_APP_SECRET)',
  'api/webhook/marketing-engagement.ts': 'webhook: signed by Meta (APP_MKT_ENGAGEMENT_META_APP_SECRET); served only while metaWebhookEnabled is on',
  'api/webhook/maqsam-call.ts': 'webhook: switched off, always answers 503',
  'api/ai-billing/moyasar-webhook.ts': 'webhook: only a trigger; the payment is read back from Moyasar with the secret key before anything is credited (switched off)',
  'api/billing/moyasar-webhook.ts': 'webhook: shared token, then only a trigger; the wallet payment is read back from Moyasar before anything is credited (switched off)',
  'api/sales/intake.ts': 'service: bearer APP_SALES_INTAKE_SECRET',
  'api/sales/sweep.ts': 'service: bearer CRON_SECRET',
  'api/client-summary-worker.ts': 'service: bearer CLIENT_SUMMARY_WORKER_SECRET',
  'api/whatsapp/cloud-tick.ts': 'service: bearer APP_WA_CLOUD_TICK_SECRET',
  'api/whatsapp/line-order-callback.ts': 'webhook: timestamped HMAC-SHA256 signature from the line service (APP_WHATSAPP_LINE_SERVICE_KEY)',
  'api/whatsapp/line-probe.ts': 'webhook: timestamped HMAC-SHA256 line-state observations from the control plane; replayed event ids are ignored',
  'api/studio-writer-tick.ts': 'service: bearer APP_STUDIO_WRITER_TICK_SECRET (the database timer app-studio-writer-tick)',
  'api/whatsapp/agent-turn.ts': 'service: bearer APP_WA_AGENT_TICK_SECRET (the database timer), or the agent runner\'s secret',
  'api/whatsapp/basic-reply.ts': 'service: the agent runner\'s secret',
  'api/meta-insights.ts': 'service: the scheduler\'s secret, or app_meta_insights_can_refresh, which checks the person in SQL',
  'api/files/delete.ts': 'decided per file by wassell_can_access_file, as the /files routes are',
  'api/files/delete-folder.ts': 'decided per folder by wassell_can_access_folder, as the /files routes are',
};

const PERMISSION_CALL = /\b(requirePermission|hasAnyPermission|holdsAny|authorizeWhatsappSend|maqsamCaller)\s*\(|['"]app_authorize['"]/;

const CATALOG_INSERT = /INSERT INTO public\.app_permission_catalog[^;]*?VALUES([\s\S]*?)(?:ON CONFLICT[^;]*)?;/g;
const CATALOG_ROW = /\(\s*'([a-z_]+(?:\.[a-z_]+)+)'\s*,\s*'([a-z_]+)'\s*,/g;
const CATALOG_MOVE = /UPDATE public\.app_permission_catalog SET workspace_kind = '([a-z_]+)'[^;]*?WHERE key = '([a-z_.]+)'/g;
const PERMISSION_MOVES = /INSERT INTO app_private\.permission_moves[^;]*?VALUES([\s\S]*?)(?:ON CONFLICT[^;]*)?;/g;
const PERMISSION_MOVE_ROW = /\(\s*'([a-z_]+)'\s*,\s*'([a-z_.]+)'\s*,\s*'([a-z_]+)'\s*,\s*'([a-z_.]+)'\s*\)/g;

/** key → workspace kind, from the migrations in order. */
export function parseCatalog(migrations) {
  const catalog = new Map();
  for (const [, sql] of migrations) {
    for (const block of sql.matchAll(CATALOG_INSERT)) {
      for (const row of block[1].matchAll(CATALOG_ROW)) catalog.set(row[1], row[2]);
    }
    for (const move of sql.matchAll(CATALOG_MOVE)) catalog.set(move[2], move[1]);
  }
  return catalog;
}

/**
 * Keys that moved to another workspace (app_private.permission_moves): "fromKind fromKey" → "toKind toKey". Code and
 * older migrations that still ask for a key under the workspace it left are answered by the move.
 */
export function parseMoves(migrations) {
  const moves = new Map();
  for (const [, sql] of migrations) {
    for (const block of sql.matchAll(PERMISSION_MOVES)) {
      for (const row of block[1].matchAll(PERMISSION_MOVE_ROW)) moves.set(`${row[1]} ${row[2]}`, `${row[3]} ${row[4]}`);
    }
  }
  return moves;
}

/** PAGE_GRANTS: pageId → { kind, keys }. */
export function parsePageGrants(source) {
  const body = /PAGE_GRANTS[^=]*=\s*\{([\s\S]*?)\n\s*\};/.exec(source)?.[1] ?? '';
  const grants = new Map();
  for (const line of body.split('\n')) {
    const entry = /^\s*([a-z_]+):\s*\{\s*kind:\s*'([a-z_]+)'(.*)\},?\s*$/.exec(line);
    if (!entry) continue;
    const keys = [];
    const main = /key:\s*'([^']+)'/.exec(entry[3]);
    if (main) keys.push([entry[2], main[1]]);
    for (const other of entry[3].matchAll(/\[\s*'([a-z_]+)'\s*,\s*'([a-z_.]+)'\s*\]/g)) keys.push([other[1], other[2]]);
    grants.set(entry[1], { kind: entry[2], keys });
  }
  return grants;
}

/** Guards that open one known page without naming it in JSX. */
const GUARD_PAGES = { RequireMarketingWorkspace: 'marketing_management', RequireWorkflowView: 'workflow_runs' };

/** Every <Route> with its path and the page its guard (or a parent's) opens. */
export function parseRoutes(appSource) {
  const routes = [];
  const parents = [];
  const tags = /<Route\b|<\/Route>/g;
  for (let m = tags.exec(appSource); m; m = tags.exec(appSource)) {
    if (m[0] === '</Route>') { parents.pop(); continue; }
    let end = m.index + m[0].length;
    for (let depth = 0; end < appSource.length; end += 1) {
      const c = appSource[end];
      if (c === '{') depth += 1;
      else if (c === '}') depth -= 1;
      else if (c === '>' && depth === 0) break;
    }
    tags.lastIndex = end + 1;
    const tag = appSource.slice(m.index, end + 1);
    const path = /\bpath="([^"]+)"/.exec(tag)?.[1] ?? null;
    const guard = Object.keys(GUARD_PAGES).find((name) => tag.includes(`<${name}`));
    const page = /\bpageId="([a-z_]+)"/.exec(tag)?.[1] ?? (guard ? GUARD_PAGES[guard] : null);
    if (path) routes.push({ path, page: page ?? parents.filter(Boolean).at(-1) ?? null, redirect: /element=\{\s*<Navigate\b/.test(tag) });
    if (!tag.endsWith('/>')) parents.push(page);
  }
  return routes;
}

export function routeProblems(routes, grants, lists = { PUBLIC_ROUTES, OPEN_ROUTES }) {
  const problems = [];
  for (const route of routes) {
    if (route.redirect) continue;
    if (route.page) {
      if (!grants.has(route.page)) problems.push(`route ${route.path} names page ${route.page}, which is not in PAGE_GRANTS`);
      continue;
    }
    if (route.path in lists.PUBLIC_ROUTES || route.path in lists.OPEN_ROUTES) continue;
    problems.push(`route ${route.path} has no entry in PAGE_GRANTS`);
  }
  const known = new Set(routes.map((r) => r.path));
  for (const list of [lists.PUBLIC_ROUTES, lists.OPEN_ROUTES]) {
    for (const path of Object.keys(list)) if (!known.has(path)) problems.push(`listed route ${path} no longer exists`);
  }
  return problems;
}

/** The object literals directly inside `const <list> ... = [ ... ]` or `tabs={[ ... ]}`. */
export function tabEntries(source, list) {
  const start = new RegExp(`(?:const\\s+${list}\\b[^=]*=|\\b${list}=\\{|\\b${list}:)\\s*\\[`).exec(source);
  if (!start) return null;
  const entries = [];
  let depth = 0; let from = -1; let quote = null;
  for (let i = start.index + start[0].length; i < source.length; i += 1) {
    const c = source[i];
    if (quote) { if (c === '\\') i += 1; else if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{' || c === '[' || c === '(') { if (depth === 0 && c === '{') from = i; depth += 1; continue; }
    if (c === '}' || c === ')' || c === ']') {
      if (depth === 0) break;
      depth -= 1;
      if (depth === 0 && c === '}') entries.push(source.slice(from, i + 1));
    }
  }
  return entries;
}

export function tabProblems(sources, grants, read) {
  const problems = [];
  for (const { file, list } of sources) {
    const entries = tabEntries(read(file), list);
    if (!entries?.length) { problems.push(`${file}: tab list ${list} not found`); continue; }
    // A tab may hold sections (`sections: [...]`), each with its own page.
    const all = entries.flatMap((entry) => [entry, ...(tabEntries(entry, 'sections') ?? [])]);
    for (const entry of all) {
      const page = /\bpage:\s*["']([a-z_]+)["']/.exec(entry)?.[1];
      const name = /\b(?:key|id|to|route):\s*["']([^"']+)["']/.exec(entry)?.[1] ?? entry.slice(0, 40);
      if (!page) problems.push(`${file}: tab ${name} has no page`);
      else if (!grants.has(page)) problems.push(`${file}: tab ${name} names page ${page}, which is not in PAGE_GRANTS`);
    }
  }
  return problems;
}

export function apiProblems(entries, read, allowed = API_WITHOUT_PERMISSION) {
  const problems = [];
  for (const file of entries) {
    const source = read(file);
    let checked = PERMISSION_CALL.test(source);
    // A thin entry only hands over to its handler in _lib.
    if (!checked && source.split('\n').length <= 10) {
      for (const match of source.matchAll(/from\s+'(\.[^']*_lib\/[^']+)\.js'/g)) {
        const lib = join(dirname(file), `${match[1]}.ts`).replaceAll('\\', '/');
        if (!/isolation$/.test(match[1]) && PERMISSION_CALL.test(read(lib))) checked = true;
      }
    }
    if (checked && file in allowed) problems.push(`${file} checks a permission, so it no longer belongs on the list`);
    if (!checked && !(file in allowed)) problems.push(`${file} checks no permission and is not on the webhook or public list`);
  }
  for (const file of Object.keys(allowed)) if (!entries.includes(file)) problems.push(`listed entry ${file} no longer exists`);
  return problems;
}

const KIND = '[a-z_]+';
const KEY = '[a-z_]+(?:\\.[a-z_]+)+';
const CODE_KEYS = [
  new RegExp(`\\b(?:useHas|useCan)\\(\\s*["'](${KIND})["']\\s*,\\s*["'](${KEY})["']`, 'g'),
  new RegExp(`\\bscopeFor\\([^,()]+,\\s*["'](${KIND})["']\\s*,\\s*["'](${KEY})["']`, 'g'),
  new RegExp(`p_kind:\\s*'(${KIND})'\\s*,\\s*p_key:\\s*'(${KEY})'`, 'g'),
];
/** A Need in server code: ['sales', 'clients.view']. */
const API_NEED = new RegExp(`\\[\\s*'(${KIND})'\\s*,\\s*'(${KEY})'\\s*\\]`, 'g');
const SQL_KEYS = [
  new RegExp(`app_private\\.(?:has|can|sees)\\(\\s*'(${KIND})'\\s*,\\s*'(${KEY})'`, 'g'),
];
const SQL_ANY_KIND = [
  new RegExp(`app_private\\.(?:can_in|require|sales_scope_all|sales_scope_client_ids|sales_scope_people)\\([^,'()]*(?:\\([^()]*\\))?[^,'()]*,?\\s*'(${KEY})'`, 'g'),
  new RegExp(`app_private\\.sales_client_scope\\([^']*?'(${KEY})'`, 'g'),
];

/** [file, kind or null, key] for every permission named in code. */
export function usedKeys(file, source) {
  const found = [];
  const patterns = file.endsWith('.sql') ? SQL_KEYS : file.startsWith('api/') ? [...CODE_KEYS, API_NEED] : CODE_KEYS;
  for (const pattern of patterns) for (const m of source.matchAll(pattern)) found.push([file, m[1], m[2]]);
  if (file.endsWith('.sql')) for (const pattern of SQL_ANY_KIND) for (const m of source.matchAll(pattern)) found.push([file, null, m[1]]);
  return found;
}

export function keyProblems(used, catalog, moves = new Map()) {
  const problems = new Set();
  for (const [file, kind, key] of used) {
    const owner = catalog.get(key);
    if (!owner) problems.add(`${file}: permission ${key} is not in the catalogue`);
    else if (kind && owner !== 'any' && owner !== kind && moves.get(`${kind} ${key}`) !== `${owner} ${key}`) problems.add(`${file}: permission ${key} belongs to ${owner}, not ${kind}`);
  }
  return [...problems];
}

export function grantKeyProblems(grants, catalog) {
  const used = [];
  for (const [page, grant] of grants) for (const [kind, key] of grant.keys) used.push([`PAGE_GRANTS.${page}`, kind, key]);
  return keyProblems(used, catalog);
}

function walk(dir, keep, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name).replaceAll('\\', '/');
    if (name === 'node_modules') continue;
    if (statSync(path).isDirectory()) walk(path, keep, out);
    else if (keep(path)) out.push(path);
  }
  return out;
}

export function checkRepository(root) {
  const read = (file) => readFileSync(join(root, file), 'utf8');
  const rel = (path) => path.slice(root.replaceAll('\\', '/').length + 1);
  const migrations = readdirSync(join(root, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort()
    .map((f) => [`supabase/migrations/${f}`, read(`supabase/migrations/${f}`)]);
  const catalog = parseCatalog(migrations);
  const grants = parsePageGrants(read('src/lib/access/pages.ts'));
  const slotPageProblems = [];
  const grantFiles = [...WORKSPACE_SLOTS.map((slot) => slot.grants), 'src/lib/setup/pageGrants.ts'];
  for (const file of grantFiles) {
    for (const [id, grant] of parsePageGrants(read(file))) {
      if (grants.has(id)) slotPageProblems.push(`${file}: page ${id} is already in PAGE_GRANTS`);
      grants.set(id, grant);
    }
  }
  const isTest = (path) => /\.test\.|__tests__/.test(path);
  const code = ['src', 'api', 'supabase/functions'].flatMap((dir) => walk(join(root, dir).replaceAll('\\', '/'), (p) => /\.tsx?$/.test(p) && !isTest(p) && !p.includes('/src/dev/')))
    .map(rel);
  const api = walk(join(root, 'api').replaceAll('\\', '/'), (p) => /\.ts$/.test(p) && !isTest(p) && !/\/api\/_lib\//.test(p)).map(rel);
  const used = [...code.flatMap((f) => usedKeys(f, read(f))), ...migrations.flatMap(([f, sql]) => usedKeys(f, sql))];
  const customPages = ['src/lib/customPages.ts', ...WORKSPACE_SLOTS.map((slot) => slot.pages)]
    .flatMap((file) => [...read(file).matchAll(/^\s+id:\s*'([a-z_]+)',/gm)].map((m) => m[1]));
  const named = new Set(code.flatMap((f) => [...read(f).matchAll(/\b(?:useCanAccessPage|workspacePageGrant)\(\s*["']([a-z_]+)["']|\bpageId="([a-z_]+)"/g)].map((m) => m[1] ?? m[2])));
  const pageProblems = [...new Set([...customPages, ...named])].filter((id) => !grants.has(id) && !RETIRED_PAGES[id] && !PENDING_PAGE_GRANTS[id]).map((id) => `page ${id} has no entry in PAGE_GRANTS`);
  return [
    ...routeProblems([read('src/App.tsx'), ...WORKSPACE_SLOTS.map((slot) => read(slot.routes))].flatMap(parseRoutes), grants),
    ...tabProblems([...TAB_SOURCES, ...WORKSPACE_SLOTS.map((slot) => slot.tabs).filter((t) => tabEntries(read(t.file), t.list)?.length)], grants, read),
    ...slotProblems(WORKSPACE_SLOTS, read),
    ...slotPageProblems,
    ...apiProblems(api, read),
    ...keyProblems(used, catalog, parseMoves(migrations)),
    ...grantKeyProblems(grants, catalog),
    ...pageProblems,
  ];
}

/** Page ids whose permission key is arriving in a reviewed parallel change. */
export const PENDING_PAGE_GRANTS = {};

/** In customPages.ts for old links, with no route or tab left to open. */
export const RETIRED_PAGES = { follow_up_queue: 'its route was deleted' };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = checkRepository(resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
  for (const problem of problems) console.error(problem);
  if (problems.length) {
    console.error(`\n${problems.length} problem(s): every feature needs a permission (AGENTS.md, Product rule 1).`);
    process.exit(1);
  }
  console.log('Access check passed: every route, tab and endpoint has a permission or a listed reason, and every key is in the catalogue.');
}
