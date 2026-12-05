import { readFileSync } from 'node:fs';
import { companiesFrom, monthBounds, optionValue } from './aiBilling.mjs';
import { hostedRefusal } from './supabase.mjs';

export { companiesFrom, monthBounds, optionValue };

export const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
export const sqlJson = (value) => `${quote(JSON.stringify(value))}::jsonb`;
export const errorText = (error) => error instanceof Error ? error.message : String(error);

export function numberOption(args, name, { required = false, min = 0, exclusiveMin = false } = {}) {
  const raw = optionValue(args, name);
  if (raw === undefined) {
    if (required) throw new Error(`Pass --${name}.`);
    return undefined;
  }
  if (raw.trim() === '') throw new Error(`--${name} is a number.`);
  const value = Number(raw);
  if (!Number.isFinite(value) || (exclusiveMin ? value <= min : value < min)) throw new Error(`--${name} is a number ${exclusiveMin ? 'above' : 'at least'} ${min}.`);
  return value;
}

export function requiredText(args, name) {
  const value = optionValue(args, name)?.trim();
  if (!value) throw new Error(`Pass --${name}.`);
  return value;
}

export function riyadhDate(now = new Date()) {
  return new Date(now.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
}

export function nextMonthStart(now = new Date()) {
  const today = riyadhDate(now);
  const [year, month] = today.split('-').map(Number);
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
}

export function parsePriceSet(args, now = new Date()) {
  if (args[0] !== 'price' || args[1] !== 'set') throw new Error('Expected price set.');
  const service = requiredText(args, 'service');
  if (!/^[a-z][a-z0-9_]{1,60}$/.test(service)) throw new Error('--service is not a valid service key.');
  const basis = requiredText(args, 'basis');
  if (!['usd', 'sar', 'fixed'].includes(basis)) throw new Error('--basis is usd, sar or fixed.');
  const cost = numberOption(args, 'cost', { required: true });
  const margin = numberOption(args, 'margin') ?? 30;
  const factor = numberOption(args, 'factor', { exclusiveMin: true }) ?? 1;
  const fixedText = optionValue(args, 'fixed');
  const unset = args.includes('--unset');
  if (fixedText !== undefined && unset) throw new Error('--fixed and --unset cannot be used together.');
  if (basis !== 'fixed' && (fixedText !== undefined || unset)) throw new Error('--fixed or --unset needs --basis fixed.');
  if (basis === 'fixed' && fixedText === undefined && !unset) throw new Error('For a fixed price, pass --fixed N or --unset.');
  const fixed = unset ? null : fixedText === undefined ? undefined : numberOption(args, 'fixed', { required: true });
  const from = requiredText(args, 'from');
  if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(from)) throw new Error('--from is YYYY-MM-01.');
  const allowNow = args.includes('--now');
  const reason = optionValue(args, 'reason')?.trim();
  if (allowNow && !reason) throw new Error('--now needs --reason.');
  if (from < nextMonthStart(now) && !allowNow) {
    throw new Error(`A price starts no earlier than ${nextMonthStart(now)}. For an earlier start, pass --now and --reason.`);
  }
  const slug = optionValue(args, 'slug')?.trim();
  if (!slug && !args.includes('--all')) throw new Error('Pass --slug for one company or --all for every company.');
  if (slug && args.includes('--all')) throw new Error('--slug and --all cannot be used together.');
  return { service, basis, cost, margin, factor, fixed, unset, from, reason: reason ?? null, slug: slug ?? null, all: args.includes('--all') };
}

export function priceSar({ basis, cost, factor = 1, margin = 30, fixed, usdToSar = 3.75, discountPct = 0 }) {
  if (basis === 'fixed' && (fixed === null || fixed === undefined)) return null;
  const beforeDiscount = basis === 'fixed' ? fixed
    : cost * (basis === 'usd' ? usdToSar : 1) * factor * (1 + margin / 100);
  return Math.round(beforeDiscount * (1 - discountPct / 100) * 10_000) / 10_000;
}

