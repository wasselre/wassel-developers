/**
 * Shared pieces of the fleet's AI billing scripts (docs/ai-billing.md): the company list, the
 * shared Anthropic workspace and cost-report calls, the fleet bill check and organization cap.
 * Nothing here prints a secret.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const REGISTRY = 'fleet/companies.json';
const ANTHROPIC = 'https://api.anthropic.com';
const ANTHROPIC_VERSION = '2026-10-21';

/** An option's value is present and is not the next flag; an explicitly empty string stays empty. */
export function optionValue(args, name) {
  const i = args.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const value = args[i + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`--${name} needs a value.`);
  return value;
}

/** Wassel's support contact: blank removes a value; a present value must be usable text. */
export function contactProblems(contact) {
  const problems = [];
  const email = contact?.email;
  const phone = contact?.phone;
  if (email !== undefined && email !== null
    && (typeof email !== 'string' || (email.trim() !== '' && !/^[^\s@]+@[^\s@]+$/.test(email.trim())))) {
    problems.push('--support-email needs an email address containing @ in local-part@domain form.');
  }
  if (phone !== undefined && phone !== null
    && (typeof phone !== 'string' || (phone.trim() !== '' && !/\d/.test(phone)))) {
    problems.push('--support-phone needs a phone number containing at least one digit.');
  }
  return problems;
}

const quote = (v) => `'${String(v).replaceAll("'", "''")}'`;

const errorText = (error) => error instanceof Error ? error.message : String(error);
const retryExport = (slug, invoiceNumber) => `Retry with: node scripts/fleet/ai-billing.mjs export --slug ${slug} --invoice ${invoiceNumber}`;

/** A connector filename is local bookkeeping only; invoice numbers and slugs never become paths. */
export function safeInvoiceFilePart(value, label) {
  const safe = String(value ?? '').normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 120);
  if (!safe || safe === '.' || safe === '..') throw new Error(`${label} has no safe filename characters`);
  return safe;
}

/**
 * Write the neutral invoice JSON for the file connector, then mark it pending. A linked tax
 * invoice is evidence, not an export retry: leave its connector and URL untouched. The issued
 * invoice itself is never changed by a failed local write.
 */
export async function exportInvoiceFile({ slug, invoiceId, invoiceNumber, runSql, fileSystem = { mkdirSync, writeFileSync } }) {
  const retry = retryExport(slug, invoiceNumber);
  let exported;
  try {
    [exported] = await runSql(`SELECT public.app_ai_invoice_export(${quote(invoiceId)}::uuid) AS e`);
  } catch (error) {
    console.error(`Invoice ${invoiceNumber} could not be read for file export:`, error);
    throw new Error(`Invoice ${invoiceNumber} could not be read for export; its issued invoice is unchanged. ${retry}. Cause: ${errorText(error)}`);
  }
  const dir = join('.fleet', 'invoices');
  let path;
  try {
    if (!exported?.e || typeof exported.e !== 'object' || Array.isArray(exported.e)) throw new Error('the database returned no invoice JSON');
    path = join(dir, `${safeInvoiceFilePart(slug, 'Company slug')}-${safeInvoiceFilePart(invoiceNumber, 'Invoice number')}.json`);
    fileSystem.mkdirSync(dir, { recursive: true });
    fileSystem.writeFileSync(path, `${JSON.stringify(exported.e, null, 2)}\n`);
  } catch (error) {
    console.error(`Invoice ${invoiceNumber} JSON file could not be written:`, error);
    throw new Error(`Invoice ${invoiceNumber} was issued but its JSON file was not written; its invoice and connector are unchanged. ${retry}. Cause: ${errorText(error)}`);
  }
  try {
    const [current] = await runSql(`SELECT connector_status, connector_url FROM public.app_ai_invoices WHERE id = ${quote(invoiceId)}::uuid`);
    const linked = current?.connector_status === 'sent' && !!current.connector_url;
    if (!linked) {
      await runSql(`SELECT public.app_ai_invoice_connector_set(${quote(invoiceId)}::uuid, 'file', 'pending', ${quote(path)}, NULL, NULL)`);
    }
    return { path, linked };
  } catch (error) {
    console.error(`Invoice ${invoiceNumber} file export status could not be saved:`, error);
    throw new Error(`Invoice ${invoiceNumber} was written to ${path}, but its export status could not be saved; the issued invoice is intact. ${retry}. Cause: ${errorText(error)}`);
  }
}

