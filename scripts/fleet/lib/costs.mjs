/**
 * Monthly fleet cost readers and the shared-cost allocation rule. Provider responses and company
 * ledger reads are injected; this module makes no network requests. All amounts are USD at cost.
 */
import { readFileSync } from 'node:fs';

const AMOUNT_KEYS = ['amountUsd', 'amount_usd', 'costUsd', 'cost_usd', 'amount', 'cost', 'total'];
const first = (object, keys) => {
  for (const key of keys) if (object?.[key] !== undefined && object[key] !== null) return object[key];
  return undefined;
};

function amount(value, label = 'cost') {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
    throw new Error(`${label} has no USD amount.`);
  }
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`${label} has an invalid USD amount.`);
  return number;
}

function amountFrom(row, keys = AMOUNT_KEYS) {
  const value = first(row, keys);
  return value === undefined ? undefined : amount(value);
}

function companiesOf(value) {
  if (Array.isArray(value)) return value;
  const companies = value?.companies ?? [];
  return Array.isArray(companies) ? companies : Object.values(companies);
}

function contextCompanies(ctx) {
  return companiesOf(ctx.companies ?? ctx.registry);
}

function rowsOf(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.rows)) return value.rows;
  if (Array.isArray(value?.data)) return value.data;
  return [];
}

function text(value, fallback) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function itemFrom(row, fallback = 'usage') {
  return text(first(row, ['item', 'metric', 'usage_type', 'usageType', 'product', 'description', 'name']), fallback);
}

function costRow({ slug = null, provider, item, amountUsd, source }) {
  if (slug !== null && (typeof slug !== 'string' || !slug.trim())) throw new Error('A cost row slug must be text or null.');
  if (!text(provider, '')) throw new Error('A cost row needs a provider.');
  if (!text(item, '')) throw new Error('A cost row needs an item.');
  return {
    slug: slug === null ? null : slug.trim(),
    provider: provider.trim(),
    item: item.trim(),
    amountUsd: amount(amountUsd),
    source: text(source, 'unknown'),
  };
}

function namedCompanySlug(name, suffix, companies) {
  if (typeof name !== 'string') return null;
  const match = name.match(new RegExp(`^wd-([a-z0-9][a-z0-9-]*)-${suffix}$`));
  if (!match) return null;
  return companies.find((company) => company.slug === match[1])?.slug ?? null;
}

function hoursInMonth(month) {
  const match = String(month ?? '').match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!match) throw new Error('Hourly Supabase prices need ctx.month as YYYY-MM.');
  return (new Date(Date.UTC(Number(match[1]), Number(match[2]), 1)) - new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1))) / 3600000;
}

function addonAmount(addon, month) {
  const price = addon.variant?.price ?? addon.price ?? {};
  let value = first(addon, ['amountUsd', 'amount_usd']);
  if (value === undefined) value = first(price, ['amountUsd', 'amount_usd', 'amount']);
  if (value === undefined) value = first(addon, ['priceUsd', 'price_usd']);
  if (value === undefined) return undefined;
  let monthly = amount(value, 'Supabase add-on');
  const interval = String(first(addon, ['interval']) ?? first(price, ['interval']) ?? 'monthly').toLowerCase();
  if (interval.includes('hour')) monthly *= hoursInMonth(month);
  else if (interval.includes('year') || interval.includes('annual')) monthly /= 12;
  return monthly;
}

