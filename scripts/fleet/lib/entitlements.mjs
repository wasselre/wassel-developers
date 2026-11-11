import { readFileSync } from 'node:fs';
import { optionValue } from './aiBilling.mjs';

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
export const MODULES_CONFIG = readJson('../../../config/modules.json');
export const EDITIONS_CONFIG = readJson('../../../config/editions.json');
export const EDITION_KEYS = Object.freeze(['developers', 'marketers']);
export const ENTITLEMENT_SOURCES = Object.freeze(['addon', 'trial', 'custom', 'edition']);
const PRESERVED_SOURCES = new Set(['addon', 'trial', 'custom']);

export const ENTITLEMENT_ROWS_SQL = `SELECT m.key, m.always_on,
    coalesce(e.entitled, m.always_on, false) AS entitled,
    e.source, e.paid_until, app_private.module_on(m.key) AS "on"
  FROM public.app_modules m
  LEFT JOIN public.app_entitlements e ON e.module = m.key
  ORDER BY m.sort, m.key`;
export const COMPANY_EDITION_TABLE_SQL = "SELECT to_regclass('public.app_company_edition') IS NOT NULL AS present";
export const COMPANY_EDITION_ROWS_SQL = 'SELECT edition FROM public.app_company_edition WHERE id = true';
export const EDITION_SET_PRESENT_SQL = "SELECT to_regprocedure('app_private.edition_set(text,text)') IS NOT NULL AS present";

const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const boolean = (value) => value === true || value === 'true' || value === 't' || value === 1;
const has = (args, name) => args.includes(`--${name}`);

function requiredOption(args, name) {
  const value = optionValue(args, name);
  if (value === undefined || !value.trim()) throw new Error(`Pass --${name} with a non-blank value.`);
  return value.trim();
}

function requiredReason(reason) {
  const note = String(reason ?? '').trim();
  if (!note) throw new Error('Pass --reason with a non-blank explanation.');
  return note;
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
  if (Number.isNaN(calendarDay.getTime()) || calendarDay.toISOString().slice(0, 10) !== day) {
    throw new Error('--paid-until must be an ISO date or date-time.');
  }
  const date = new Date(value.length === 10 ? `${day}T21:00:00Z` : value);
  if (Number.isNaN(date.getTime())) throw new Error('--paid-until must be an ISO date or date-time.');
  return date.toISOString();
}

export const NEW_COMPANY_FRESHNESS_SQL = `SELECT
  (SELECT count(*)::int FROM public.users) AS people,
  (SELECT count(*)::int FROM public.records r
    JOIN public.models m ON m.id = r.model_id AND m.name = 'clients') AS clients`;

export async function assertNewCompanyFreshness(runSql) {
  const [counts] = await runSql(NEW_COMPANY_FRESHNESS_SQL);
  const validCount = (value) => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
    || (typeof value === 'string' && /^\d+$/.test(value));
  if (!validCount(counts?.people) || !validCount(counts?.clients)) {
    throw new Error('--new-company could not verify zero people and zero client records.');
  }
  if (Number(counts.people) !== 0 || Number(counts.clients) !== 0) {
    throw new Error(`--new-company requires zero people and zero client records (found ${counts.people} people and ${counts.clients} client records).`);
  }
}

export function assertCompanyAllowed({ slug, allowCompany }) {
  if (slug === 'test' || allowCompany === slug) return;
  throw new Error(`Refusing company "${slug}": pass --allow-company ${slug} as well; only test is allowed without it.`);
}

const OPTION_VALUES = new Set(['slug', 'allow-company', 'module', 'source', 'paid-until', 'reason', 'edition', 'keep-current-as']);
const COMMAND_OPTIONS = {
  show: new Set(['slug', 'allow-company']),
  set: new Set(['slug', 'allow-company', 'module', 'on', 'off', 'source', 'paid-until', 'reason', 'dry-run']),
  'apply-edition': new Set(['slug', 'allow-company', 'edition', 'reason', 'dry-run', 'replace-grandfathered', 'new-company', 'drop-addons', 'change-edition', 'keep-current-as']),
  'apply-defaults': new Set(['slug', 'allow-company', 'edition', 'dry-run', 'change-edition']),
  diff: new Set(['slug', 'allow-company', 'edition', 'drop-addons']),
};

