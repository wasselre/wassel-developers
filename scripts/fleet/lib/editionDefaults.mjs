import { readFileSync } from 'node:fs';

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const MODULES_CONFIG = readJson('../../../config/modules.json');
const EDITIONS_CONFIG = readJson('../../../config/editions.json');
const DEFAULT_EDITION = 'developers';
export const DEFAULT_KEYS = Object.freeze(['salesStages', 'menuOrder', 'assistantPersona', 'checklist']);
export const CHECKLIST_FORMAT = 'module-keys: src/lib/setup is not present in this tree';

const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function definition(edition, editionsConfig) {
  const value = editionsConfig.editions?.[edition];
  if (!value) throw new Error('Pass --edition developers|marketers.');
  return value;
}

function salesCatalog() {
  return readJson('../../../config/sales-catalog.json');
}

function validateModuleList(value, label, moduleKeys) {
  if (!Array.isArray(value) || value.some((key) => !moduleKeys.has(key)) || new Set(value).size !== value.length) {
    throw new Error(`${label} must be a list of unique module keys from config/modules.json.`);
  }
}

export function resolveEditionDefaults(edition, {
  editionsConfig = EDITIONS_CONFIG,
  modulesConfig = MODULES_CONFIG,
  catalog,
} = {}) {
  const editionDefinition = definition(edition, editionsConfig);
  const defaults = editionDefinition.defaults ?? {};
  const moduleKeys = new Set(modulesConfig.modules.map((module) => module.key));
  validateModuleList(defaults.menuOrder, `${edition}.defaults.menuOrder`, moduleKeys);
  if (defaults.menuOrder.length !== moduleKeys.size) throw new Error(`${edition}.defaults.menuOrder must list every module exactly once.`);
  validateModuleList(defaults.checklist, `${edition}.defaults.checklist`, moduleKeys);
  const expectedPersona = edition === 'developers' ? 'developer-sales' : 'marketer-sales';
  if (defaults.assistantPersona !== expectedPersona) throw new Error(`${edition}.defaults.assistantPersona must be ${expectedPersona}.`);

  let stages = defaults.salesStages;
  let sourceCatalog = catalog;
  if (stages?.salesCatalog) {
    if (stages.salesCatalog !== 'config/sales-catalog.json') throw new Error(`${edition}.defaults.salesStages has an unknown catalogue reference.`);
    sourceCatalog ??= salesCatalog();
    stages = sourceCatalog.stages;
  }
  if (!Array.isArray(stages) || !stages.length || stages.some((stage) => !stage.value || !stage.label_en || !stage.label_ar)) {
    throw new Error(`${edition}.defaults.salesStages must resolve to bilingual sales stages.`);
  }
  return {
    salesStages: structuredClone(stages),
    menuOrder: structuredClone(defaults.menuOrder),
    assistantPersona: defaults.assistantPersona,
    checklist: structuredClone(defaults.checklist),
  };
}

function catalogForInsert(edition, stages, catalog) {
  if (edition === 'developers') return structuredClone(catalog ?? salesCatalog());
  return { stages: structuredClone(stages), followup_types: [] };
}

function salesInsertSql(edition, stages, catalog) {
  const value = JSON.stringify(catalogForInsert(edition, stages, catalog));
  return `INSERT INTO public.app_sales_policy(id, config, catalog)
  SELECT true, '{}'::jsonb, ${quote(value)}::jsonb
  WHERE NOT EXISTS (SELECT 1 FROM public.app_sales_policy WHERE id = true)
  RETURNING id;`;
}

const UNSUPPORTED = {
  menuOrder: 'no settings row maps sidebar order to module keys',
  assistantPersona: 'the assistant settings schema has no persona id',
  checklist: CHECKLIST_FORMAT,
};

/** Inserts only into an absent settings row; an existing company catalogue is never updated. */
export async function applyEditionDefaults({ runSql, edition, dryRun = false, catalog } = {}) {
  if (typeof runSql !== 'function') throw new Error('runSql(sql) is required.');
  const defaults = resolveEditionDefaults(edition, { catalog });
  const [probe] = await runSql("SELECT to_regclass('public.app_sales_policy') IS NOT NULL AS present");
  const skipped = [];
  const skippedReasons = {};
  for (const key of DEFAULT_KEYS) {
    if (key === 'salesStages' && probe?.present) continue;
    skipped.push(key);
    skippedReasons[key] = key === 'salesStages' ? 'public.app_sales_policy does not exist' : UNSUPPORTED[key];
  }

  const statements = [];
  let applied = [];
  let unchanged = [];
  let planned = [];
  if (probe?.present) {
    const sql = salesInsertSql(edition, defaults.salesStages, catalog);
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
export async function readEditionDefaultValues({ runSql, edition }) {
  definition(edition, EDITIONS_CONFIG);
  const values = {};
  const skipped = [];
  const [probe] = await runSql("SELECT to_regclass('public.app_sales_policy') IS NOT NULL AS present");
  if (probe?.present) {
    const rows = await runSql("SELECT catalog->'stages' AS stages FROM public.app_sales_policy WHERE id = true");
    if (rows.length && Array.isArray(rows[0].stages)) values.salesStages = rows[0].stages;
    else skipped.push('salesStages');
  } else {
    skipped.push('salesStages');
  }
  skipped.push('menuOrder', 'assistantPersona', 'checklist');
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
  modulesConfig = MODULES_CONFIG,
  catalog,
} = {}) {
  const companies = Object.values(registry?.companies ?? {});
  const bySlug = new Map((snapshots ?? []).map((snapshot) => [snapshot.slug, snapshot]));
  const rows = [];
  const errors = companies.flatMap((company) => {
    const snapshot = bySlug.get(company.slug);
    return snapshot?.error ? [{ slug: company.slug, edition: company.edition ?? DEFAULT_EDITION, error: snapshot.error }] : [];
  });
  for (const edition of Object.keys(editionsConfig.editions ?? {})) {
    const defaults = resolveEditionDefaults(edition, { editionsConfig, modulesConfig, catalog });
    const members = companies.filter((company) => (company.edition ?? DEFAULT_EDITION) === edition);
    for (const key of DEFAULT_KEYS) {
      const readable = [];
      let errorCount = 0;
      for (const company of members) {
        const snapshot = bySlug.get(company.slug);
        if (snapshot?.error) {
          errorCount += 1;
        } else if (snapshot && own(snapshot.values ?? {}, key)) {
          readable.push({ slug: company.slug, value: snapshot.values[key] });
        }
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
  return { rows, errors };
}
