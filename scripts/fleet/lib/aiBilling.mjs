/**
 * Shared pieces of the fleet's AI billing scripts (docs/ai-billing.md): the company list, the
 * Anthropic workspace and cost-report calls, the bill check and the spend limit a workspace
 * should carry. Nothing here prints a secret.
 */
import { existsSync, readFileSync } from 'node:fs';

export const REGISTRY = 'fleet/companies.json';
const ANTHROPIC = 'https://api.anthropic.com';
const ANTHROPIC_VERSION = '2023-06-01';

/** Every company in the registry, or the one named by --slug / --ref. */
export function companiesFrom(args, registryPath = REGISTRY) {
  if (!existsSync(registryPath)) throw new Error(`${registryPath} is missing.`);
  const all = Object.values(JSON.parse(readFileSync(registryPath, 'utf8')).companies ?? {});
  const pick = (name) => { const i = args.indexOf(`--${name}`); return i === -1 ? null : args[i + 1]; };
  const slug = pick('slug');
  const ref = pick('ref');
  const chosen = all.filter((c) => (!slug || c.slug === slug) && (!ref || c.ref === ref));
  if ((slug || ref) && !chosen.length) throw new Error(`No company ${slug ?? ref} in ${registryPath}.`);
  return chosen;
}

/** A month given as YYYY-MM, as the first day the database uses, and its UTC bounds for reports. */
export function monthBounds(text) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(text ?? '')) throw new Error('Pass --month YYYY-MM.');
  const [y, m] = text.split('-').map(Number);
  // The company's month runs in Riyadh time (UTC+3, no daylight saving).
  const start = new Date(Date.UTC(y, m - 1, 1, -3));
  const end = new Date(Date.UTC(y, m, 1, -3));
  return { month: `${text}-01`, start: start.toISOString(), end: end.toISOString() };
}

/**
 * The monthly spend limit to set on a company's Anthropic workspace: a little above its
 * ceiling at cost, so the provider stops the spend only if our own check failed.
 */
export function spendLimitUsd({ ceilingSar, usdToSar, marginPct, headroom = 1.2 }) {
  if (!(ceilingSar > 0) || !(usdToSar > 0)) return null;
  return Math.ceil((ceilingSar / usdToSar / (1 + (marginPct ?? 0) / 100)) * headroom);
}

/** Does the ledger agree with the provider's bill? Within 2% or half a dollar, whichever is more. */
export function compareBill(ledgerUsd, providerUsd) {
  if (providerUsd === null || providerUsd === undefined || !Number.isFinite(providerUsd)) return { checked: false };
  const diffUsd = Math.round((providerUsd - ledgerUsd) * 100) / 100;
  const tolerance = Math.max(0.5, Math.abs(providerUsd) * 0.02);
  return { checked: true, diffUsd, matches: Math.abs(diffUsd) <= tolerance, tolerance: Math.round(tolerance * 100) / 100 };
}

function adminHeaders(adminKey) {
  return { 'x-api-key': adminKey, 'anthropic-version': ANTHROPIC_VERSION, 'content-type': 'application/json' };
}