/** Read selected add-ons for each registered project and, when configured, the organisation fee. */
export async function supabaseCosts(ctx = {}) {
  if (typeof ctx.api !== 'function') throw new Error('supabaseCosts needs an injected api(path).');
  const companies = contextCompanies(ctx);
  const rows = [];
  for (const company of companies) {
    if (!company.ref) continue;
    const response = await ctx.api(`/projects/${company.ref}/billing/addons`);
    const selected = Array.isArray(response) ? response : response?.selected_addons ?? response?.selectedAddons ?? response?.addons ?? [];
    for (const addon of selected) {
      const amountUsd = addonAmount(addon, ctx.month);
      if (amountUsd === undefined) throw new Error(`Supabase add-on price is missing for ${company.slug}.`);
      const type = text(addon.type ?? addon.addon_type, 'addon');
      const name = text(addon.variant?.name ?? addon.variant?.id ?? addon.name, type);
      rows.push(costRow({
        slug: company.slug,
        provider: 'supabase',
        item: `${type === 'compute_instance' ? 'compute' : `add-on ${type}`}: ${name}`,
        amountUsd,
        source: 'supabase:management-api',
      }));
    }
  }

  const organizationSlug = ctx.organizationSlug ?? ctx.orgSlug
    ?? (typeof ctx.organization === 'string' ? ctx.organization : ctx.organization?.slug);
  const configuredFee = ctx.organizationFeeUsd ?? ctx.organization?.feeUsd;
  if (organizationSlug || configuredFee !== undefined) {
    if (!organizationSlug) throw new Error('Supabase organisation fee needs organizationSlug.');
    const organisation = await ctx.api(`/organizations/${organizationSlug}`);
    const responseFee = amountFrom(organisation, ['feeUsd', 'fee_usd', 'amountUsd', 'amount_usd'])
      ?? amountFrom(organisation?.plan, ['feeUsd', 'fee_usd', 'amountUsd', 'amount_usd'])
      ?? amountFrom(organisation?.plan?.price, ['amountUsd', 'amount_usd', 'amount']);
    const fee = configuredFee ?? responseFee;
    if (fee === undefined) throw new Error('Supabase organisation fee is unavailable; pass organizationFeeUsd.');
    const plan = text(organisation?.plan?.name ?? organisation?.plan?.id ?? organisation?.name, 'plan');
    rows.push(costRow({
      slug: null,
      provider: 'supabase',
      item: `organisation ${plan}`,
      amountUsd: fee,
      source: 'supabase:management-api',
    }));
  }
  return rows;
}

/** Read parsed Vercel usage-export rows; fixed team charges stay shared unless a project is named. */
export async function vercelCosts(ctx = {}) {
  const companies = contextCompanies(ctx);
  const rows = [];
  for (const row of rowsOf(ctx.rows ?? ctx.export)) {
    const amountUsd = amountFrom(row);
    if (amountUsd === undefined) continue;
    const projectValue = first(row, ['project', 'projectName', 'project_name', 'projectId', 'project_id']);
    const project = typeof projectValue === 'object' ? projectValue?.name ?? projectValue?.id : projectValue;
    const company = companies.find((candidate) => [candidate.hosting, `wd-${candidate.slug}`, candidate.slug].includes(project));
    rows.push(costRow({
      slug: company?.slug ?? null,
      provider: 'vercel',
      item: itemFrom(row),
      amountUsd,
      source: row.source ?? 'vercel:usage-export',
    }));
  }
  return rows;
}

/** Read Fly app usage; only a registered wd-<slug>-ai app is assigned to that company. */
export async function flyCosts(ctx = {}) {
  const companies = contextCompanies(ctx);
  const rows = [];
  for (const row of rowsOf(ctx.rows ?? ctx.export)) {
    const amountUsd = amountFrom(row);
    if (amountUsd === undefined) continue;
    const app = first(row, ['app', 'appName', 'app_name', 'application']);
    const slug = namedCompanySlug(app, 'ai', companies);
    const baseItem = itemFrom(row);
    rows.push(costRow({
      slug,
      provider: 'fly',
      item: slug || !app ? baseItem : `${app}: ${baseItem}`,
      amountUsd,
      source: row.source ?? 'fly:usage-export',
    }));
  }
  return rows;
}

/** Read GCP billing-export rows; a registered wd-<slug>-gw project or label assigns the row. */
export async function gcpCosts(ctx = {}) {
  const companies = contextCompanies(ctx);
  const rows = [];
  for (const row of rowsOf(ctx.rows ?? ctx.export)) {
    const amountUsd = amountFrom(row);
    if (amountUsd === undefined) continue;
    const projectValue = first(row, ['project', 'projectId', 'project_id', 'projectName', 'project_name']);
    const project = typeof projectValue === 'object' ? projectValue?.name ?? projectValue?.id : projectValue;
    const labels = row.labels && typeof row.labels === 'object' ? Object.values(row.labels) : [];
    const candidates = [project, row.label, ...labels].filter((value) => typeof value === 'string');
    let slug = null;
    for (const candidate of candidates) {
      const tail = candidate.includes('/') ? candidate.split('/').at(-1) : candidate;
      slug = namedCompanySlug(tail, 'gw', companies);
      if (slug) break;
    }
    const baseItem = itemFrom(row, text(row.service?.description ?? row.sku?.description, 'usage'));
    rows.push(costRow({
      slug,
      provider: 'gcp',
      item: slug || !project ? baseItem : `${project}: ${baseItem}`,
      amountUsd,
      source: row.source ?? 'gcp:billing-export',
    }));
  }
  return rows;
}

