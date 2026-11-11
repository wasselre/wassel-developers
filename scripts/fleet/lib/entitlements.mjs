import { readFileSync } from 'node:fs';
import { optionValue } from './aiBilling.mjs';

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
export const MODULES_CONFIG = readJson('../../../config/modules.json');
export const EDITIONS_CONFIG = readJson('../../../config/editions.json');
export const EDITION_KEYS = Object.freeze(['developers', 'marketers']);
export const ENTITLEMENT_SOURCES = Object.freeze(['addon', 'trial', 'custom', 'edition']);

export const ENTITLEMENT_ROWS_SQL = `SELECT m.key, m.always_on,
    coalesce(e.entitled, m.always_on, false) AS entitled,
    e.source, e.paid_until, app_private.module_on(m.key) AS "on"
  FROM public.app_modules m
  LEFT JOIN public.app_entitlements e ON e.module = m.key
  ORDER BY m.sort, m.key`;

const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const boolean = (value) => value === true || value === 'true' || value === 't' || value === 1;
const has = (args, name) => args.includes(`--${name}`);

function requiredOption(args, name) {
  const value = optionValue(args, name);
  if (value === undefined || !value.trim()) throw new Error(`Pass --${name} with a non-blank value.`);
  return value.trim();
}

export function editionDefinition(edition, editionsConfig = EDITIONS_CONFIG) {
  if (!EDITION_KEYS.includes(edition) || !editionsConfig.editions?.[edition]) {
    throw new Error(`Pass --edition ${EDITION_KEYS.join('|')}.`);
  }
  return editionsConfig.editions[edition];
}

export function editionFromArgs(args) {
  let edition;
  try {
    edition = optionValue(args, 'edition');
  } catch {
    throw new Error(`Pass --edition ${EDITION_KEYS.join('|')}.`);
  }
  editionDefinition(edition);
  return edition;
}

export function normalizePaidUntil(value) {
  if (value === undefined || value === null || value === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(value)) {
    throw new Error('--paid-until must be an ISO date or date-time.');
  }
  const day = value.slice(0, 10);
  const calendarDay = new Date(`${day}T00:00:00Z`);
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || Number.isNaN(calendarDay.getTime())
    || calendarDay.toISOString().slice(0, 10) !== day) {
    throw new Error('--paid-until must be an ISO date or date-time.');
  }
  return date.toISOString();
}

export function assertCompanyAllowed({ slug, allowCompany, newCompany = false }) {
  if (newCompany || slug === 'test' || allowCompany === slug) return;
  throw new Error(`Refusing company "${slug}": pass --allow-company ${slug} as well; only test is allowed without it.`);
}

const OPTION_VALUES = new Set(['slug', 'allow-company', 'module', 'source', 'paid-until', 'reason', 'edition']);
const COMMAND_OPTIONS = {
  show: new Set(['slug', 'allow-company']),
  set: new Set(['slug', 'allow-company', 'module', 'on', 'off', 'source', 'paid-until', 'reason', 'dry-run']),
  'apply-edition': new Set(['slug', 'allow-company', 'edition', 'reason', 'dry-run', 'replace-grandfathered', 'new-company']),
  diff: new Set(['slug', 'allow-company', 'edition', 'replace-grandfathered']),
};