export function parseEntitlementArgs(args, { modulesConfig = MODULES_CONFIG } = {}) {
  const [command, ...rest] = args;
  const allowed = COMMAND_OPTIONS[command];
  if (!allowed) throw new Error('Use entitlements.mjs show|set|apply-edition|apply-defaults|diff --slug <slug>.');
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
  const changeEdition = ['apply-edition', 'apply-defaults'].includes(command) && has(rest, 'change-edition');
  const keepCurrentAs = command === 'apply-edition' ? optionValue(rest, 'keep-current-as') : undefined;
  if (newCompany && changeEdition) throw new Error('--change-edition is not valid with --new-company.');
  if (keepCurrentAs !== undefined && keepCurrentAs !== 'custom') throw new Error('--keep-current-as must be custom.');
  if (newCompany && keepCurrentAs) throw new Error('--keep-current-as is not valid with --new-company.');
  const parsed = {
    command, slug, allowCompany, newCompany, changeEdition, keepCurrentAs,
    dryRun: has(rest, 'dry-run'),
    replaceGrandfathered: has(rest, 'replace-grandfathered') || newCompany,
    dropAddons: has(rest, 'drop-addons'),
  };
  assertCompanyAllowed(parsed);

  if (['apply-edition', 'apply-defaults', 'diff'].includes(command)) parsed.edition = editionFromArgs(rest);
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

export async function readCompanyEdition(runSql) {
  const [table] = await runSql(COMPANY_EDITION_TABLE_SQL);
  if (!table?.present || !boolean(table.present)) return { tablePresent: false, rowPresent: false, edition: null };
  const rows = await runSql(COMPANY_EDITION_ROWS_SQL);
  if (!Array.isArray(rows)) throw new Error('The company edition query returned no rows.');
  return { tablePresent: true, rowPresent: rows.length > 0, edition: rows[0]?.edition ?? null };
}

export async function companyEditionSetterPresent(runSql) {
  const [probe] = await runSql(EDITION_SET_PRESENT_SQL);
  return !!probe?.present && boolean(probe.present);
}

export function companyEditionSetSql(edition, reason) {
  editionDefinition(edition);
  return `SELECT app_private.edition_set(${quote(edition)}, ${quote(requiredReason(reason))});`;
}

export function assertEditionChangeAllowed({ edition, registryEdition, databaseEdition, changeEdition = false }) {
  const conflicts = [registryEdition, databaseEdition].filter((value) => value && value !== edition);
  if (conflicts.length && !changeEdition) {
    throw new Error(`The registry or database records a different edition (${[...new Set(conflicts)].join(', ')}). Pass --change-edition to replace it with ${edition}.`);
  }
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

function currentValue(row) {
  return row ? {
    entitled: boolean(row.entitled),
    source: row.source ?? null,
    paidUntil: currentPaidUntil(row.paid_until),
  } : null;
}

export function computeEditionPlan({
  rows, edition, replaceGrandfathered = false, dropAddons = false, keepCurrentAs = false,
  modulesConfig = MODULES_CONFIG, editionsConfig = EDITIONS_CONFIG,
}) {
  const definition = editionDefinition(edition, editionsConfig);
  assertCatalogMatches(rows, modulesConfig);
  if (keepCurrentAs !== false && keepCurrentAs !== 'custom') throw new Error('--keep-current-as must be custom.');
  if (!replaceGrandfathered && rows.some((row) => row.source === 'grandfathered')) {
    throw new Error('This company has grandfathered entitlements. Pass --replace-grandfathered to replace them with an edition.');
  }
  const included = new Set(definition.modules);
  const current = new Map(rows.map((row) => [row.key, row]));
  const changes = [];
  const kept = [];
  for (const module of modulesConfig.modules) {
    const entitled = included.has(module.key);
    if (module.alwaysOn && !entitled) throw new Error(`${module.key} is always on and must belong to the ${edition} edition.`);
    const row = current.get(module.key);
    const existing = currentValue(row);
    if (!dropAddons && row && PRESERVED_SOURCES.has(row.source)) {
      kept.push({ module: module.key, ...existing, current: existing });
      continue;
    }
    const keepAtConversion = keepCurrentAs === 'custom' && row?.source === 'grandfathered'
      && existing.entitled && !entitled;
    const target = keepAtConversion
      ? { entitled: true, source: 'custom', paidUntil: existing.paidUntil, note: 'kept at conversion' }
      : { entitled, source: 'edition', paidUntil: null };
    const unchanged = !keepAtConversion && row && existing.entitled === entitled
      && row.source === 'edition' && existing.paidUntil === null;
    if (!unchanged) changes.push({ module: module.key, ...target, current: existing });
  }
  return { changes, kept };
}

export function computeEditionChanges(options) {
  return computeEditionPlan(options).changes;
}

export function entitlementSetSql(change, reason) {
  const note = requiredReason(reason);
  const module = MODULES_CONFIG.modules.find((entry) => entry.key === change.module);
  if (!module) throw new Error(`Unknown module "${change.module}".`);
  if (typeof change.entitled !== 'boolean') throw new Error('Pass exactly one of --on or --off.');
  if (!change.entitled && module.alwaysOn) throw new Error(`${module.key} is always on and cannot be switched off.`);
  if (!ENTITLEMENT_SOURCES.includes(change.source)) throw new Error(`Unknown entitlement source "${change.source}".`);
  const paidUntil = normalizePaidUntil(change.paidUntil);
  return `SELECT app_private.entitlement_set(${quote(change.module)}, ${change.entitled ? 'true' : 'false'}, ${quote(change.source)}, ${paidUntil ? `${quote(paidUntil)}::timestamptz` : 'NULL'}, ${quote(note)});`;
}

export function grantAddonPlan({
  module, pack, paidUntil, reference, source = 'addon', allowPilot = false, rows = [], current,
  modulesConfig = MODULES_CONFIG, editionsConfig = EDITIONS_CONFIG,
} = {}) {
  if (!!module === !!pack) throw new Error('Pass exactly one of module or pack.');
  if (!['addon', 'trial'].includes(source)) throw new Error('The add-on source must be addon or trial.');
  const referenceText = String(reference ?? '').trim();
  if (!referenceText) throw new Error('Pass a non-blank order reference.');
  const periodEnd = normalizePaidUntil(paidUntil);
  if (!periodEnd) throw new Error('Pass the paid period end as paidUntil.');
  let modules;
  if (pack) {
    if (!Object.hasOwn(editionsConfig.packs ?? {}, pack)) throw new Error(`Unknown add-on pack "${pack}".`);
    modules = editionsConfig.packs[pack];
  } else {
    modules = [module];
  }
  if (!Array.isArray(modules) || !modules.length || new Set(modules).size !== modules.length
    || modules.some((key) => !modulesConfig.modules.some((entry) => entry.key === key))) {
    throw new Error('The add-on plan contains an unknown or duplicate module.');
  }
  const definitions = modules.map((key) => ({ key, definition: modulesConfig.modules.find((entry) => entry.key === key) }));
  for (const { key, definition } of definitions) {
    if (definition.sale !== 'addon' && source !== 'trial' && !allowPilot) {
      throw new Error(`Module "${key}" has sale "${definition.sale}" and cannot be granted as a paid add-on; pass source: 'trial' or allowPilot: true.`);
    }
  }
  const currentRows = current ? [current, ...rows] : rows;
  return definitions.map(({ key, definition }) => {
    const existing = currentRows.find((row) => (row.key ?? row.module) === key);
    const openEnded = existing && boolean(existing.entitled)
      && ['grandfathered', 'custom'].includes(existing.source)
      && (existing.paid_until ?? existing.paidUntil) == null;
    if (openEnded) {
      const note = `purchase ${referenceText} over open-ended row`;
      const log = `INSERT INTO public.app_entitlement_log(module, entitled, source, paid_until, note)
  SELECT module, entitled, source, paid_until, ${quote(note)}
  FROM public.app_entitlements
  WHERE module = ${quote(key)} AND entitled
    AND source IN ('grandfathered', 'custom') AND paid_until IS NULL;`;
      return { skipped: 'open_ended', log };
    }
    const effectiveSource = source === 'trial' || (allowPilot && definition.sale !== 'addon') ? 'trial' : 'addon';
    const call = entitlementSetSql({ module: key, entitled: true, source: effectiveSource, paidUntil: periodEnd }, `Add-on order: ${referenceText}`).slice(0, -1);
    return `${call}
  WHERE NOT EXISTS (
    SELECT 1 FROM public.app_entitlements
    WHERE module = ${quote(key)} AND entitled
      AND (paid_until IS NULL OR paid_until >= ${quote(periodEnd)}::timestamptz)
  );`;
  });
}

export function editionChangeSql(changes, reason) {
  requiredReason(reason);
  return changes.map((change) => entitlementSetSql(change, change.note ?? reason)).join('\n');
}

export function editionDetail({ edition, changes, kept = [], dryRun = false }) {
  const keptDetail = kept.length ? ` Kept ${kept.length} addon/trial/custom entitlement rows.` : '';
  if (!changes.length) return `${edition} edition already applied; no entitlement changes.${keptDetail}`;
  const on = changes.filter((change) => change.entitled).length;
  const off = changes.length - on;
  return `${dryRun ? 'Would apply' : 'Applied'} ${edition} edition: ${changes.length} entitlement changes (${on} on, ${off} off).${keptDetail}`;
}

export async function planEditionApply({
  runSql, rows: suppliedRows, edition, reason, dryRun = false, replaceGrandfathered = false, dropAddons = false,
  keepCurrentAs = false, modulesConfig = MODULES_CONFIG, editionsConfig = EDITIONS_CONFIG,
}) {
  if (typeof runSql !== 'function') throw new Error('runSql(sql) is required.');
  const note = requiredReason(reason);
  const rows = suppliedRows ?? await readEntitlementRows(runSql);
  const { changes, kept } = computeEditionPlan({ rows, edition, replaceGrandfathered, dropAddons, keepCurrentAs, modulesConfig, editionsConfig });
  return { edition, reason: note, dryRun, changes, kept, sql: editionChangeSql(changes, note) };
}

/** Compatibility entry point for applying entitlements only; onboarding uses applyEditionToNewCompany. */
export async function applyEditionToCompany({ runSql, edition, reason, dryRun = false, replaceGrandfathered = true, ...options }) {
  const plan = await planEditionApply({ runSql, edition, reason, dryRun, replaceGrandfathered, ...options });
  if (!dryRun && plan.sql) await runSql(plan.sql);
  return editionDetail(plan);
}

/** New-company entry point: validate the untouched seed, then entitlements, defaults and edition metadata. */
export async function applyEditionToNewCompany({
  runSql, edition, reason, dryRun = false, registryEntry, onPlan, ...options
}) {
  editionDefinition(edition);
  requiredReason(reason);
  if (registryEntry?.edition) throw new Error('--new-company requires no edition in the registry entry.');
  const rows = await readEntitlementRows(runSql);
  if (!rows.length || rows.some((row) => row.source !== 'grandfathered')) {
    throw new Error('--new-company requires every entitlement row to be grandfathered.');
  }
  const companyEdition = await readCompanyEdition(runSql);
  if (companyEdition.rowPresent) throw new Error('--new-company requires app_company_edition to have no row.');
  await assertNewCompanyFreshness(runSql);
  const plan = await planEditionApply({
    runSql, rows, edition, reason, dryRun, replaceGrandfathered: true, ...options,
  });
  const { applyEditionDefaults } = await import('./editionDefaults.mjs');
  const plannedDefaults = await applyEditionDefaults({ runSql, edition, dryRun: true });
  const setterPresent = await companyEditionSetterPresent(runSql);
  const editionSql = setterPresent ? companyEditionSetSql(edition, reason) : '';
  const statements = [plan.sql, ...plannedDefaults.statements, editionSql].filter(Boolean);
  await onPlan?.({ ...plan, defaults: plannedDefaults, editionSql, statements });
  let defaults = plannedDefaults;
  if (!dryRun) {
    if (plan.sql) await runSql(plan.sql);
    defaults = await applyEditionDefaults({ runSql, edition, dryRun: false });
    if (editionSql) await runSql(editionSql);
  }
  const editionStatus = setterPresent
    ? `${dryRun ? 'Would record' : 'Recorded'} company edition ${edition}.`
    : 'app_private.edition_set is unavailable; company edition was not recorded.';
  return `${editionDetail(plan)} ${defaults.detail} ${editionStatus}`;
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

export function formatEntitlementValue(row) {
  if (!row) return 'missing';
  const entitled = row.entitled ?? row.current?.entitled;
  const source = row.source ?? row.current?.source;
  const paidUntil = row.paidUntil ?? row.current?.paidUntil;
  return `${entitled ? 'on' : 'off'} / ${source ?? '—'} / ${paidUntil ?? '—'}`;
}

export function formatEditionDiff(plan) {
  const { changes, kept = [] } = Array.isArray(plan) ? { changes: plan, kept: [] } : plan;
  return formatTable(['module', 'current', 'target', 'paid_until', 'status'], [
    ...changes.map((change) => [
      change.module,
      formatEntitlementValue(change.current),
      `${change.entitled ? 'on' : 'off'} / ${change.source}`,
      change.paidUntil ?? '—',
      change.note === 'kept at conversion' ? 'kept at conversion' : 'change',
    ]),
    ...kept.map((row) => [row.module, formatEntitlementValue(row), formatEntitlementValue(row), row.paidUntil ?? '—', 'kept']),
  ]);
}

export { applyEditionDefaults } from './editionDefaults.mjs';
