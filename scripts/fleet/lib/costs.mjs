/**
 * Monthly fleet cost readers and the shared-cost allocation rule. Provider responses and company
 * ledger reads are injected; this module makes no network requests. All amounts are USD at cost.
 * Provider parsers are built to the published spec, not observed live.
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
  const price = addon.variant?.price;
  if (!price || typeof price !== 'object') return undefined;
  let monthly = amount(price.amount, 'Supabase add-on');
  if (price.interval === 'hourly') monthly *= hoursInMonth(month);
  else if (price.interval !== 'monthly') throw new Error('Supabase add-on price interval must be monthly or hourly.');
  return monthly;
}

/** Read the documented project list and selected add-ons; the organisation fee is configured, not an API shape. */
export async function supabaseCosts(ctx = {}) {
  if (typeof ctx.api !== 'function') throw new Error('supabaseCosts needs an injected api(path).');
  const organizationSlug = ctx.organizationSlug ?? ctx.orgSlug
    ?? (typeof ctx.organization === 'string' ? ctx.organization : ctx.organization?.slug);
  const configuredFee = ctx.organizationFeeUsd ?? ctx.organization?.feeUsd;
  if (organizationSlug && configuredFee === undefined) throw new Error('Supabase organisation fee needs organizationFeeUsd.');

  const companies = contextCompanies(ctx);
  const byRef = new Map(companies.map((company) => [company.ref, company]));
  const projects = await ctx.api('/projects');
  if (!Array.isArray(projects)) throw new Error('Supabase GET /v1/projects did not return an array.');
  const rows = [];
  for (const project of projects) {
    const company = byRef.get(project?.ref);
    if (!company) continue;
    const response = await ctx.api(`/projects/${project.ref}/billing/addons`);
    if (!Array.isArray(response?.selected_addons) || !Array.isArray(response?.available_addons)) {
      throw new Error(`Supabase billing add-ons shape is invalid for ${company.slug}.`);
    }
    for (const addon of response.selected_addons) {
      const amountUsd = addonAmount(addon, ctx.month);
      if (amountUsd === undefined) throw new Error(`Supabase add-on price is missing for ${company.slug}.`);
      const type = text(addon.type, 'addon');
      const name = text(addon.variant?.name ?? addon.variant?.id, type);
      rows.push(costRow({
        slug: company.slug,
        provider: 'supabase',
        item: `${type === 'compute_instance' ? 'compute' : `add-on ${type}`}: ${name}`,
        amountUsd,
        source: 'supabase:management-api',
      }));
    }
  }

  if (configuredFee !== undefined) {
    rows.push(costRow({
      slug: null,
      provider: 'supabase',
      item: 'organisation fee',
      amountUsd: configuredFee,
      source: 'manual:supabase-organisation-fee',
    }));
  }
  return rows;
}

function vercelBillingPath(month, ctx) {
  const match = String(month ?? '').match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!match) throw new Error('Vercel charges need ctx.month as YYYY-MM.');
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  const params = new URLSearchParams({
    from: new Date(Date.UTC(year, monthNumber - 1, 1)).toISOString(),
    to: new Date(Date.UTC(year, monthNumber, 1)).toISOString(),
  });
  const scopes = [['teamId', ctx.teamId], ['slug', ctx.teamSlug], ['orgId', ctx.orgId]]
    .filter(([, value]) => typeof value === 'string' && value.trim());
  if (scopes.length !== 1) throw new Error('Vercel charges need exactly one of teamId, teamSlug or orgId.');
  params.set(scopes[0][0], scopes[0][1].trim());
  return `/v1/billing/charges?${params}`;
}

function focusJsonl(textBody) {
  if (typeof textBody !== 'string') throw new Error('Vercel charges must be FOCUS JSONL text.');
  return textBody.split(/\r?\n/).flatMap((line, index) => {
    if (!line.trim()) return [];
    let row;
    try { row = JSON.parse(line); } catch { throw new Error(`Vercel FOCUS JSONL line ${index + 1} is invalid.`); }
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`Vercel FOCUS JSONL line ${index + 1} is not an object.`);
    return [row];
  });
}

/** Read the documented FOCUS v1.3 JSONL charge stream and map its project tags through the registry. */
export async function vercelCosts(ctx = {}) {
  const jsonl = ctx.jsonl ?? await (async () => {
    if (typeof ctx.api !== 'function') throw new Error('vercelCosts needs an injected api(path) or JSONL text.');
    return ctx.api(vercelBillingPath(ctx.month, ctx));
  })();
  const companies = contextCompanies(ctx);
  const rows = [];
  for (const row of focusJsonl(jsonl)) {
    if (row.BillingCurrency !== 'USD') throw new Error('Vercel FOCUS charge currency is not USD.');
    const tags = row.Tags && typeof row.Tags === 'object' && !Array.isArray(row.Tags) ? row.Tags : {};
    const projectNames = [tags.ProjectName, tags.ProjectId].filter((value) => typeof value === 'string');
    const company = companies.find((candidate) => projectNames.some((name) => [candidate.hosting, `wd-${candidate.slug}`].includes(name)));
    const service = text(row.ServiceName, 'charge');
    const sku = text(row.SkuId, '');
    rows.push(costRow({
      slug: company?.slug ?? null,
      provider: 'vercel',
      item: sku ? `${service} (${sku})` : service,
      amountUsd: amount(row.BilledCost ?? row.EffectiveCost, 'Vercel FOCUS charge'),
      source: 'vercel:FOCUS-v1.3',
    }));
  }
  return rows;
}

/** Fly publishes machine shapes here but no billing shape, so machine data never becomes an invented cost. */
export async function flyCosts(ctx = {}) {
  if (ctx.rows !== undefined || ctx.export !== undefined) {
    throw new Error('Fly billing rows are not documented; use manualCosts for reconciled invoices.');
  }
  const machines = ctx.machines ?? [];
  if (!Array.isArray(machines)) throw new Error('Fly Machines API response must be an array.');
  for (const machine of machines) {
    if (typeof machine?.id !== 'string' || typeof machine?.name !== 'string' || typeof machine?.state !== 'string') {
      throw new Error('Fly Machines API row does not match the documented shape.');
    }
  }
  return [];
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
