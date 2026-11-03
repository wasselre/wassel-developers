#!/usr/bin/env node
/**
 * Wassel's AI billing settings across the fleet (docs/ai-billing.md). Every command changes the
 * named company, or every company in fleet/companies.json; each prints what it set.
 *
 *   node scripts/fleet/ai-billing.mjs configure [--slug s] [--plan base] [--margin 30] [--usd-to-sar 3.75] [--vat 15]
 *        [--prefix WD-MENA] [--connector none] [--terms 14] [--issuer-file .fleet/wassel-issuer.json] [--buyer-file <json>]
 *   node scripts/fleet/ai-billing.mjs plan --key growth --label-ar "باقة النمو" --label-en "Growth plan" --allowance 1000 [--sort 20] [--inactive]
 *   node scripts/fleet/ai-billing.mjs repair --slug s --hours 4      # Wassel's calls in that window are not billed; --hours 0 ends it
 *   node scripts/fleet/ai-billing.mjs staff --slug s --emails a@x,b@y  # Wassel staff accounts in the company: their calls are not billed
 *   node scripts/fleet/ai-billing.mjs reprice [--slug s]               # price calls whose price was unknown, after adding it
 *   node scripts/fleet/ai-billing.mjs recount --slug s --month 2026-11 # rebuild a month's counter from its ledger
 *
 * Wassel's own details (legal name, VAT number, address, bank, IBAN) and each buyer's come from
 * files kept in the ignored .fleet folder, never from the repository. Needs SUPABASE_ACCESS_TOKEN.
 */
import { readFileSync } from 'node:fs';
import { runSql } from './lib/supabase.mjs';
import { companiesFrom, monthBounds } from './lib/aiBilling.mjs';

const args = process.argv.slice(2);
const command = args[0];
const option = (name) => { const i = args.indexOf(`--${name}`); return i === -1 ? undefined : args[i + 1]; };
const quote = (v) => `'${String(v).replaceAll("'", "''")}'`;
const json = (v) => `${quote(JSON.stringify(v))}::jsonb`;
const number = (name) => { const v = option(name); if (v === undefined) return undefined; const n = Number(v); if (!Number.isFinite(n)) throw new Error(`--${name} is a number`); return n; };
const readJson = (path) => (path ? JSON.parse(readFileSync(path, 'utf8')) : undefined);

async function each(fn) {
  for (const company of companiesFrom(args)) {
    try { console.log(`${company.slug}: ${await fn(company)}`); }
    catch (error) { console.log(`${company.slug}: FAILED ${error.message}`); process.exitCode = 1; }
  }
}

if (command === 'configure') {
  const patch = Object.fromEntries(Object.entries({
    plan_key: option('plan'), margin_pct: number('margin'), usd_to_sar: number('usd-to-sar'), vat_pct: number('vat'),
    invoice_prefix: option('prefix'), invoice_connector: option('connector'), payment_terms_days: number('terms'),
    topup_min_sar: number('topup-min'), topup_max_sar: number('topup-max'), issuer: readJson(option('issuer-file')), buyer: readJson(option('buyer-file')),
  }).filter(([, v]) => v !== undefined));
  if (!Object.keys(patch).length) throw new Error('Nothing to set.');
  if (patch.invoice_prefix && !option('slug')) throw new Error('An invoice prefix belongs to one company: pass --slug.');
  await each(async (c) => {
    const [r] = await runSql(c.ref, `SELECT public.app_ai_billing_configure(${json(patch)}) AS s`);
    return `plan ${r.s.plan_key}, margin ${r.s.margin_pct}%, ${r.s.usd_to_sar} SAR/USD, VAT ${r.s.vat_pct}%, prefix ${r.s.invoice_prefix ?? '-'}, connector ${r.s.invoice_connector}`;
  });
} else if (command === 'plan') {
  const key = option('key');
  if (!key || !option('label-ar') || !option('label-en') || number('allowance') === undefined) throw new Error('Pass --key, --label-ar, --label-en and --allowance.');
  await each(async (c) => {
    const [r] = await runSql(c.ref, `SELECT public.app_ai_plan_set(${quote(key)}, ${quote(option('label-ar'))}, ${quote(option('label-en'))}, ${number('allowance')}, ${args.includes('--inactive') ? 'false' : 'true'}, ${number('sort') ?? 0}) AS p`);
    return `plan ${r.p.key}: SAR ${r.p.allowance_sar} a month${r.p.is_active ? '' : ' (inactive)'}`;
  });
} else if (command === 'repair') {
  if (!option('slug')) throw new Error('A repair window is for one company: pass --slug.');
  const hours = number('hours');
  if (hours === undefined || hours < 0 || hours > 72) throw new Error('--hours is 0 to 72.');
  await each(async (c) => {
    const until = hours === 0 ? null : new Date(Date.now() + hours * 3600_000).toISOString();
    await runSql(c.ref, `SELECT public.app_ai_billing_configure(${json({ repair_until: until })})`);
    return until ? `repair window open until ${until}: Wassel's calls are not billed` : 'repair window closed';
  });
} else if (command === 'staff') {
  const emails = (option('emails') ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (!option('slug')) throw new Error('Staff accounts belong to one company: pass --slug.');
  await each(async (c) => {
    const ids = emails.length ? await runSql(c.ref, `SELECT id FROM public.users WHERE lower(email) = ANY (ARRAY[${emails.map(quote).join(',')}]) AND is_active`) : [];
    if (ids.length !== emails.length) throw new Error(`found ${ids.length} of ${emails.length} active accounts`);
    await runSql(c.ref, `SELECT public.app_ai_billing_configure(${json({ staff_user_ids: ids.map((r) => r.id) })})`);
    return `${ids.length} Wassel staff accounts: their calls are not billed`;
  });
} else if (command === 'reprice') {
  await each(async (c) => {
    const [r] = await runSql(c.ref, 'SELECT public.app_ai_reprice_unknown() AS n');
    return `${r.n} calls priced`;
  });
} else if (command === 'recount') {
  const { month } = monthBounds(option('month'));
  if (!option('slug')) throw new Error('Pass --slug.');
  await each(async (c) => {
    const [r] = await runSql(c.ref, `SELECT public.app_ai_month_recount(${quote(month)}::date) AS m`);
    return `${month.slice(0, 7)} recounted: SAR ${r.m.used_sar}, ${r.m.billable_calls} charged calls`;
  });
} else {
  console.error('Commands: configure, plan, repair, staff, reprice, recount. See the header of this file.');
  process.exit(2);
}