export function priceSetSql(options) {
  const fixed = options.basis !== 'fixed' ? null : options.unset ? null : options.fixed;
  const cost = options.basis === 'fixed' && options.unset ? null : options.cost;
  return `INSERT INTO public.app_price_list(service_key, unit, label_ar, label_en, cost_basis, cost_amount, cost_factor, margin_pct, fixed_price_sar, module, effective_from, source, is_active)
SELECT s.service_key,
  coalesce((SELECT p.unit FROM public.app_price_list p WHERE p.service_key = s.service_key ORDER BY p.effective_from DESC LIMIT 1), CASE WHEN s.kind = 'subscription' THEN 'month' ELSE ${quote(options.basis === 'sar' ? 'sar' : 'unit')} END),
  s.label_ar, s.label_en, ${quote(options.basis)}, ${cost === null ? 'NULL' : Number(cost)}, ${Number(options.factor)}, ${Number(options.margin)},
  ${fixed === null || fixed === undefined ? 'NULL' : Number(fixed)},
  coalesce((SELECT p.module FROM public.app_price_list p WHERE p.service_key = s.service_key ORDER BY p.effective_from DESC LIMIT 1), 'core'),
  ${quote(options.from)}::date, 'fleet:billing.mjs price set', true
FROM public.app_wallet_services s WHERE s.service_key = ${quote(options.service)}
ON CONFLICT (service_key, effective_from) DO UPDATE SET
  unit = EXCLUDED.unit, label_ar = EXCLUDED.label_ar, label_en = EXCLUDED.label_en, cost_basis = EXCLUDED.cost_basis,
  cost_amount = EXCLUDED.cost_amount, cost_factor = EXCLUDED.cost_factor, margin_pct = EXCLUDED.margin_pct,
  fixed_price_sar = EXCLUDED.fixed_price_sar, module = EXCLUDED.module, source = EXCLUDED.source, is_active = true
RETURNING service_key, effective_from`;
}

export function requireReason(args) {
  const reason = requiredText(args, 'reason');
  return reason;
}

export function requireSlug(args) {
  const slug = optionValue(args, 'slug')?.trim();
  if (!slug) throw new Error('This command changes one company: pass --slug.');
  return slug;
}

export function rpcResult(row, key = 'r') {
  const result = row?.[key];
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('The database returned no usable result.');
  if (result.ok === false) throw new Error(`The database refused: ${result.reason ?? 'unknown reason'}.`);
  return result;
}

export function reconciliationDifferences(expected, bills, tolerance = 0.02) {
  const keys = new Set();
  for (const row of expected) keys.add(`${row.slug}\0${row.service}`);
  for (const [slug, services] of Object.entries(bills ?? {})) {
    if (!services || typeof services !== 'object' || Array.isArray(services)) throw new Error(`Provider bills for ${slug} must be an object by service.`);
    for (const service of Object.keys(services)) keys.add(`${slug}\0${service}`);
  }
  const differences = [];
  for (const key of [...keys].sort()) {
    const [slug, service] = key.split('\0');
    const ledger = expected.find((row) => row.slug === slug && row.service === service);
    const expectedCost = Number(ledger?.cost_sar ?? 0);
    const rawProvider = bills?.[slug]?.[service];
    const providerCost = rawProvider === undefined || rawProvider === null || rawProvider === '' ? 0 : Number(rawProvider);
    if (!Number.isFinite(providerCost)) throw new Error(`Provider bill ${slug}/${service} is not a number.`);
    const difference = providerCost - expectedCost;
    const denominator = Math.abs(providerCost);
    const ratio = denominator === 0 ? (difference === 0 ? 0 : Infinity) : Math.abs(difference) / denominator;
    differences.push({ slug, service, expected_cost_sar: expectedCost, provider_cost_sar: providerCost, difference_sar: difference, ratio, matches: ratio <= tolerance });
  }
  return differences;
}

export async function runBillingReport({ companies, readPosition, bills = null, log = console.log }) {
  let trouble = 0;
  const expected = [];
  for (const company of companies) {
    try {
      const position = await readPosition(company);
      if (!position) { log(`${company.slug}: wallet billing is not installed yet`); continue; }
      log(`${company.slug}: balance SAR ${money(position.balance_sar)}, ${position.state}, owed SAR ${money(position.owed_sar)}`);
      log(`${company.slug}: ${String(position.over_hold_month).slice(0, 7)} over-hold SAR ${money(position.over_hold_sar)} absorbed by Wassel`);
      for (const hold of position.expired_holds ?? []) { log(`  ! expired hold ${hold.ref} (${hold.service_key}), expiry ${hold.expires_at}`); trouble += 1; }
      for (const month of position.unclosed_months ?? []) { log(`  ! unclosed month ${String(month).slice(0, 7)}`); trouble += 1; }
      for (const invoice of position.tax_exports_pending ?? []) { log(`  ! tax export pending ${invoice}`); trouble += 1; }
      for (const row of position.margin ?? []) {
        const margin = Number(row.billed_sar) - Number(row.cost_sar);
        log(`  ${row.service_key}: billed SAR ${money(row.billed_sar)}, cost SAR ${money(row.cost_sar)}, margin SAR ${money(margin)}`);
        if (Number(row.missing_cost_events ?? 0) > 0) {
          log(`  ! ${row.service_key}: ${row.missing_cost_events} meter events have no cost price`);
          trouble += 1;
        }
        expected.push({ slug: company.slug, service: row.service_key, cost_sar: Number(row.provider_cost_sar ?? row.cost_sar) });
      }
    } catch (error) {
      trouble += 1;
      log(`${company.slug}: could not read: ${errorText(error)}`);
    }
  }
  if (bills) {
    for (const difference of reconciliationDifferences(expected, bills)) {
      const percent = difference.ratio === Infinity ? 'unbounded' : `${(difference.ratio * 100).toFixed(2)}%`;
      log(`  ${difference.matches ? 'OK' : 'DIFF'} ${difference.slug}/${difference.service}: ledger cost SAR ${money(difference.expected_cost_sar)}, provider SAR ${money(difference.provider_cost_sar)}, difference ${percent}`);
      if (!difference.matches) trouble += 1;
    }
  }
  return trouble ? 1 : 0;
}