export function parseEntitlementArgs(args, { modulesConfig = MODULES_CONFIG } = {}) {
  const [command, ...rest] = args;
  const allowed = COMMAND_OPTIONS[command];
  if (!allowed) throw new Error('Use entitlements.mjs show|set|apply-edition|diff --slug <slug>.');
  const seen = new Set();
  for (let index = 1; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument "${arg}".`);
    const name = arg.slice(2);
    if (!allowed.has(name)) throw new Error(`Unknown option for ${command}: ${arg}.`);
    if (seen.has(name)) throw new Error(`--${name} was passed more than once.`);
    seen.add(name);
    if (OPTION_VALUES.has(name)) {
      if (name === 'edition') editionFromArgs(args);
      else optionValue(args, name);
      index += 1;
    }
  }

  const slug = requiredOption(rest, 'slug');
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(slug)) throw new Error('Use a short lowercase company slug.');
  const allowCompany = optionValue(rest, 'allow-company')?.trim();
  if (allowCompany !== undefined && !allowCompany) throw new Error('--allow-company needs a non-blank value.');
  if (allowCompany !== undefined && allowCompany !== slug) throw new Error('--allow-company must repeat the same --slug.');
  const newCompany = command === 'apply-edition' && has(rest, 'new-company');
  const parsed = {
    command, slug, allowCompany, newCompany,
    dryRun: has(rest, 'dry-run'),
    replaceGrandfathered: has(rest, 'replace-grandfathered') || newCompany,
  };
  assertCompanyAllowed(parsed);

  if (command === 'apply-edition' || command === 'diff') parsed.edition = editionFromArgs(rest);
  if (command === 'set' || command === 'apply-edition') parsed.reason = requiredOption(rest, 'reason');
  if (command === 'set') {
    const module = requiredOption(rest, 'module');
    if (!modulesConfig.modules.some((entry) => entry.key === module)) throw new Error(`Unknown module "${module}" in config/modules.json.`);
    if (has(rest, 'on') === has(rest, 'off')) throw new Error('Pass exactly one of --on or --off.');
    const source = optionValue(rest, 'source') ?? 'addon';
    if (!ENTITLEMENT_SOURCES.includes(source)) throw new Error(`--source must be ${ENTITLEMENT_SOURCES.join('|')}.`);
    Object.assign(parsed, {
      module,
      entitled: has(rest, 'on'),
      source,
      paidUntil: normalizePaidUntil(optionValue(rest, 'paid-until')),
    });
  }
  return parsed;
}

export async function readEntitlementRows(runSql) {
  const rows = await runSql(ENTITLEMENT_ROWS_SQL);
  if (!Array.isArray(rows)) throw new Error('The entitlement query returned no rows.');
  return rows.map((row) => ({
    ...row,
    always_on: boolean(row.always_on),
    entitled: boolean(row.entitled),
    on: boolean(row.on),
  }));
}

function assertCatalogMatches(rows, modulesConfig) {
  const expected = modulesConfig.modules.map((module) => module.key);
  const actual = rows.map((row) => row.key);
  const missing = expected.filter((key) => !actual.includes(key));
  const unexpected = actual.filter((key) => !expected.includes(key));
  if (missing.length || unexpected.length || new Set(actual).size !== actual.length) {
    throw new Error(`The company module catalogue differs from config/modules.json (missing: ${missing.join(', ') || 'none'}; unexpected: ${unexpected.join(', ') || 'none'}).`);
  }
}

function currentPaidUntil(value) {
  if (value === null || value === undefined) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

export function computeEditionChanges({
  rows, edition, replaceGrandfathered = false,
  modulesConfig = MODULES_CONFIG, editionsConfig = EDITIONS_CONFIG,
}) {
  const definition = editionDefinition(edition, editionsConfig);
  assertCatalogMatches(rows, modulesConfig);
  if (!replaceGrandfathered && rows.some((row) => row.source === 'grandfathered')) {
    throw new Error('This company has grandfathered entitlements. Pass --replace-grandfathered to replace them with an edition.');
  }
  const included = new Set(definition.modules);
  const current = new Map(rows.map((row) => [row.key, row]));
  return modulesConfig.modules.flatMap((module) => {
    const entitled = included.has(module.key);
    if (module.alwaysOn && !entitled) throw new Error(`${module.key} is always on and must belong to the ${edition} edition.`);
    const row = current.get(module.key);
    const unchanged = row && row.entitled === entitled && row.source === 'edition' && currentPaidUntil(row.paid_until) === null;
    return unchanged ? [] : [{
      module: module.key,
      entitled,
      source: 'edition',
      paidUntil: null,
      current: row ? {
        entitled: row.entitled,
        source: row.source ?? null,
        paidUntil: currentPaidUntil(row.paid_until),
      } : null,
    }];
  });
}

export function entitlementSetSql(change, reason) {
  const note = String(reason ?? '').trim();
  if (!note) throw new Error('Pass --reason with a non-blank explanation.');
  const module = MODULES_CONFIG.modules.find((entry) => entry.key === change.module);
  if (!module) throw new Error(`Unknown module "${change.module}".`);
  if (typeof change.entitled !== 'boolean') throw new Error('Pass exactly one of --on or --off.');
  if (!change.entitled && module.alwaysOn) throw new Error(`${module.key} is always on and cannot be switched off.`);
  if (!ENTITLEMENT_SOURCES.includes(change.source)) throw new Error(`Unknown entitlement source "${change.source}".`);
  const paidUntil = normalizePaidUntil(change.paidUntil);
  return `SELECT app_private.entitlement_set(${quote(change.module)}, ${change.entitled ? 'true' : 'false'}, ${quote(change.source)}, ${paidUntil ? `${quote(paidUntil)}::timestamptz` : 'NULL'}, ${quote(note)});`;
}

export function editionChangeSql(changes, reason) {
  if (!String(reason ?? '').trim()) throw new Error('Pass --reason with a non-blank explanation.');
  return changes.map((change) => entitlementSetSql(change, reason)).join('\n');
}

export function editionDetail({ edition, changes, dryRun = false }) {
  if (!changes.length) return `${edition} edition already applied; no entitlement changes.`;
  const on = changes.filter((change) => change.entitled).length;
  const off = changes.length - on;
  return `${dryRun ? 'Would apply' : 'Applied'} ${edition} edition: ${changes.length} entitlement changes (${on} on, ${off} off).`;
}

export async function planEditionApply({
  runSql, edition, reason, dryRun = false, replaceGrandfathered = true,
  modulesConfig = MODULES_CONFIG, editionsConfig = EDITIONS_CONFIG,
}) {
  if (typeof runSql !== 'function') throw new Error('runSql(sql) is required.');
  const note = String(reason ?? '').trim();
  if (!note) throw new Error('Pass --reason with a non-blank explanation.');
  const rows = await readEntitlementRows(runSql);
  const changes = computeEditionChanges({ rows, edition, replaceGrandfathered, modulesConfig, editionsConfig });
  return { edition, reason: note, dryRun, changes, sql: editionChangeSql(changes, note) };
}

/** Onboarding entry point: its migration seed is grandfathered and is replaced by default. */
export async function applyEditionToCompany({ runSql, edition, reason, dryRun = false, ...options }) {
  const plan = await planEditionApply({ runSql, edition, reason, dryRun, ...options });
  if (!dryRun && plan.sql) await runSql(plan.sql);
  return editionDetail(plan);
}

export function formatTable(headers, rows) {
  const widths = headers.map((header, index) => Math.max(header.length, ...rows.map((row) => String(row[index] ?? '').length)));
  const line = (row) => row.map((value, index) => String(value ?? '').padEnd(widths[index])).join('  ').trimEnd();
  return [line(headers), line(widths.map((width) => '-'.repeat(width))), ...rows.map(line)].join('\n');
}

export function formatEntitlementTable(rows) {
  return formatTable(['module', 'entitled', 'source', 'paid_until', 'on'], rows.map((row) => [
    row.key, row.entitled ? 'yes' : 'no', row.source ?? '—', row.paid_until ?? '—', row.on ? 'yes' : 'no',
  ]));
}

export function formatEditionDiff(changes) {
  return formatTable(['module', 'current', 'target', 'paid_until'], changes.map((change) => [
    change.module,
    change.current ? `${change.current.entitled ? 'on' : 'off'} / ${change.current.source ?? '—'}` : 'missing',
    `${change.entitled ? 'on' : 'off'} / ${change.source}`,
    change.current?.paidUntil ?? '—',
  ]));
}

export { applyEditionDefaults } from './editionDefaults.mjs';
