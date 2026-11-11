import { readFileSync } from 'node:fs';

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const EDITIONS_CONFIG = readJson('../../../config/editions.json');
export const DEFAULT_KEYS = Object.freeze(['salesStages']);

const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const present = (value) => value === true || value === 'true' || value === 't' || value === 1;

function definition(edition, editionsConfig) {
  const value = editionsConfig.editions?.[edition];
  if (!value) throw new Error('Pass --edition developers|marketers.');
  return value;
}

function salesCatalog() {
  return readJson('../../../config/sales-catalog.json');
}

export function resolveEditionCatalog(edition, {
  editionsConfig = EDITIONS_CONFIG,
  catalog,
} = {}) {
  const editionDefinition = definition(edition, editionsConfig);
  const settings = editionDefinition.defaults?.salesStages;
  if (settings?.salesCatalog !== 'config/sales-catalog.json') {
    throw new Error(`${edition}.defaults.salesStages must reference config/sales-catalog.json.`);
  }
  const resolved = structuredClone(catalog ?? salesCatalog());
  if (!Array.isArray(resolved.stages) || !resolved.stages.length || !Array.isArray(resolved.followup_types)) {
    throw new Error('The referenced sales catalogue needs stages and followup_types.');
  }
  const overrides = settings.overrides ?? {};
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    throw new Error(`${edition}.defaults.salesStages.overrides must be an object keyed by stage value.`);
  }
  const byValue = new Map(resolved.stages.map((stage) => [stage.value, stage]));
  for (const [value, override] of Object.entries(overrides)) {
    const stage = byValue.get(value);
    if (!stage) throw new Error(`${edition}.defaults.salesStages overrides unknown stage "${value}".`);
    if (!override || typeof override !== 'object' || Array.isArray(override)
      || Object.keys(override).some((key) => !['label_en', 'label_ar', 'order', 'is_suspended'].includes(key))) {
      throw new Error(`${edition}.defaults.salesStages may override only labels, order and is_suspended.`);
    }
    Object.assign(stage, structuredClone(override));
  }
  for (const stage of resolved.stages) {
    if (!stage.value || !stage.label_en || !stage.label_ar || !Number.isFinite(stage.order)
      || ('is_suspended' in stage && typeof stage.is_suspended !== 'boolean')) {
      throw new Error(`${edition}.defaults.salesStages must resolve to ordered bilingual sales stages.`);
    }
  }
  if (new Set(resolved.stages.map((stage) => stage.order)).size !== resolved.stages.length) {
    throw new Error(`${edition}.defaults.salesStages orders must be unique.`);
  }
  resolved.stages.sort((left, right) => left.order - right.order);
  return resolved;
}

export function resolveEditionDefaults(edition, options = {}) {
  return { salesStages: structuredClone(resolveEditionCatalog(edition, options).stages) };
}

function salesInsertSql(catalog) {
  const value = JSON.stringify(catalog);
  return `INSERT INTO public.app_sales_policy(id, config, catalog)
  SELECT true, '{}'::jsonb, ${quote(value)}::jsonb
  WHERE NOT EXISTS (SELECT 1 FROM public.app_sales_policy WHERE id = true)
  RETURNING id;`;
}

/** Inserts only into an absent settings row; an existing company catalogue is never updated. */
export async function applyEditionDefaults({ runSql, edition, dryRun = false, catalog } = {}) {
  if (typeof runSql !== 'function') throw new Error('runSql(sql) is required.');
  const resolved = resolveEditionCatalog(edition, { catalog });
  const [probe] = await runSql("SELECT to_regclass('public.app_sales_policy') IS NOT NULL AS present");
  const tablePresent = present(probe?.present);
  const skipped = tablePresent ? [] : ['salesStages'];
  const skippedReasons = tablePresent ? {} : { salesStages: 'public.app_sales_policy does not exist' };
  const statements = [];
  let applied = [];
  let unchanged = [];
  let planned = [];
  if (tablePresent) {
    const sql = salesInsertSql(resolved);
    if (dryRun) {
      planned = ['salesStages'];
      statements.push(sql);
    } else {
      const inserted = await runSql(sql);
      if (inserted.length) applied = ['salesStages'];
      else unchanged = ['salesStages'];
    }
  }
  const outcome = dryRun && planned.length ? 'would insert salesStages if absent'
    : applied.length ? 'inserted salesStages'
      : unchanged.length ? 'salesStages already present'
        : 'no compatible settings rows';
  const detail = `${edition} defaults: ${outcome}; skipped ${skipped.join(', ') || 'none'}.`;
  return { edition, dryRun, applied, unchanged, planned, skipped, skippedReasons, statements, detail };
}

