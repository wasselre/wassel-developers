/**
 * Reads and changes the fleet registry either in its JSON file or in the control project.
 * File mode remains the default; control SQL goes through an injected runner.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { runSql } from './supabase.mjs';

export const REGISTRY_FILE = 'fleet/companies.json';

/** A dollar-quoted SQL value whose delimiter cannot occur in the value. */
export function literal(value) {
  const text = String(value);
  let tag;
  do { tag = `$fleet_${randomBytes(8).toString('hex')}$`; } while (text.includes(tag));
  return `${tag}${text}${tag}`;
}

export function registrySource(env = process.env) {
  return env.FLEET_REGISTRY === 'control' ? 'control' : 'file';
}

function withDefaults(companies = {}) {
  return Object.fromEntries(Object.entries(companies).map(([key, company]) => {
    const slug = company.slug ?? key;
    return [key, {
      ...company,
      slug,
      ring: company.ring ?? (slug === 'test' ? 'test' : 'rest'),
      status: company.status ?? 'active',
      edition: company.edition ?? 'developers',
    }];
  }));
}

function fileRegistry(file) {
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  return { companies: withDefaults(parsed.companies) };
}

export function controlRunner({ env = process.env, file = REGISTRY_FILE } = {}) {
  const ref = env.FLEET_CONTROL_REF;
  if (!ref) throw new Error('FLEET_CONTROL_REF is required to reach the control project.');
  const { companies } = fileRegistry(file);
  if (Object.values(companies).some((company) => company.ref === ref)) {
    throw new Error('FLEET_CONTROL_REF must not be a company ref from the file registry; the control project is separate.');
  }
  return (sql) => runSql(ref, sql);
}

export async function readRegistry({
  source = registrySource(), run, file = REGISTRY_FILE, allowFileFallback = true, log = console.log,
} = {}) {
  if (source === 'file') return fileRegistry(file);
  if (source !== 'control') throw new Error(`Unknown registry source: ${source}`);
  try {
    const [row] = await (run ?? controlRunner())('SELECT control_private.registry() AS registry');
    return { companies: withDefaults(row?.registry?.companies) };
  } catch (error) {
    if (!allowFileFallback) throw error;
    log(`WARNING: could not read the control registry (${error.message}); using ${file}. This is allowed only for status or dry-run.`);
    return fileRegistry(file);
  }
}

/** Companies still operated by Wassel, including suspended companies whose code still runs. */
export function activeCompanies(registry) {
  return Object.values(registry.companies ?? {}).filter((company) => !['offboarding', 'removed'].includes(company.status ?? 'active'));
}

/** Only active and suspended companies receive a release. */
export function releasable(registry) {
  return activeCompanies(registry).filter((company) => ['active', 'suspended'].includes(company.status ?? 'active'));
}

/** Every company in the test ring; only the slug "test" has that ring by default. */
export function testSlugs(registry) {
  return Object.values(registry.companies ?? {})
    .filter((company) => (company.ring ?? (company.slug === 'test' ? 'test' : 'rest')) === 'test')
    .map((company) => company.slug);
}

/** The shared test-company choice for rollout ordering and wave zero. */
export function testCompanySelection(registry, { testSlug, testSlugs: suppliedTestSlugs } = {}) {
  const companies = Object.values(registry.companies ?? {});
  const ringSlugs = testSlugs(registry);
  const names = suppliedTestSlugs ?? (ringSlugs.length ? ringSlugs : testSlug ? [testSlug] : []);
  const rank = (company) => company.slug === testSlug ? 0 : company.slug === 'test' ? 1 : 2;
  const tests = names.map((slug) => {
    const company = companies.find((entry) => entry.slug === slug);
    if (!company) throw new Error(`the test company ${slug} is not in the registry`);
    return company;
  }).sort((a, b) => rank(a) - rank(b));
  if (!tests.length) throw new Error('the test company is not in the registry');
  const selected = new Set(tests.map((company) => company.slug));
  return { test: tests[0], tests, others: companies.filter((company) => !selected.has(company.slug)) };
}

function writeFileRegistry(file, companies) {
  let current = {};
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) current = parsed;
  } catch (error) {
    if (error?.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  const sorted = Object.fromEntries(Object.entries(companies).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(file, `${JSON.stringify({ ...current, companies: sorted }, null, 2)}\n`);
}

export async function upsertCompany(company, { source = registrySource(), run, file = REGISTRY_FILE } = {}) {
  if (!company?.slug) throw new Error('A company needs a slug.');
  if (source === 'control') {
    const normalized = withDefaults({ [company.slug]: company })[company.slug];
    await (run ?? controlRunner())(`SELECT control_private.company_upsert(${literal(JSON.stringify(normalized))}::jsonb)`);
    return;
  }
  if (source !== 'file') throw new Error(`Unknown registry source: ${source}`);
  const { companies } = fileRegistry(file);
  companies[company.slug] = withDefaults({
    [company.slug]: { ...companies[company.slug], ...company },
  })[company.slug];
  writeFileRegistry(file, companies);
}

export async function setCompanyStatus(slug, status, { source = registrySource(), run, file = REGISTRY_FILE } = {}) {
  if (source === 'control') {
    await (run ?? controlRunner())(`SELECT control_private.company_set_status(${literal(slug)}, ${literal(status)})`);
    return;
  }
  if (source !== 'file') throw new Error(`Unknown registry source: ${source}`);
  const { companies } = fileRegistry(file);
  if (!companies[slug]) throw new Error(`No company ${slug} in ${file}.`);
  companies[slug] = { ...companies[slug], status };
  writeFileRegistry(file, companies);
}