export function parseProviderBills(text) {
  const value = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('--bills must contain an object of company slug, then service totals.');
  for (const [slug, services] of Object.entries(value)) {
    if (!services || typeof services !== 'object' || Array.isArray(services)) throw new Error(`Provider bills for ${slug} must be an object by service.`);
  }
  return value;
}

export function selectedPitr(addons) {
  return (addons?.selected_addons ?? []).some((addon) => addon?.type === 'pitr' && addon?.variant?.id === 'pitr_7');
}

export function pitrAvailable(addons) {
  return (addons?.available_addons ?? []).some((addon) => addon?.type === 'pitr' && (addon?.variants ?? []).some((variant) => variant?.id === 'pitr_7'));
}

export async function readAddonWork(run, today) {
  const requests = await run("SELECT id, item, quantity, ref, state FROM public.app_addon_requests WHERE item = 'pitr' AND state IN ('requested', 'in_progress') ORDER BY created_at, id");
  const cancellations = await run(`SELECT id, ref, renews_on, state, cancel_at_period_end FROM public.app_subscriptions
    WHERE item = 'pitr' AND meta->>'provider_removed_at' IS NULL
      AND ((state = 'paused' AND meta->>'paused_after_owed' = 'true')
        OR (renews_on <= ${quote(today)}::date AND (state = 'cancelled' OR cancel_at_period_end)))
    ORDER BY renews_on, id`);
  return { requests, cancellations };
}

function livePitrSubscription(subscription, today) {
  return subscription && ['active', 'owed'].includes(subscription.state)
    && !(subscription.cancel_at_period_end && String(subscription.renews_on).slice(0, 10) <= today);
}