/** Every company in the registry, or the one named by a non-blank --slug / project --ref. */
export function companiesFrom(args, registryPath = REGISTRY, { projectRef = true } = {}) {
  if (!existsSync(registryPath)) throw new Error(`${registryPath} is missing.`);
  const all = Object.values(JSON.parse(readFileSync(registryPath, 'utf8')).companies ?? {});
  const selector = (name) => {
    const value = optionValue(args, name);
    if (value !== undefined && !value.trim()) throw new Error(`--${name} needs a non-blank value.`);
    return value;
  };
  const slug = selector('slug');
  // Invoice commands use --ref for bank, tax-invoice and credit-note evidence, never a project.
  const ref = projectRef ? selector('ref') : undefined;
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

export function fleetOrganizationCap(spendUsd, capUsd = 1000) {
  const spend = Number(spendUsd);
  const cap = Number(capUsd);
  if (!Number.isFinite(spend) || spend < 0 || !Number.isFinite(cap) || cap <= 0) throw new Error('The fleet spend and organization cap must be valid dollar amounts.');
  const percent = spend / cap * 100;
  return { spendUsd: spend, capUsd: cap, percent, warn: percent >= 80, trouble: percent >= 95 };
}

export function anthropicCostFromSummary(summary) {
  return (summary?.by_supplier ?? []).filter((row) => row.provider === 'anthropic')
    .reduce((sum, row) => sum + Number(row.cost_usd ?? 0), 0);
}

export function compareFleetBill(summaries, providerUsd) {
  const ledgerUsd = summaries.reduce((sum, summary) => sum + anthropicCostFromSummary(summary), 0);
  return { ledgerUsd, ...compareBill(ledgerUsd, providerUsd) };
}

/** The first day of the month before `month` (YYYY-MM-DD). */
const previousMonth = (month) => {
  const d = new Date(`${String(month).slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 10);
};

/** The two documented Anthropic spend-limit stops, including the role lane's status-less text. */
export function isAnthropicSpendCapDetail(detail) {
  const text = String(detail ?? '');
  return (text.toLowerCase().includes('enforced_spend_limit_reached') && !/retry[-_ ]?after\s*[:=]/i.test(text))
    || (/\b400\b/.test(text) && /you have reached your specified (workspace )?api usage limits?/i.test(text));
}

function spendCapPosition(p) {
  const paused = p.paused.filter((f) => f.reason === 'quota' && isAnthropicSpendCapDetail(f.detail));
  if (!paused.length) return null;
  const until = paused.map((f) => f.retry_at).filter(Boolean).sort().at(-1) ?? null;
  return { count: paused.length, until };
}

const spendCapDate = (until) => until ? String(until).slice(0, 10) : 'the next monthly reset';

/**
 * Classify one fleet position independently of the report's output format. `trouble` is what makes
 * the command exit 1; reached ceilings, manual pauses and repair windows are listed but not counted.
 */
export function aiPositionProblems({ slug, position: p, now = new Date() }) {
  const problems = [];
  let needsWassel = 0;
  if (Number(p.blocked_runner_calls ?? 0) > 0) {
    problems.push(`${p.blocked_runner_calls} blocked runner ${p.blocked_runner_calls === 1 ? 'call' : 'calls'} this month: not charged; inspect the AI billing safeguard`);
    needsWassel += 1;
  }
  if (p.reached_at) problems.push(`ceiling reached ${p.reached_at}`);
  const spendCap = spendCapPosition(p);
  // One organization cap pauses many features, but it is one problem for Wassel to fix.
  const wasselPauses = p.paused.filter((f) => f.reason !== 'manual' && !(f.reason === 'quota' && isAnthropicSpendCapDetail(f.detail)));
  for (const f of p.paused) {
    if (f.reason === 'quota' && isAnthropicSpendCapDetail(f.detail)) continue;
    problems.push(`${f.feature} paused (${f.reason === 'manual' ? "the company's admin chose it" : f.reason}${f.detail ? `: ${String(f.detail).slice(0, 80)}` : ''})`);
  }
  if (spendCap) problems.push(`AI paused by the Anthropic organization spend cap until ${spendCapDate(spendCap.until)} (${spendCap.count} features)`);
  for (const u of p.unknown_prices) problems.push(`no price for ${u.provider}/${u.model} (${u.calls} calls)`);
  if (p.unclassified) problems.push(`${p.unclassified} ledger rows not classified (run ai-billing.mjs recount)`);
  // The database closes a month two days after it ends (late calls count); before that it is not due.
  const riyadhDay = Number(new Date(now.getTime() + 3 * 3600_000).toISOString().slice(8, 10));
  const closable = p.open_months.filter((m) => String(m) < p.month.slice(0, 7) + '-01' && (riyadhDay >= 3 || String(m) < previousMonth(p.month)));
  if (p.open_months.length) problems.push(`months to close: ${p.open_months.join(', ')}${closable.length ? '' : ' (not yet: two days after the month)'} (ai-statements.mjs --close)`);
  for (const m of p.uninvoiced_months ?? []) problems.push(`${String(m.month).slice(0, 7)}: SAR ${m.extra_sar} to invoice and no live invoice (ai-billing.mjs reissue --slug ${slug} --month ${String(m.month).slice(0, 7)})`);
  const today = now.toISOString().slice(0, 10);
  const overdue = p.open_invoices.filter((i) => String(i.due_on) < today);
  // Until a tax invoice is linked the reminder lasts after payment too. An older release lists
  // only unpaid invoices, so its open-invoice rule remains the fallback.
  const hasMissingTax = p.missing_tax_invoices !== undefined;
  const noTaxInvoice = hasMissingTax ? p.missing_tax_invoices : p.open_invoices.filter((i) => i.connector_status !== 'sent');
  for (const i of p.open_invoices) {
    problems.push(`invoice ${i.number} SAR ${i.total_sar} due ${i.due_on}${String(i.due_on) < today ? ' OVERDUE' : ''}`
      + (hasMissingTax || i.connector_status === 'sent' ? '' : ` (${i.connector_status}: issue the tax invoice, then ai-billing.mjs tax-invoice)`));
  }
  if (hasMissingTax) {
    for (const i of noTaxInvoice) {
      problems.push(`invoice ${i.number} SAR ${i.total_sar} (${i.status}, ${i.connector_status === 'pending'
        ? 'exported to a file, waiting for the tax invoice' : i.connector_status}): ${['not_connected', 'failed'].includes(i.connector_status)
          ? `export it first: node scripts/fleet/ai-billing.mjs export --slug ${slug} --invoice ${i.number}; then ` : ''}issue the tax invoice, then ai-billing.mjs tax-invoice`);
    }
  }
  for (const i of p.void_without_credit_note ?? []) {
    problems.push(`voided invoice ${i.number} has a linked tax invoice but no credit note: node scripts/fleet/ai-billing.mjs credit-note --slug ${slug} --invoice ${i.number} --ref <credit-note-reference> [--url <https-link>]; then node scripts/fleet/ai-billing.mjs reissue --slug ${slug} --month ${String(i.month).slice(0, 7)}`);
  }
  if (p.repair_until) problems.push(`repair window open until ${p.repair_until}`);
  if (p.support_set === false) problems.push('Wassel\'s support contact is not set: the page says "contact Wassel" with no contact (ai-billing.mjs configure --support-email)');
  needsWassel += wasselPauses.length + (spendCap ? 1 : 0) + (closable.length ? 1 : 0) + (p.uninvoiced_months ?? []).length + overdue.length + noTaxInvoice.length
    + (p.void_without_credit_note ?? []).length + (p.support_set === false ? 1 : 0);
  // Before the first invoice: a ceiling above the allowance can lead to one.
  const d = p.invoice_details;
  if (d && Number(p.admin_ceiling_sar) > Number(p.allowance_sar) && (!d.issuer || !d.buyer || !d.prefix)) {
    problems.push(`invoice details missing (${[!d.issuer && "Wassel's", !d.buyer && "the buyer's", !d.prefix && 'the number prefix'].filter(Boolean).join(', ')}): ai-billing.mjs configure`);
    needsWassel += 1;
  }
  return { problems, trouble: p.unknown_prices.length + (p.unclassified ? 1 : 0) + needsWassel, spendCap };
}

/** Run the report with injected reads, so human and JSON output always share the same exit status. */
export async function runAiReport({ args, companies, readPosition, orgCapUsd = 1000, now = () => new Date(), log = console.log }) {
  const rows = [];
  for (const company of companies) {
    try {
      rows.push({ slug: company.slug, position: await readPosition(company) });
    } catch (error) {
      rows.push({ slug: company.slug, error: error instanceof Error ? error.message : String(error) });
    }
  }

  let trouble = 0;
  const spendCaps = [];
  for (const row of rows) {
    const { slug, position: p, error } = row;
    if (error) {
      trouble += 1;
      if (!args.includes('--json')) log(`${slug}: could not read: ${error}`);
      continue;
    }
    if (!p) {
      if (!args.includes('--json')) log(`${slug}: AI billing is not installed yet`);
      continue;
    }
    const classified = aiPositionProblems({ slug, position: p, now: now() });
    trouble += classified.trouble;
    if (classified.spendCap) {
      row.spend_cap = true;
      spendCaps.push(classified.spendCap);
    }
    if (args.includes('--json')) continue;
    const share = p.ceiling_sar > 0 ? Math.round((p.used_sar / p.ceiling_sar) * 100) : 0;
    log(`${slug} ${p.month.slice(0, 7)}: SAR ${p.used_sar} of ${p.ceiling_sar} (${share}%), allowance ${p.allowance_sar}, cost $${p.cost_usd}, `
      + `${p.calls.billable} charged / ${p.calls.failed} failed / ${p.calls.unknown} unknown / ${p.calls.priced_late ?? 0} priced late / ${p.calls.free} Wassel / ${p.calls.refused} refused`);
    for (const line of classified.problems) log(`  - ${line}`);
  }
  const spendUsd = rows.reduce((sum, row) => sum + Number(row.position?.anthropic_cost_usd ?? row.position?.cost_usd ?? 0), 0);
  const cap = fleetOrganizationCap(spendUsd, orgCapUsd);
  if (cap.trouble) trouble += 1;
  if (!args.includes('--json')) {
    if (spendCaps.length) {
      const until = spendCaps.map((item) => item.until).filter(Boolean).sort().at(-1) ?? null;
      log(`ANTHROPIC ORGANIZATION SPEND CAP REACHED: ${spendCaps.length} companies paused until ${spendCapDate(until)}. Raise the cap in the Console, then run ai-billing.mjs resume-spend-cap --all`);
    }
    log(`Fleet Anthropic month spend: $${cap.spendUsd.toFixed(2)} of $${cap.capUsd.toFixed(2)} organization cap (${cap.percent.toFixed(1)}%)`
      + `${cap.trouble ? ': ACTION REQUIRED, at or above 95%' : cap.warn ? ': warning, at or above 80%' : ''}`);
  }
  if (args.includes('--json')) log(JSON.stringify(rows, null, 2));
  return trouble ? 1 : 0;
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

export async function findOrCreateWorkspace(adminKey, name, fetchImpl = fetch, { create = true } = {}) {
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
  if (!create) return { workspace: null, created: false };
  const workspace = await anthropic(adminKey, '/v1/organizations/workspaces', { method: 'POST', body: { name }, fetchImpl });
  return { workspace, created: true };
}

/** The workspace's active API keys (hints only: the Admin API never returns a key). */
export async function workspaceKeys(adminKey, workspaceId, fetchImpl = fetch) {
  const qs = new URLSearchParams({ limit: '100', status: 'active', workspace_id: workspaceId });
  const json = await anthropic(adminKey, `/v1/organizations/api_keys?${qs}`, { fetchImpl });
  return (json.data ?? []).filter((k) => (k.workspace_id ?? k.scope?.workspace_id) === workspaceId);
}

export async function deactivateWorkspaceKey(adminKey, keyId, fetchImpl = fetch) {
  if (!keyId) throw new Error('An Anthropic workspace key id is required.');
  return anthropic(adminKey, `/v1/organizations/api_keys/${encodeURIComponent(keyId)}`, {
    method: 'POST', body: { status: 'inactive' }, fetchImpl,
  });
}

/** Does a stored key look like one of the workspace's keys? Compares only the hint's visible ends. */
export function keyMatchesHint(key, hint) {
  if (!key || !hint) return false;
  const [head, tail] = String(hint).split('...');
  return !!head && !!tail && key.startsWith(head) && key.endsWith(tail);
}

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
