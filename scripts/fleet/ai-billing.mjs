#!/usr/bin/env node
/**
 * Wassel's AI billing settings across the fleet (docs/ai-billing.md). Every command changes the
 * named company, or every company in fleet/companies.json; each prints what it set.
 *
 *   node scripts/fleet/ai-billing.mjs configure [--slug s] [--plan base] [--margin 30] [--usd-to-sar 3.75] [--vat 15]
 *        [--prefix WD-MENA] [--connector none] [--terms 14] [--issuer-file .fleet/wassel-issuer.json] [--buyer-file <json>]
 *        [--support-email <address>] [--support-phone <number>]   # Wassel's contact, shown where the page says to contact Wassel
 *      --plan, --prefix and --buyer-file belong to one company and need --slug.
 *      An empty --support-email "" or --support-phone "" removes that contact.
 *   node scripts/fleet/ai-billing.mjs plan --key growth --label-ar "باقة النمو" --label-en "Growth plan" --allowance 1000 [--sort 20] [--inactive]
 *   node scripts/fleet/ai-billing.mjs repair --slug s --hours 4      # Wassel's calls in that window are not billed; --hours 0 ends it
 *   node scripts/fleet/ai-billing.mjs staff --slug s [--emails a@x,b@y | --add a@x | --remove a@x]  # Wassel staff in the company: not billed
 *   node scripts/fleet/ai-billing.mjs reprice [--slug s]               # record the cost of calls whose price was unknown (they stay unbilled)
 *   node scripts/fleet/ai-billing.mjs recount --slug s --month 2026-11 # rebuild a month's counter from its ledger
 *   node scripts/fleet/ai-billing.mjs paid --slug s --invoice WD-X-202611 --ref <bank reference>   # a bank transfer arrived
 *   node scripts/fleet/ai-billing.mjs tax-invoice --slug s --invoice WD-X-202611 --url <link> [--ref <tool's number>] [--connector manual]
 *   node scripts/fleet/ai-billing.mjs void --slug s --invoice WD-X-202611 --reason "<why>" [--reissue]  # unpaid only; --reissue issues its replacement
 *   node scripts/fleet/ai-billing.mjs reissue --slug s --month 2026-11                           # a new invoice after a void
 *
 * Wassel's own details (legal name, VAT number, address, bank, IBAN) and each buyer's come from
 * files kept in the ignored .fleet folder, never from the repository. Needs SUPABASE_ACCESS_TOKEN.
 */
import { readFileSync } from 'node:fs';
import { runSql } from './lib/supabase.mjs';
import { companiesFrom, configureScopeProblems, monthBounds, partyProblems } from './lib/aiBilling.mjs';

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