async function anthropic(adminKey, path, { method = 'GET', body, fetchImpl = fetch } = {}) {
  const res = await fetchImpl(`${ANTHROPIC}${path}`, { method, headers: adminHeaders(adminKey), body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Anthropic ${method} ${path.split('?')[0]}: HTTP ${res.status} ${json?.error?.type ?? ''} ${json?.error?.message ?? ''}`.trim());
  return json;
}

/** USD each workspace cost over [start, end), from the cost report (amounts are cents as decimal strings). */
export async function anthropicCostByWorkspace(adminKey, start, end, fetchImpl = fetch) {
  const totals = new Map();
  let page = null;
  for (let i = 0; i < 50; i += 1) {
    const qs = new URLSearchParams({ starting_at: start, ending_at: end, bucket_width: '1d', limit: '31' });
    qs.append('group_by[]', 'workspace_id');
    if (page) qs.set('page', page);
    const json = await anthropic(adminKey, `/v1/organizations/cost_report?${qs}`, { fetchImpl });
    for (const bucket of json.data ?? []) {
      for (const r of bucket.results ?? []) {
        const id = r.workspace_id ?? 'default';
        totals.set(id, (totals.get(id) ?? 0) + Number(r.amount ?? 0) / 100);
      }
    }
    if (!json.has_more) break;
    page = json.next_page;
  }
  return totals;
}

export async function findOrCreateWorkspace(adminKey, name, fetchImpl = fetch) {
  let after = null;
  for (let i = 0; i < 20; i += 1) {
    const qs = new URLSearchParams({ limit: '100', include_archived: 'false' });
    if (after) qs.set('after_id', after);
    const json = await anthropic(adminKey, `/v1/organizations/workspaces?${qs}`, { fetchImpl });
    const found = (json.data ?? []).find((w) => w.name === name);
    if (found) return { workspace: found, created: false };
    if (!json.has_more) break;
    after = json.last_id;
  }
  const workspace = await anthropic(adminKey, '/v1/organizations/workspaces', { method: 'POST', body: { name }, fetchImpl });
  return { workspace, created: true };
}

/** The workspace's active API keys (hints only: the Admin API never returns a key). */
export async function workspaceKeys(adminKey, workspaceId, fetchImpl = fetch) {
  const qs = new URLSearchParams({ limit: '100', status: 'active', workspace_id: workspaceId });
  const json = await anthropic(adminKey, `/v1/organizations/api_keys?${qs}`, { fetchImpl });
  return (json.data ?? []).filter((k) => (k.workspace_id ?? k.scope?.workspace_id) === workspaceId);
}

/** Does a stored key look like one of the workspace's keys? Compares only the hint's visible ends. */
export function keyMatchesHint(key, hint) {
  if (!key || !hint) return false;
  const [head, tail] = String(hint).split('...');
  return !!head && !!tail && key.startsWith(head) && key.endsWith(tail);
}

export const workspaceName = (company) => `Wassel developers · ${company.nameEn ?? company.slug}`;

/** The fields an AI invoice prints for Wassel (the issuer) and the buyer, each also as `<field>_ar` or `<field>_en`. */
export const PARTY_FIELDS = ['name', 'vat_number', 'cr_number', 'address', 'bank_name', 'iban', 'account_name', 'phone', 'email'];

/** Settings that belong to one company: sent to every company they would mix companies' data. */
export const ONE_COMPANY_SETTINGS = ['plan_key', 'invoice_prefix', 'buyer', 'staff_user_ids'];

/** Why a configure patch may not go out as asked: [] when it may. */
export function configureScopeProblems(patch, slug) {
  if (slug) return [];
  return ONE_COMPANY_SETTINGS.filter((k) => patch[k] !== undefined).map((k) => `${k} belongs to one company: pass --slug`);
}
const PARTY_KEYS = new Set(PARTY_FIELDS.flatMap((field) => [field, `${field}_ar`, `${field}_en`]));
// A present value of the wrong type is reported as such, not also as a missing field.
const partyHas = (party, field) => [field, `${field}_ar`, `${field}_en`].some((k) =>
  (typeof party[k] === 'string' && party[k].trim() !== '') || (party[k] !== undefined && typeof party[k] !== 'string'));

/**
 * What would print wrong on an invoice from this issuer or buyer file: unknown fields (they would
 * print blank), values that are not text, no name, and for Wassel its VAT number, address and IBAN.
 * [] when it is usable.
 */
export function partyProblems(kind, party) {
  if (!party || typeof party !== 'object' || Array.isArray(party)) return [`${kind}: the file is not a JSON object`];
  const problems = Object.keys(party).filter((k) => !PARTY_KEYS.has(k))
    .map((k) => `${kind}: unknown field "${k}" (an invoice prints ${PARTY_FIELDS.join(', ')}, each also as _ar or _en)`);
  problems.push(...Object.keys(party).filter((k) => PARTY_KEYS.has(k) && party[k] !== undefined && typeof party[k] !== 'string')
    .map((k) => `${kind}: ${k} must be text in quotes`));
  if (!partyHas(party, 'name')) problems.push(`${kind}: a name is needed (name, name_ar or name_en)`);
  if (kind === 'issuer') {
    for (const field of ['vat_number', 'address', 'iban']) {
      if (!partyHas(party, field)) problems.push(`issuer: ${field} is needed on Wassel's invoices`);
    }
  }
  return problems;
}