/** Read hand-entered JSON rows, normally DuoPlus and DataImpulse, from a local file or injected rows. */
export async function manualCosts(ctx = {}) {
  let input = ctx.rows;
  if (input === undefined) {
    const file = ctx.file ?? ctx.path;
    if (!file) throw new Error('manualCosts needs a JSON file.');
    const read = ctx.read ?? readFileSync;
    input = JSON.parse(await read(file, 'utf8'));
  }
  return rowsOf(input).map((row) => costRow({
    slug: row.slug ?? null,
    provider: row.provider,
    item: row.item,
    amountUsd: amountFrom(row),
    source: row.source ?? 'manual',
  }));
}

/** Read each company's own AI ledger through the injected reader; price or charged SAR is never cost. */
export async function aiCosts(ctx = {}) {
  const read = ctx.readCompanyCosts ?? ctx.readCompany ?? ctx.readLedger;
  if (typeof read !== 'function') throw new Error('aiCosts needs an injected per-company ledger reader.');
  const rows = [];
  for (const company of contextCompanies(ctx)) {
    const result = await read(company, { month: ctx.month });
    const entries = Array.isArray(result) ? result : result?.rows ?? result?.by_supplier ?? (result ? [result] : []);
    for (const entry of entries) {
      const amountUsd = amountFrom(entry, ['costUsd', 'cost_usd', 'amountUsd', 'amount_usd']);
      if (amountUsd === undefined) throw new Error(`AI ledger cost is missing for ${company.slug}; a price is not a cost.`);
      const provider = text(entry.provider ?? entry.supplier, 'ai');
      const detail = [entry.feature, entry.model].filter((value) => typeof value === 'string' && value).join(' / ');
      rows.push(costRow({
        slug: company.slug,
        provider,
        item: text(entry.item, detail || `${provider} AI usage`),
        amountUsd,
        source: entry.source ?? 'ai:ledger',
      }));
    }
  }
  return rows;
}

const units = (value) => Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 10000);
const fromUnits = (value) => value / 10000;

/** Keep source rows and append per-company shared allocations, rounded with an exact integer remainder. */
export function splitShared(rows, activeSlugs) {
  const slugs = [...new Set(activeSlugs)];
  const shared = rows.filter((row) => row.slug === null);
  if (shared.length && !slugs.length) throw new Error('Shared costs need at least one active company.');
  const result = [...rows];
  for (const row of shared) {
    const total = units(amount(row.amountUsd));
    const base = Math.trunc(total / slugs.length);
    const remainder = total - base * slugs.length;
    slugs.forEach((slug, index) => {
      result.push({
        ...row,
        slug,
        item: `${row.item} (shared split)`,
        amountUsd: fromUnits(base + (index === 0 ? remainder : 0)),
        source: `split:${row.source}`,
        allocated: true,
      });
    });
  }
  return result;
}

const round4 = (value) => fromUnits(units(value));

/** Compare allocated provider cost with collected statements; null collected means not yet known. */
export function margin({ costsBySlug = {}, collectedBySlug = {} } = {}) {
  const bySlug = {};
  const alerts = [];
  const slugs = [...new Set([...Object.keys(costsBySlug), ...Object.keys(collectedBySlug ?? {})])].sort();
  for (const slug of slugs) {
    const cost = costsBySlug[slug];
    const paid = round4(Array.isArray(cost)
      ? cost.reduce((sum, row) => sum + amount(row.amountUsd), 0)
      : amount(cost ?? 0));
    const rawCollected = collectedBySlug?.[slug];
    const collected = rawCollected === null || rawCollected === undefined ? null : amount(rawCollected, `${slug} collected`);
    const difference = collected === null ? null : round4(collected - paid);
    bySlug[slug] = { paid, collected, margin: difference };
    if (difference !== null && difference < 0) alerts.push({ rule: 'margin_negative', level: 'today', slug });
  }
  return { bySlug, alerts };
}

/** Normalise reader and allocation rows to fleet_costs, using the first day of YYYY-MM. */
export function toControlRows(month, rows) {
  const match = String(month ?? '').match(/^(\d{4}-(?:0[1-9]|1[0-2]))(?:-01)?$/);
  if (!match) throw new Error('Pass month as YYYY-MM.');
  return rows.map((row) => ({
    month: `${match[1]}-01`,
    slug: row.slug ?? null,
    provider: text(row.provider, ''),
    item: text(row.item, ''),
    amount_usd: amount(row.amountUsd ?? row.amount_usd),
    source: text(row.source, 'unknown'),
  })).map((row) => {
    if (!row.provider || !row.item) throw new Error('Control cost rows need a provider and item.');
    return row;
  });
}