export async function runAddons({ companies, apply = false, runSqlFor, token, fetchImpl = fetch, today, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), log = console.log }) {
  let lastRequest = 0;
  let trouble = 0;
  const provider = async (ref, path, method = 'GET', body) => {
    const refusal = hostedRefusal(ref);
    if (refusal) throw new Error(refusal);
    if (!token) throw new Error('SUPABASE_ACCESS_TOKEN is not set.');
    const wait = Math.max(0, 1000 - (Date.now() - lastRequest));
    if (wait) await sleep(wait);
    lastRequest = Date.now();
    const response = await fetchImpl(`https://api.supabase.com/v1/projects/${ref}/billing/addons${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Supabase Management API ${method} addons: HTTP ${response.status} ${String(json?.message ?? json?.error ?? '').slice(0, 300)}`.trim());
    return json;
  };

  for (const company of companies) {
    const run = (sql) => runSqlFor(company, sql);
    let work;
    try {
      work = await readAddonWork(run, today);
      const retired = hostedRefusal(company.ref);
      if (retired) {
        if (work.requests.length || work.cancellations.length) {
          trouble += 1;
          log(`${company.slug}: SKIPPED ${work.requests.length} PITR request(s) and ${work.cancellations.length} removal(s), left as they are: ${retired}`);
        }
        continue;
      }
      for (const request of work.requests) log(`${company.slug}: ${apply ? 'activate' : 'would activate'} PITR pitr_7, quantity ${request.quantity}, request ${request.id}`);
      for (const subscription of work.cancellations) log(`${company.slug}: ${apply ? 'remove' : 'would remove'} PITR pitr_7 for ${subscription.ref}`);
    } catch (error) {
      trouble += 1;
      log(`${company.slug}: FAILED ${errorText(error)}`);
      continue;
    }
    if (!apply) continue;

    for (const request of work.requests) {
      const ref = `pitr:${company.slug}:${request.id}`;
      try {
        if (!Number.isSafeInteger(Number(request.quantity)) || Number(request.quantity) <= 0) throw new Error('the request quantity is invalid; request left open');
        const quantity = Number(request.quantity);
        const [check] = await run(`SELECT w.billing_mode, w.subscriptions_enabled,
          app_private.price_for('pitr') AS unit_price_sar,
          public.app_wallet_can_spend('pitr', app_private.price_for('pitr') * ${quantity}) AS spending,
          s.id AS subscription_id, s.item AS subscription_item, s.quantity AS subscription_quantity,
          s.state AS subscription_state, s.renews_on, s.cancel_at_period_end
          FROM public.app_wallet w
          LEFT JOIN public.app_subscriptions s ON s.ref = ${quote(ref)}
          WHERE w.id`);
        if (!check) throw new Error('wallet is not installed; request left open');
        if (check.billing_mode !== 'wallet') throw new Error(`wallet mode is off (billing_mode=${check.billing_mode}); request left open`);
        if (check.subscriptions_enabled !== true) throw new Error('subscriptions are off; request left open');
        const gate = check.spending;
        if (!gate || gate.ok !== true) throw new Error(`wallet spending refused PITR (${gate?.reason ?? 'no database answer'}); request left open`);
        const existing = check.subscription_id ? {
          id: check.subscription_id, item: check.subscription_item, quantity: check.subscription_quantity,
          state: check.subscription_state, renews_on: check.renews_on, cancel_at_period_end: check.cancel_at_period_end,
        } : null;
        if (existing && !livePitrSubscription(existing, today)) throw new Error(`subscription at ${ref} is ${existing.state ?? 'ended'}; request left open`);
        if (existing && (existing.item !== 'pitr' || Number(existing.quantity) !== quantity)) throw new Error(`subscription at ${ref} does not match the request; request left open`);

        await run(`UPDATE public.app_addon_requests SET state = 'in_progress', updated_at = now() WHERE id = ${quote(request.id)}::uuid AND state IN ('requested', 'in_progress')`);
        const before = await provider(company.ref, '');
        if (!pitrAvailable(before)) throw new Error('compute size needed: Supabase does not offer PITR for this project; no compute change was made');
        await provider(company.ref, '', 'PATCH', { addon_type: 'pitr', addon_variant: 'pitr_7' });
        const confirmed = await provider(company.ref, '');
        if (!selectedPitr(confirmed)) throw new Error('Supabase did not confirm selected_addons contains pitr_7; the subscription was not activated');
        const [activated] = await run(`SELECT public.app_subscription_activate('pitr', ${quantity}, ${quote(ref)}, ${sqlJson({ request_id: request.id })}) AS r`);
        const result = rpcResult(activated);
        if (result.already) {
          const [subscription] = await run(`SELECT id, item, quantity, state, renews_on, cancel_at_period_end FROM public.app_subscriptions WHERE ref = ${quote(ref)}`);
          if (!livePitrSubscription(subscription, today)) throw new Error(`activation returned already for a cancelled, paused or ended subscription at ${ref}; request left open`);
        }
        await run(`UPDATE public.app_addon_requests SET state = 'done', updated_at = now() WHERE id = ${quote(request.id)}::uuid`);
        log(`${company.slug}: PITR confirmed; subscription active and request ${request.id} done`);
      } catch (error) {
        trouble += 1;
        log(`${company.slug}: request ${request.id} FAILED ${errorText(error)}`);
      }
    }

    for (const subscription of work.cancellations) {
      try {
        await provider(company.ref, '/pitr_7', 'DELETE');
        const confirmed = await provider(company.ref, '');
        if (selectedPitr(confirmed)) throw new Error('Supabase still confirms PITR after removal; the subscription end was not recorded');
        const [ended] = await run(`SELECT public.app_subscription_end(${quote(subscription.ref)}, false) AS r`);
        rpcResult(ended);
        await run(`UPDATE public.app_subscriptions SET meta = meta || jsonb_build_object('provider_removed_at', now(), 'provider_removed_variant', 'pitr_7')
          WHERE id = ${quote(subscription.id)}::uuid AND meta->>'provider_removed_at' IS NULL`);
        log(`${company.slug}: PITR removal confirmed, subscription ended and provider removal recorded`);
      } catch (error) {
        trouble += 1;
        log(`${company.slug}: removal ${subscription.ref} FAILED ${errorText(error)}`);
      }
    }
  }
  return trouble ? 1 : 0;
}

export const money = (value) => Number(value ?? 0).toFixed(2);

export function walletMonthIdentity(month) {
  const values = ['opening_sar', 'money_in_sar', 'money_out_sar', 'closing_sar'].map((key) => Number(month?.[key]));
  if (values.some((value) => !Number.isFinite(value))) return false;
  const [opening, incoming, outgoing, closing] = values;
  return Math.round((opening + incoming - outgoing) * 100) === Math.round(closing * 100);
}