/** Read only the defaults that have a real current settings representation. */
export async function readEditionDefaultValues({ runSql }) {
  const values = {};
  const skipped = [];
  const [probe] = await runSql("SELECT to_regclass('public.app_sales_policy') IS NOT NULL AS present");
  if (present(probe?.present)) {
    const rows = await runSql("SELECT catalog->'stages' AS stages FROM public.app_sales_policy WHERE id = true");
    if (rows.length && Array.isArray(rows[0].stages)) values.salesStages = rows[0].stages;
    else skipped.push('salesStages');
  } else {
    skipped.push('salesStages');
  }
  return { values, skipped };
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

export function defaultsEqual(left, right) {
  return canonical(left) === canonical(right);
}

/** Pure fleet-wide comparison. The majority denominator is every company in that edition. */
export function buildDefaultsDrift({
  registry, snapshots,
  editionsConfig = EDITIONS_CONFIG,
  catalog,
} = {}) {
  const companies = Object.values(registry?.companies ?? {});
  const bySlug = new Map((snapshots ?? []).map((snapshot) => [snapshot.slug, snapshot]));
  const knownEditions = Object.keys(editionsConfig.editions ?? {});
  const editionFor = (company) => {
    const candidate = bySlug.get(company.slug)?.edition ?? company.edition;
    return knownEditions.includes(candidate) ? candidate : 'unknown';
  };
  const errors = companies.flatMap((company) => {
    const snapshot = bySlug.get(company.slug);
    return snapshot?.error ? [{ slug: company.slug, edition: editionFor(company), error: snapshot.error }] : [];
  });
  const rows = [];
  for (const edition of knownEditions) {
    const defaults = resolveEditionDefaults(edition, { editionsConfig, catalog });
    const members = companies.filter((company) => editionFor(company) === edition);
    for (const key of DEFAULT_KEYS) {
      const readable = [];
      let errorCount = 0;
      for (const company of members) {
        const snapshot = bySlug.get(company.slug);
        if (snapshot?.error) errorCount += 1;
        else if (snapshot && own(snapshot.values ?? {}, key)) readable.push({ slug: company.slug, value: snapshot.values[key] });
      }
      const changedCompanies = readable.filter((company) => !defaultsEqual(company.value, defaults[key])).map((company) => company.slug);
      const percentage = members.length ? Math.round((changedCompanies.length / members.length) * 1000) / 10 : null;
      rows.push({
        edition,
        key,
        companies: members.length,
        read: readable.length,
        unavailable: members.length - readable.length - errorCount,
        errors: errorCount,
        changed: changedCompanies.length,
        percentage,
        flagged: members.length > 0 && changedCompanies.length / members.length > 0.5,
        changedCompanies,
      });
    }
  }
  const unknown = companies.filter((company) => editionFor(company) === 'unknown');
  if (unknown.length) {
    for (const key of DEFAULT_KEYS) {
      const read = unknown.filter((company) => own(bySlug.get(company.slug)?.values ?? {}, key)).length;
      const errorCount = unknown.filter((company) => bySlug.get(company.slug)?.error).length;
      rows.push({
        edition: 'unknown', key, companies: unknown.length, read,
        unavailable: unknown.length - read - errorCount,
        errors: errorCount, changed: null, percentage: null, flagged: false, changedCompanies: [],
      });
    }
  }
  return { rows, errors };
}