try {
if (command === 'configure') {
  const patch = Object.fromEntries(Object.entries({
    plan_key: option('plan'), margin_pct: number('margin'), usd_to_sar: number('usd-to-sar'), vat_pct: number('vat'),
    invoice_prefix: option('prefix'), invoice_connector: option('connector'), payment_terms_days: number('terms'),
    topup_min_sar: number('topup-min'), topup_max_sar: number('topup-max'), issuer: readJson(option('issuer-file')), buyer: readJson(option('buyer-file')),
    support_contact: args.includes('--support-email') || args.includes('--support-phone')
      ? Object.fromEntries(Object.entries({
        email: args.includes('--support-email') ? option('support-email') || null : undefined,
        phone: args.includes('--support-phone') ? option('support-phone') || null : undefined,
      }).filter(([, v]) => v !== undefined)) : undefined,
  }).filter(([, v]) => v !== undefined));
  if (!Object.keys(patch).length) throw new Error('Nothing to set.');
  // One company's buyer or invoice prefix sent to every company would mix their data.
  const scope = configureScopeProblems(patch, option('slug'));
  if (scope.length) throw new Error(scope.join('; '));
  // Invoice details are checked before they reach an invoice: a misnamed field would print blank.
  const problems = [...(patch.issuer ? partyProblems('issuer', patch.issuer) : []), ...(patch.buyer ? partyProblems('buyer', patch.buyer) : [])];
  if (problems.length) throw new Error(`Not set:\n  ${problems.join('\n  ')}`);
  await each(async (c) => {
    const [r] = await runSql(c.ref, `SELECT public.app_ai_billing_configure(${json(patch)}) AS s`);
    let line = `plan ${r.s.plan_key}, margin ${r.s.margin_pct}%, ${r.s.usd_to_sar} SAR/USD, VAT ${r.s.vat_pct}%, prefix ${r.s.invoice_prefix ?? '-'}, connector ${r.s.invoice_connector}`
      // A month keeps the plan, margin and rate it opened with (its first AI call).
      + (patch.plan_key || patch.margin_pct !== undefined || patch.usd_to_sar !== undefined
        ? '; plan, margin and rate apply from the next month, or from this one if it has had no AI use yet' : '');
    if (patch.plan_key) {
      const [plan] = await runSql(c.ref, `SELECT allowance_sar FROM public.app_ai_plans WHERE key = ${quote(patch.plan_key)}`);
      if (r.s.ceiling_sar !== null && plan && Number(r.s.ceiling_sar) < Number(plan.allowance_sar)) {
        line += `\n  ! its ceiling SAR ${r.s.ceiling_sar} is below the plan's SAR ${plan.allowance_sar}: AI pauses at the ceiling. The admins were told; they change it in Settings > AI use.`;
      } else if (r.s.ceiling_sar !== null && plan && Number(r.s.ceiling_sar) > Number(plan.allowance_sar)) {
        const beyond = Math.round((Number(r.s.ceiling_sar) - Number(plan.allowance_sar)) * 100) / 100;
        const withVat = (Math.round(beyond * (1 + Number(r.s.vat_pct) / 100) * 100) / 100).toFixed(2);
        line += `\n  ! its ceiling SAR ${r.s.ceiling_sar} stays above the plan's SAR ${plan.allowance_sar}: up to SAR ${beyond} beyond the allowance (SAR ${withVat} with VAT) can be invoiced each month. The admins were told.`;
      }
    }
    return line;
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
  const list = (name) => (option(name) ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (!option('slug')) throw new Error('Staff accounts belong to one company: pass --slug.');
  const [add, remove] = [list('add'), list('remove')];
  if (!args.includes('--emails') && !add.length && !remove.length && !args.includes('--clear')) throw new Error('Pass --emails (the whole list), --add, --remove or --clear.');
  if (args.includes('--emails') && !list('emails').length) throw new Error('--emails needs the list; to remove every staff account pass --clear.');
  await each(async (c) => {
    // The list before and after, so a change never drops someone unseen.
    const before = await runSql(c.ref, 'SELECT lower(u.email) AS email FROM public.users u, public.app_ai_billing_settings s WHERE s.id AND u.id = ANY (s.staff_user_ids) ORDER BY 1');
    const wanted = new Set(args.includes('--clear') ? [] : args.includes('--emails') ? list('emails') : before.map((r) => r.email));
    for (const e of add) wanted.add(e);
    for (const e of remove) wanted.delete(e);
    const emails = [...wanted];
    const ids = emails.length ? await runSql(c.ref, `SELECT id FROM public.users WHERE lower(email) = ANY (ARRAY[${emails.map(quote).join(',')}]) AND is_active`) : [];
    if (ids.length !== emails.length) throw new Error(`found ${ids.length} of ${emails.length} active accounts`);
    await runSql(c.ref, `SELECT public.app_ai_billing_configure(${json({ staff_user_ids: ids.map((r) => r.id) })})`);
    return `Wassel staff accounts, not billed: before ${before.map((r) => r.email).join(', ') || 'none'}; now ${emails.join(', ') || 'none'}`;
  });
} else if (command === 'reprice') {
  await each(async (c) => {
    const [r] = await runSql(c.ref, 'SELECT public.app_ai_reprice_unknown() AS n');
    return `${r.n} calls priced: their cost is recorded for the bill check; a call of unknown cost is never billed`;
  });
} else if (command === 'recount') {
  const { month } = monthBounds(option('month'));
  if (!option('slug')) throw new Error('Pass --slug.');
  await each(async (c) => {
    const [r] = await runSql(c.ref, `SELECT public.app_ai_month_recount(${quote(month)}::date) AS m`);
    return `${month.slice(0, 7)} recounted: SAR ${r.m.used_sar}, ${r.m.billable_calls} charged calls`;
  });
} else if (['paid', 'tax-invoice', 'void'].includes(command)) {
  // One invoice of one company, named by its number as printed on it.
  if (!option('slug') || !option('invoice')) throw new Error('Pass --slug and --invoice <number>.');
  await each(async (c) => {
    const [inv] = await runSql(c.ref, `SELECT id, status, total_sar, month FROM public.app_ai_invoices WHERE number = ${quote(option('invoice'))}`);
    if (!inv) throw new Error(`no invoice ${option('invoice')}`);
    if (command === 'paid') {
      if (!option('ref')) throw new Error('Pass --ref, the bank transfer\'s reference.');
      await runSql(c.ref, `SELECT public.app_ai_invoice_mark_paid(${quote(inv.id)}::uuid, ${quote(option('ref'))})`);
      return `invoice ${option('invoice')} (SAR ${inv.total_sar}) marked paid by bank transfer; the company's admins are told`;
    }
    if (command === 'tax-invoice') {
      if (!/^https:\/\//.test(option('url') ?? '')) throw new Error('Pass --url, the https link to the tax invoice in the invoicing tool.');
      const connector = option('connector') ?? 'manual';
      await runSql(c.ref, `SELECT public.app_ai_invoice_connector_set(${quote(inv.id)}::uuid, ${quote(connector)}, 'sent', ${option('ref') ? quote(option('ref')) : 'NULL'}, ${quote(option('url'))}, NULL)`);
      return `invoice ${option('invoice')}: the tax invoice is linked on its page`;
    }
    if (!option('reason')) throw new Error('Pass --reason: a voided invoice keeps why.');
    await runSql(c.ref, `SELECT public.app_ai_invoice_void(${quote(inv.id)}::uuid, ${quote(option('reason'))})`);
    if (!args.includes('--reissue')) {
      return `invoice ${option('invoice')} voided; its month has no invoice until: reissue --slug ${c.slug} --month ${String(inv.month).slice(0, 7)}`;
    }
    const [r] = await runSql(c.ref, `SELECT public.app_ai_invoice_reissue(${quote(inv.month)}::date) AS i`);
    return `invoice ${option('invoice')} voided and replaced by ${r.i.invoice_number}`;
  });
} else if (command === 'reissue') {
  const { month } = monthBounds(option('month'));
  if (!option('slug')) throw new Error('Pass --slug.');
  await each(async (c) => {
    const [r] = await runSql(c.ref, `SELECT public.app_ai_invoice_reissue(${quote(month)}::date) AS i`);
    return `${month.slice(0, 7)}: invoice ${r.i.invoice_number} issued in place of the voided one`;
  });
} else {
  console.error('Commands: configure, plan, repair, staff, reprice, recount, paid, tax-invoice, void, reissue. See the header of this file.');
  process.exit(2);
}
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}