export async function runBillingClose({ companies, month: monthText, apply = false, runSqlFor, log = console.log }) {
  const { month } = monthBounds(monthText);
  let trouble = 0;
  for (const company of companies) {
    try {
      const run = (sql) => runSqlFor(company, sql);
      const [installed] = await run("SELECT to_regprocedure('public.app_wallet_month_close(date)') IS NOT NULL AS ok");
      if (!installed?.ok) throw new Error('wallet statements are not installed');
      if (!apply) {
        const [existing] = await run(`SELECT opening_sar, money_in_sar, money_out_sar, closing_sar FROM public.app_wallet_months WHERE month = ${quote(month)}::date`);
        if (existing) {
          if (!walletMonthIdentity(existing)) throw new Error('the stored month fails opening + in - out = closing');
          log(`${company.slug} ${monthText}: already closed; opening SAR ${money(existing.opening_sar)}, in SAR ${money(existing.money_in_sar)}, out SAR ${money(existing.money_out_sar)}, closing SAR ${money(existing.closing_sar)}`);
        } else {
          log(`${company.slug} ${monthText}: would close the wallet month (dry run; no write)`);
        }
        continue;
      }
      const [row] = await run(`SELECT public.app_wallet_month_close(${quote(month)}::date) AS r`);
      const closed = rpcResult(row);
      if (!walletMonthIdentity(closed)) throw new Error('the closed month fails opening + in - out = closing');
      log(`${company.slug} ${monthText}: ${closed.already_closed ? 'already closed' : 'closed'}; opening SAR ${money(closed.opening_sar)}, in SAR ${money(closed.money_in_sar)}, out SAR ${money(closed.money_out_sar)}, closing SAR ${money(closed.closing_sar)}`);
    } catch (error) {
      trouble += 1;
      log(`${company.slug} ${monthText}: FAILED ${errorText(error)}`);
    }
  }
  return trouble ? 1 : 0;
}

function signedAmount(args) {
  const raw = requiredText(args, 'amount');
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount === 0) throw new Error('--amount is a non-zero number.');
  return amount;
}

export async function runBillingCommand({ args, companies, apply = false, runSqlFor, now = new Date(), log = console.log }) {
  const command = args[0];
  let trouble = 0;
  const each = async (fn) => {
    for (const company of companies) {
      try { await fn(company); }
      catch (error) { trouble += 1; log(`${company.slug}: FAILED ${errorText(error)}`); }
    }
  };

  if (command === 'mode') {
    requireSlug(args);
    if (args.includes('--wallet') === args.includes('--postpaid')) throw new Error('Pass exactly one of --wallet or --postpaid.');
    const mode = args.includes('--wallet') ? 'wallet' : 'ai_postpaid';
    const reason = requireReason(args);
    const force = args.includes('--force');
    await each(async (company) => {
      log(`${company.slug}: ${apply ? 'switch' : 'would switch'} billing mode to ${mode}; reason: ${reason}${force ? '; force outside the Riyadh days 1–3 switch window' : ''}${apply ? '' : ' (dry run; no write)'}`);
      if (!apply) return;
      const [row] = await runSqlFor(company, `SELECT public.app_wallet_switch_mode(${quote(mode)}, ${quote(reason)}, ${force}) AS r`);
      const result = rpcResult(row);
      log(`${company.slug}: mode ${result.mode}, carried SAR ${money(result.carried_sar)}${result.already ? ' (already)' : ''}`);
    });
  } else if (command === 'price' && args[1] === 'set') {
    const options = parsePriceSet(args, now);
    const listPrice = priceSar(options);
    await each(async (company) => {
      log(`${company.slug}: ${apply ? 'set' : 'would set'} ${options.service} from ${options.from}; basis ${options.basis}, cost ${options.cost}, factor ${options.factor}, margin ${options.margin}%`
        + `${options.basis === 'fixed' ? `, fixed price ${options.unset ? 'NULL (price_unset)' : `SAR ${money(options.fixed)}`}` : `, list price before company discount ${listPrice === null ? 'NULL' : `SAR ${money(listPrice)}`}`}${apply ? '' : ' (dry run; no write)'}`);
      if (!apply) return;
      const rows = await runSqlFor(company, priceSetSql(options));
      if (!rows?.length) throw new Error(`unknown service ${options.service}; no price row was written`);
      log(`${company.slug}: price row stored for ${rows[0].service_key}, effective ${String(rows[0].effective_from).slice(0, 10)}`);
    });
  } else if (command === 'price' && args[1] === 'list') {
    requireSlug(args);
    await each(async (company) => {
      const rows = await runSqlFor(company, `SELECT service_key, unit, label_ar, label_en, cost_basis, cost_amount, cost_factor, margin_pct, fixed_price_sar, module, effective_from, source, is_active
        FROM public.app_price_list ORDER BY service_key, effective_from`);
      if (!rows.length) log(`${company.slug}: no price rows`);
      for (const row of rows) {
        log(`${company.slug}: ${row.service_key} ${String(row.effective_from).slice(0, 10)} ${row.is_active ? 'active' : 'inactive'}; ${row.label_ar} / ${row.label_en}; ${row.cost_basis} cost ${row.cost_amount ?? 'NULL'}, factor ${row.cost_factor}, margin ${row.margin_pct}%`
          + `${row.cost_basis === 'fixed' ? `, fixed ${row.fixed_price_sar === null ? 'NULL (price_unset)' : `SAR ${money(row.fixed_price_sar)}`}` : ''}; ${row.unit}; ${row.module}; ${row.source}`);
      }
    });
  } else if (command === 'topup') {
    requireSlug(args);
    const amount = numberOption(args, 'amount', { required: true, exclusiveMin: true });
    const bankRef = requiredText(args, 'ref');
    const note = optionValue(args, 'note')?.trim() || null;
    await each(async (company) => {
      log(`${company.slug}: ${apply ? 'record' : 'would record'} bank top-up SAR ${money(amount)}, bank ref ${bankRef}${apply ? '' : ' (dry run; no write)'}`);
      if (!apply) return;
      const [row] = await runSqlFor(company, `SELECT public.app_wallet_transfer_topup(${Number(amount)}, ${quote(bankRef)}, ${note === null ? 'NULL' : quote(note)}) AS r`);
      const result = rpcResult(row);
      log(`${company.slug}: payment ${result.payment_id}, credited SAR ${money(result.credited_sar)}, mode ${result.mode}${result.already ? ' (already)' : ''}`);
    });
  } else if (command === 'adjust') {
    requireSlug(args);
    const amount = signedAmount(args);
    const reason = requireReason(args);
    const ref = requiredText(args, 'ref');
    await each(async (company) => {
      log(`${company.slug}: ${apply ? 'record' : 'would record'} adjustment ${amount > 0 ? '+' : ''}${money(amount)} SAR, ref ${ref}; reason: ${reason}${apply ? '' : ' (dry run; no write)'}`);
      if (!apply) return;
      const functionName = amount < 0 ? 'app_wallet_debit' : 'app_wallet_credit';
      const [row] = await runSqlFor(company, `SELECT public.${functionName}('adjust', ${Number(Math.abs(amount))}, ${quote(ref)}, ${quote(reason)}, ${sqlJson({ source: 'fleet:billing.mjs adjust' })}) AS r`);
      const result = rpcResult(row);
      log(amount < 0
        ? `${company.slug}: adjustment recorded; balance SAR ${money(result.balance_sar)}, mode ${result.mode}${result.already ? ' (already)' : ''}`
        : `${company.slug}: credited SAR ${money(result.credited_sar)}, owed paid SAR ${money(result.owed_paid_sar)}, mode ${result.mode}${result.already ? ' (already)' : ''}`);
    });
  } else if (command === 'refund') {
    requireSlug(args);
    const amount = numberOption(args, 'amount', { required: true, exclusiveMin: true });
    const to = requiredText(args, 'to');
    if (!['card', 'transfer'].includes(to)) throw new Error('--to is card or transfer.');
    const creditNote = requiredText(args, 'credit-note');
    const reason = optionValue(args, 'reason')?.trim() || 'Contract-end wallet refund';
    await each(async (company) => {
      const [check] = await runSqlFor(company, `SELECT w.balance_sar, latest.month AS closed_month, latest.frozen AS month_frozen,
        (date_trunc('month', now() AT TIME ZONE app_private.ai_zone()) - interval '1 month')::date AS previous_month,
        EXISTS (SELECT 1 FROM public.app_wallet_holds WHERE state = 'open' AND NOT shadow) AS generic_hold,
        EXISTS (SELECT 1 FROM public.app_ai_holds WHERE settled_at IS NULL) AS ai_hold,
        EXISTS (SELECT 1 FROM public.app_wallet_ledger l
          WHERE latest.month IS NOT NULL AND l.kind <> 'refund' AND l.pocket = 'main' AND l.amount_sar <> 0
            AND l.at >= app_private.ai_month_end(latest.month)) AS activity_after_close
        FROM public.app_wallet w
        LEFT JOIN LATERAL (SELECT month, frozen FROM public.app_wallet_months ORDER BY month DESC LIMIT 1) latest ON true
        WHERE w.id`);
      if (!check) throw new Error('wallet is not installed');
      if (check.generic_hold || check.ai_hold) throw new Error('open wallet or AI holds must be settled or released before a refund; refund refused');
      if (amount > Number(check.balance_sar)) throw new Error(`refund SAR ${money(amount)} exceeds the main balance SAR ${money(check.balance_sar)}`);
      if (!check.closed_month || check.month_frozen !== true) throw new Error(`the latest wallet month ${check.closed_month ? String(check.closed_month).slice(0, 7) : 'is unknown'} is not closed; refund refused`);
      if (String(check.closed_month).slice(0, 10) !== String(check.previous_month).slice(0, 10)) {
        throw new Error(`the previous calendar month ${String(check.previous_month).slice(0, 7)} must be the latest closed month, not ${String(check.closed_month).slice(0, 7)}; refund refused`);
      }
      if (check.activity_after_close) throw new Error('non-refund wallet activity exists after the previous month was closed; refund refused');
      log(`${company.slug}: ${apply ? 'refund' : 'would refund'} SAR ${money(amount)} to ${to}, credit note ${creditNote}; previous month ${String(check.closed_month).slice(0, 7)} is closed; reason: ${reason}${apply ? '' : ' (dry run; no write)'}`);
      if (!apply) return;
      const [row] = await runSqlFor(company, `SELECT public.app_wallet_debit('refund', ${Number(amount)}, ${quote(creditNote)}, ${quote(reason)}, ${sqlJson({ credit_note: creditNote, to, source: 'fleet:billing.mjs refund' })}) AS r`);
      const result = rpcResult(row);
      log(`${company.slug}: refund recorded; balance SAR ${money(result.balance_sar)}, mode ${result.mode}${result.already ? ' (already)' : ''}`);
      if (to === 'card') {
        const payments = await runSqlFor(company, `SELECT id::text AS payment_id, provider_ref, gross_sar FROM public.app_wallet_payments
          WHERE method = 'card' AND status = 'paid' AND provider_ref IS NOT NULL ORDER BY paid_at, id`);
        for (const payment of payments) {
          log(`${company.slug}: refund by hand in Moyasar: payment id ${payment.provider_ref} (wallet payment ${payment.payment_id}, gross SAR ${money(payment.gross_sar)})`);
        }
      }
    });
  } else if (command === 'subscriptions') {
    requireSlug(args);
    if (args.includes('--on') === args.includes('--off')) throw new Error('Pass exactly one of --on or --off.');
    const enabled = args.includes('--on');
    const reason = requireReason(args);
    await each(async (company) => {
      log(`${company.slug}: ${apply ? 'switch' : 'would switch'} add-on subscriptions ${enabled ? 'on' : 'off'}; reason: ${reason}${enabled ? '; shadow add-ons become paid from today, prorated' : ''}${apply ? '' : ' (dry run; no write)'}`);
      if (!apply) return;
      const [row] = await runSqlFor(company, `SELECT public.app_wallet_subscriptions_set(${enabled}) AS r`);
      const result = rpcResult(row);
      log(`${company.slug}: subscriptions ${result.subscriptions_enabled ? 'on' : 'off'} (mode ${result.mode}); activated ${result.activated}, charged SAR ${money(result.charged_sar)}`);
    });
  } else if (['discount', 'floor', 'credit-limit', 'storage-gb'].includes(command)) {
    requireSlug(args);
    const option = command === 'discount' ? 'pct' : command === 'storage-gb' ? 'gb' : 'sar';
    const value = numberOption(args, option, { required: true });
    if (command === 'discount' && value > 100) throw new Error('--pct is between 0 and 100.');
    const reason = requireReason(args);
    const values = [
      command === 'discount' ? Number(value) : 'NULL',
      command === 'floor' ? Number(value) : 'NULL',
      command === 'credit-limit' ? Number(value) : 'NULL',
      command === 'storage-gb' ? Number(value) : 'NULL',
    ];
    const valueText = command === 'discount' ? `${value}%` : command === 'storage-gb' ? `${value} GB` : `SAR ${money(value)}`;
    await each(async (company) => {
      log(`${company.slug}: ${apply ? 'set' : 'would set'} ${command} to ${valueText}; reason: ${reason}${apply ? '' : ' (dry run; no write)'}`);
      if (!apply) return;
      const [row] = await runSqlFor(company, `SELECT public.app_wallet_settings_set(${values.join(', ')}, ${quote(reason)}) AS r`);
      const result = rpcResult(row);
      log(`${company.slug}: discount ${result.discount_pct}%, floor SAR ${money(result.floor_sar)}, credit limit SAR ${money(result.credit_limit_sar)}, included storage ${result.included_storage_gb} GB`);
    });
  } else {
    throw new Error('Commands: mode, subscriptions, price set, price list, topup, adjust, refund, discount, floor, credit-limit, storage-gb. Run with --help for usage.');
  }
  return trouble ? 1 : 0;
}

export async function readWalletPosition(company, month, runSqlFor) {
  const run = (sql) => runSqlFor(company, sql);
  const [installed] = await run("SELECT to_regclass('public.app_wallet') IS NOT NULL AND to_regclass('public.app_wallet_months') IS NOT NULL AS ok");
  if (!installed?.ok) return null;
  const [wallet] = await run('SELECT balance_sar, state, owed_sar FROM public.app_wallet WHERE id');
  if (!wallet) throw new Error('the wallet row is missing');
  const [overHoldRow] = await run(`SELECT app_private.wallet_over_hold_month(${quote(month)}::date) AS r`);
  const overHold = rpcResult(overHoldRow);
  const expired_holds = await run(`SELECT ref, service_key, expires_at FROM public.app_wallet_holds
    WHERE state = 'open' AND expires_at IS NOT NULL AND expires_at < now()
    UNION ALL
    SELECT id::text, 'ai:' || feature, expires_at FROM public.app_ai_holds WHERE settled_at IS NULL AND expires_at < now()
    ORDER BY expires_at, ref`);
  const unclosedMonths = await run(`WITH activity AS (
      SELECT app_private.ai_month_of(at) AS month FROM public.app_wallet_ledger
      UNION SELECT month FROM public.app_meter_events
    )
    SELECT a.month FROM activity a LEFT JOIN public.app_wallet_months m ON m.month = a.month
    WHERE m.month IS NULL AND app_private.ai_month_end(a.month) + interval '2 days' <= now() ORDER BY a.month`);
  const pending = await run("SELECT payment_id::text FROM public.app_wallet_tax_exports WHERE status = 'pending' ORDER BY created_at, payment_id");
  const margin = await run(`WITH scoped AS (
      SELECT e.*, coalesce(am.usd_to_sar, settings.usd_to_sar, 3.75) AS usd_to_sar
      FROM public.app_meter_events e
      CROSS JOIN public.app_ai_billing_settings settings
      LEFT JOIN public.app_ai_months am ON am.month = e.month
      WHERE e.month = ${quote(month)}::date AND settings.id
    ), priced AS (
      SELECT e.*, p.cost_basis, p.cost_amount, p.cost_factor FROM scoped e
      LEFT JOIN LATERAL (
        SELECT p.cost_basis, p.cost_amount, p.cost_factor FROM public.app_price_list p
        WHERE p.service_key = e.service_key AND p.is_active AND p.effective_from <= (e.at AT TIME ZONE 'Asia/Riyadh')::date
        ORDER BY p.effective_from DESC LIMIT 1
      ) p ON true
    )
    SELECT service_key,
      coalesce(round(sum(amount_sar) FILTER (WHERE outcome = 'charged'), 4), 0) AS billed_sar,
      round(sum(quantity * coalesce(cost_amount, 0) * CASE WHEN cost_basis = 'usd' THEN usd_to_sar ELSE 1 END * coalesce(cost_factor, 1)), 4) AS cost_sar,
      round(sum(quantity * coalesce(cost_amount, 0) * CASE WHEN cost_basis = 'usd' THEN usd_to_sar ELSE 1 END), 4) AS provider_cost_sar,
      count(*) FILTER (WHERE cost_amount IS NULL)::int AS missing_cost_events
    FROM priced GROUP BY service_key ORDER BY service_key`);
  return {
    ...wallet,
    over_hold_month: String(overHold.month).slice(0, 10),
    over_hold_sar: Number(overHold.over_hold_sar),
    expired_holds,
    unclosed_months: unclosedMonths.map((row) => row.month),
    tax_exports_pending: pending.map((row) => row.payment_id),
    margin,
  };
}

/** Prints a fleet script's header comment and reports whether --help was asked; makes no network call. */
export function printHelpIf(args, scriptUrl, log = console.log) {
  if (!args.includes('--help') && !args.includes('-h')) return false;
  const text = readFileSync(new URL(scriptUrl), 'utf8');
  const header = /\/\*\*([\s\S]*?)\*\//.exec(text)?.[1] ?? '';
  log(header.split('\n').map((line) => line.replace(/^\s*\* ?/, '')).join('\n').trim());
  return true;
}
