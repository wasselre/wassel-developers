import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  nextMonthStart, parsePriceSet, parseProviderBills, priceSar, priceSetSql, readWalletPosition, reconciliationDifferences,
  printHelpIf, runAddons, runBillingClose, runBillingCommand, runBillingReport, walletMonthIdentity,
} from './lib/billing.mjs';

const NOW = new Date('2026-11-11T12:00:00Z');
const priceArgs = ['price', 'set', '--service', 'pitr', '--cost', '100', '--basis', 'usd', '--from', '2026-12-01', '--all'];

describe('fleet wallet prices and arguments', () => {
  it('parses a fleet-wide price and writes the reviewed row shape', () => {
    const parsed = parsePriceSet(priceArgs, NOW);
    expect(parsed).toMatchObject({ service: 'pitr', cost: 100, basis: 'usd', margin: 30, factor: 1, from: '2026-12-01', all: true });
    const sql = priceSetSql(parsed);
    expect(sql).toContain("cost_basis, cost_amount");
    expect(sql).toContain("'usd', 100, 1, 30");
    expect(sql).toContain("'2026-12-01'::date");
  });

  it('requires an explicit company scope and a future month unless --now has a reason', () => {
    expect(() => parsePriceSet(priceArgs.slice(0, -1), NOW)).toThrow(/--slug.*--all/);
    expect(() => parsePriceSet([...priceArgs.slice(0, -2), '2026-11-01', '--all'], NOW)).toThrow(/no earlier than 2026-12-01/);
    expect(() => parsePriceSet([...priceArgs.slice(0, -2), '2026-11-01', '--all', '--now'], NOW)).toThrow(/--now needs --reason/);
    expect(parsePriceSet([...priceArgs.slice(0, -2), '2026-11-01', '--all', '--now', '--reason', 'approved correction'], NOW).from).toBe('2026-11-01');
    expect(nextMonthStart(NOW)).toBe('2026-12-01');
  });

  it('requires a deliberate fixed value or NULL for subscription prices', () => {
    const base = ['price', 'set', '--service', 'base_developers', '--cost', '46', '--basis', 'fixed', '--from', '2026-12-01', '--all'];
    expect(() => parsePriceSet(base, NOW)).toThrow(/--fixed N or --unset/);
    expect(parsePriceSet([...base, '--unset'], NOW).fixed).toBeNull();
    expect(priceSetSql(parsePriceSet([...base, '--unset'], NOW))).toContain('NULL, 1, 30,\n  NULL');
    expect(parsePriceSet([...base, '--fixed', '500'], NOW).fixed).toBe(500);
  });

  it('matches the database price arithmetic at four decimals, including an unset fixed price', () => {
    expect(priceSar({ basis: 'usd', cost: 1, factor: 1.02, margin: 30, discountPct: 10 })).toBe(4.4753);
    expect(priceSar({ basis: 'sar', cost: 100, factor: 1.1, margin: 30 })).toBe(143);
    expect(priceSar({ basis: 'fixed', cost: 46, fixed: 500, discountPct: 10 })).toBe(450);
    expect(priceSar({ basis: 'fixed', cost: null, fixed: null })).toBeNull();
  });
});

const position = () => ({
  balance_sar: 500, state: 'active', owed_sar: 0, over_hold_month: '2026-11-01', over_hold_sar: 12.3456,
  expired_holds: [], unclosed_months: [], tax_exports_pending: [],
  margin: [{ service_key: 'ai', billed_sar: 130, cost_sar: 100 }],
});

describe('fleet reconciliation report', () => {
  it.each([[103, 1], [101, 0]])('exits correctly for a planted provider difference of SAR %s', async (provider, expectedExit) => {
    const logs = [];
    const exit = await runBillingReport({
      companies: [{ slug: 'synthetic', ref: 'fake-synthetic-1' }],
      readPosition: async () => position(),
      bills: { synthetic: { ai: provider } },
      log: (line) => logs.push(line),
    });
    expect(exit).toBe(expectedExit);
    expect(logs.join('\n')).toContain('synthetic/ai');
    expect(logs.join('\n')).toContain('2026-11 over-hold SAR 12.35 absorbed by Wassel');
  });

  it('reads the month over-hold total as Wassel-absorbed wallet position', async () => {
    const calls = [];
    const run = vi.fn(async (_company, sql) => {
      calls.push(sql);
      if (sql.includes('to_regclass')) return [{ ok: true }];
      if (sql.includes('SELECT balance_sar, state, owed_sar')) return [{ balance_sar: 500, state: 'active', owed_sar: 0 }];
      if (sql.includes('wallet_over_hold_month')) return [{ r: { month: '2026-11-01', over_hold_sar: '12.3456' } }];
      return [];
    });
    const result = await readWalletPosition({ slug: 'synthetic', ref: 'fake-synthetic-1' }, '2026-11-01', run);
    expect(result).toMatchObject({ over_hold_month: '2026-11-01', over_hold_sar: 12.3456 });
    expect(calls.some((sql) => sql.includes("app_private.wallet_over_hold_month('2026-11-01'::date)"))).toBe(true);
  });

  it('compares both missing and additional provider totals and validates the input shape', () => {
    const rows = reconciliationDifferences([{ slug: 'synthetic', service: 'ai', cost_sar: 100 }], { synthetic: { ads_spend: 10 } });
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => !row.matches)).toBe(true);
    expect(parseProviderBills('{"synthetic":{"ai":100}}')).toEqual({ synthetic: { ai: 100 } });
    expect(() => parseProviderBills('[]')).toThrow(/object/);
  });
});

const company = { slug: 'synthetic', ref: 'fake-synthetic-1' };
const addonWork = {
  requests: [{ id: '11111111-1111-4111-8111-111111111111', item: 'pitr', quantity: 1, ref: 'addon:synthetic', state: 'requested' }],
  cancellations: [],
};

function addonSql(work = addonWork, overrides = {}) {
  const calls = [];
  const requests = (work.requests ?? []).map((request) => ({ ...request }));
  const subscriptions = [...(work.subscriptions ?? []), ...(work.cancellations ?? [])].map((subscription) => ({ ...subscription }));
  return {
    calls,
    requests,
    subscriptions,
    run: async (_company, sql) => {
      calls.push(sql);
      if (sql.startsWith('UPDATE public.app_addon_requests')) {
        const state = sql.match(/SET state = '([^']+)'/)?.[1];
        const id = sql.match(/WHERE id = '([^']+)'::uuid/)?.[1];
        const request = requests.find((row) => row.id === id);
        if (request) request.state = state;
        return [];
      }
      if (sql.startsWith('UPDATE public.app_subscriptions')) {
        const id = sql.match(/WHERE id = '([^']+)'::uuid/)?.[1];
        const subscription = subscriptions.find((row) => row.id === id);
        if (subscription) {
          subscription.provider_removed_at = '2026-11-11T12:00:00Z';
          subscription.provider_removed_variant = 'pitr_7';
        }
        return [];
      }
      if (sql.includes('FROM public.app_addon_requests')) return requests.filter((request) => ['requested', 'in_progress'].includes(request.state));
      if (sql.includes('app_wallet_can_spend')) {
        const ref = sql.match(/s\.ref = '([^']+)'/)?.[1];
        const existing = subscriptions.find((subscription) => subscription.ref === ref);
        return [{
          billing_mode: 'wallet', subscriptions_enabled: true, unit_price_sar: 100,
          ...overrides,
          spending: overrides.spending ?? { ok: true, mode: 'wallet' },
          subscription_id: existing?.id ?? null,
          subscription_item: existing?.item ?? 'pitr',
          subscription_quantity: existing?.quantity ?? 1,
          subscription_state: existing?.state ?? null,
          renews_on: existing?.renews_on ?? null,
          cancel_at_period_end: existing?.cancel_at_period_end ?? false,
        }];
      }
      if (sql.includes('app_subscription_activate')) {
        const result = work.activationResult ?? { ok: true, mode: 'wallet' };
        if (result.already && work.activationSubscription && !subscriptions.some((row) => row.ref === work.activationSubscription.ref)) {
          subscriptions.push({ ...work.activationSubscription });
        }
        return [{ r: result }];
      }
      if (sql.includes('app_subscription_end')) {
        const ref = sql.match(/app_subscription_end\('([^']+)'/)?.[1];
        const subscription = subscriptions.find((row) => row.ref === ref);
        if (subscription) {
          subscription.state = 'cancelled';
          subscription.cancel_at_period_end = false;
        }
        return [{ r: { ok: true } }];
      }
      if (sql.includes('FROM public.app_subscriptions') && sql.includes('WHERE ref =')) {
        const ref = sql.match(/WHERE ref = '([^']+)'/)?.[1];
        return subscriptions.filter((subscription) => subscription.ref === ref);
      }
      if (sql.includes('FROM public.app_subscriptions')) {
        return subscriptions.filter((subscription) => !subscription.provider_removed_at && (
          (subscription.state === 'paused' && subscription.paused_after_owed === true)
          || (String(subscription.renews_on).slice(0, 10) <= '2026-11-11'
            && (subscription.state === 'cancelled' || subscription.cancel_at_period_end))
        ));
      }
      return [];
    },
  };
}

describe('PITR fleet add-ons', () => {
  it('does nothing without --apply and needs no token or provider fetch', async () => {
    const { calls, run } = addonSql();
    const fetchImpl = vi.fn();
    const logs = [];
    const exit = await runAddons({ companies: [company], runSqlFor: run, fetchImpl, today: '2026-11-11', log: (line) => logs.push(line) });
    expect(exit).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(calls.every((sql) => sql.startsWith('SELECT'))).toBe(true);
    expect(logs.join('\n')).toContain('would activate PITR pitr_7');
  });

  it('applies pitr_7, confirms it, then activates the subscription and completes the request', async () => {
    const { calls, run } = addonSql();
    const providerCalls = [];
    const available = { selected_addons: [], available_addons: [{ type: 'pitr', variants: [{ id: 'pitr_7', name: '7 days' }] }] };
    const selected = { ...available, selected_addons: [{ type: 'pitr', variant: { id: 'pitr_7', name: '7 days' } }] };
    const fetchImpl = vi.fn(async (url, init) => {
      providerCalls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
      return new Response(JSON.stringify(providerCalls.length === 3 ? selected : available), { status: 200 });
    });
    const logs = [];
    const exit = await runAddons({ companies: [company], apply: true, token: 'synthetic-token', runSqlFor: run, fetchImpl, sleep: async () => {}, today: '2026-11-11', log: (line) => logs.push(line) });
    expect(exit).toBe(0);
    expect(providerCalls.map((call) => call.method)).toEqual(['GET', 'PATCH', 'GET']);
    expect(providerCalls[1].body).toEqual({ addon_type: 'pitr', addon_variant: 'pitr_7' });
    expect(providerCalls.every((call) => call.url.startsWith('https://api.supabase.com/v1/projects/fake-synthetic-1/billing/addons'))).toBe(true);
    const ref = 'pitr:synthetic:11111111-1111-4111-8111-111111111111';
    expect(calls.some((sql) => sql.includes(`app_subscription_activate('pitr', 1, '${ref}'`))).toBe(true);
    expect(calls.at(-1)).toContain("state = 'done'");
    expect(logs.join('\n')).not.toContain('synthetic-token');
  });

  it.each([
    ['wallet mode is off', { billing_mode: 'ai_postpaid' }, 'wallet mode is off'],
    ['subscriptions are off', { subscriptions_enabled: false }, 'subscriptions are off'],
    ['spending is refused', { spending: { ok: false, mode: 'wallet', reason: 'insufficient_funds' } }, 'insufficient_funds'],
  ])('leaves PITR requested without provider work when %s', async (_label, override, reason) => {
    const { calls, run, requests } = addonSql(addonWork, override);
    const fetchImpl = vi.fn();
    const logs = [];
    const exit = await runAddons({ companies: [company], apply: true, runSqlFor: run, fetchImpl, today: '2026-11-11', log: (line) => logs.push(line) });
    expect(exit).toBe(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(requests[0].state).toBe('requested');
    expect(calls.some((sql) => sql.startsWith('UPDATE public.app_addon_requests'))).toBe(false);
    expect(logs.join('\n')).toContain(reason);
  });

  it('refuses an existing cancelled subscription before any provider call', async () => {
    const ref = 'pitr:synthetic:11111111-1111-4111-8111-111111111111';
    const work = { ...addonWork, subscriptions: [{ id: 'sub-cancelled', ref, item: 'pitr', quantity: 1, state: 'cancelled', renews_on: '2026-12-01', cancel_at_period_end: false }] };
    const { run, requests } = addonSql(work);
    const fetchImpl = vi.fn();
    const exit = await runAddons({ companies: [company], apply: true, runSqlFor: run, fetchImpl, today: '2026-11-11', log: () => {} });
    expect(exit).toBe(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(requests[0].state).toBe('requested');
  });

  it('treats an already answer for a cancelled subscription as failure, never done', async () => {
    const ref = 'pitr:synthetic:11111111-1111-4111-8111-111111111111';
    const work = {
      ...addonWork,
      activationResult: { ok: true, mode: 'wallet', already: true },
      activationSubscription: { id: 'sub-already', ref, item: 'pitr', quantity: 1, state: 'cancelled', renews_on: '2026-11-01', cancel_at_period_end: false },
    };
    const { run, requests } = addonSql(work);
    const available = { selected_addons: [], available_addons: [{ type: 'pitr', variants: [{ id: 'pitr_7' }] }] };
    const selected = { ...available, selected_addons: [{ type: 'pitr', variant: { id: 'pitr_7' } }] };
    let calls = 0;
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(++calls === 3 ? selected : available), { status: 200 }));
    const logs = [];
    const exit = await runAddons({ companies: [company], apply: true, token: 'synthetic-token', runSqlFor: run, fetchImpl, today: '2026-11-11', log: (line) => logs.push(line) });
    expect(exit).toBe(1);
    expect(requests[0].state).toBe('in_progress');
    expect(logs.join('\n')).toContain('already for a cancelled, paused or ended subscription');
  });

  it('refuses when PITR is unavailable and never changes compute or activates a subscription', async () => {
    const { calls, run } = addonSql();
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ selected_addons: [], available_addons: [] }), { status: 200 }));
    const logs = [];
    const exit = await runAddons({ companies: [company], apply: true, token: 'synthetic-token', runSqlFor: run, fetchImpl, sleep: async () => {}, today: '2026-11-11', log: (line) => logs.push(line) });
    expect(exit).toBe(1);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(calls.some((sql) => sql.includes('app_subscription_activate'))).toBe(false);
    expect(logs.join('\n')).toContain('compute size needed');
  });

  it('records an elapsed cancellation removal and a second apply has no work and needs no token', async () => {
    const work = { requests: [], cancellations: [{ id: 'sub-1', ref: 'pitr:synthetic', renews_on: '2026-11-01', state: 'cancelled' }] };
    const { calls, run, subscriptions } = addonSql(work);
    const methods = [];
    const fetchImpl = vi.fn(async (_url, init) => {
      methods.push(init.method);
      return new Response(JSON.stringify({ selected_addons: [], available_addons: [{ type: 'pitr', variants: [{ id: 'pitr_7' }] }] }), { status: 200 });
    });
    const options = { companies: [company], apply: true, runSqlFor: run, fetchImpl, sleep: async () => {}, today: '2026-11-11', log: () => {} };
    expect(await runAddons({ ...options, token: 'synthetic-token' })).toBe(0);
    expect(methods).toEqual(['DELETE', 'GET']);
    expect(calls.some((sql) => sql.includes("app_subscription_end('pitr:synthetic', false)"))).toBe(true);
    expect(calls.some((sql) => sql.includes("'provider_removed_at', now()") && sql.includes("'provider_removed_variant', 'pitr_7'"))).toBe(true);
    expect(subscriptions[0].provider_removed_at).toBeTruthy();

    const beforeSecondRun = calls.length;
    fetchImpl.mockClear();
    expect(await runAddons(options)).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(calls.slice(beforeSecondRun).every((sql) => sql.startsWith('SELECT'))).toBe(true);
  });

  it('removes PITR paused after its owed grace period and records the removal', async () => {
    const work = { requests: [], cancellations: [{ id: 'sub-paused', ref: 'pitr:synthetic:paused', renews_on: '2026-12-01', state: 'paused', paused_after_owed: true }] };
    const { calls, run, subscriptions } = addonSql(work);
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ selected_addons: [], available_addons: [] }), { status: 200 }));
    const exit = await runAddons({ companies: [company], apply: true, token: 'synthetic-token', runSqlFor: run, fetchImpl, sleep: async () => {}, today: '2026-11-11', log: () => {} });
    expect(exit).toBe(0);
    expect(fetchImpl.mock.calls.map(([, init]) => init.method)).toEqual(['DELETE', 'GET']);
    expect(calls.some((sql) => sql.includes("app_subscription_end('pitr:synthetic:paused', false)"))).toBe(true);
    expect(subscriptions[0]).toMatchObject({ state: 'cancelled', provider_removed_variant: 'pitr_7' });
  });

  it('never re-applies paused PITR with provider_removed_at without a new request', async () => {
    const work = { requests: [], cancellations: [{
      id: 'sub-removed', ref: 'pitr:synthetic:removed', renews_on: '2026-12-01', state: 'paused',
      paused_after_owed: true, provider_removed_at: '2026-11-11T12:00:00Z', provider_removed_variant: 'pitr_7',
    }] };
    const { calls, run } = addonSql(work);
    const fetchImpl = vi.fn();
    const exit = await runAddons({ companies: [company], apply: true, runSqlFor: run, fetchImpl, today: '2026-11-11', log: () => {} });
    expect(exit).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(calls.some((sql) => sql.includes('app_subscription_activate'))).toBe(false);
    expect(calls.every((sql) => sql.startsWith('SELECT'))).toBe(true);
    expect(calls.find((sql) => sql.includes('FROM public.app_subscriptions'))).toContain("meta->>'provider_removed_at' IS NULL");
  });

  it('documents that only PITR is handled and storage packs activate in the database', () => {
    const help = readFileSync(new URL('./addons.mjs', import.meta.url), 'utf8');
    expect(help).toContain('Applies only requested PITR');
    expect(help).toContain('Storage packs activate inside app_addon_request');
    expect(help).toContain('other add-ons stay with their owning segment');
  });
});

describe('fleet billing commands', () => {
  it.each([[['--on'], true], [['--off'], false]])('subscriptions %s calls the database switch with a reason', async (flag, enabled) => {
    const calls = [];
    const run = vi.fn(async (_company, sql) => {
      calls.push(sql);
      return [{ r: { ok: true, subscriptions_enabled: enabled, mode: 'wallet', activated: 0, charged_sar: 0 } }];
    });
    const logs = [];
    const exit = await runBillingCommand({ args: ['subscriptions', '--slug', 'synthetic', ...flag, '--reason', 'owner step'], companies: [company], apply: true, runSqlFor: run, log: (line) => logs.push(line) });
    expect(exit).toBe(0);
    expect(calls).toEqual([`SELECT public.app_wallet_subscriptions_set(${enabled}) AS r`]);
    expect(logs.join('\n')).toContain(`subscriptions ${enabled ? 'on' : 'off'}`);
  });

  it('subscriptions needs exactly one of --on or --off and a reason', async () => {
    const run = vi.fn();
    await expect(runBillingCommand({ args: ['subscriptions', '--slug', 'synthetic', '--reason', 'x'], companies: [company], apply: true, runSqlFor: run, log: () => {} })).rejects.toThrow('Pass exactly one of --on or --off.');
    await expect(runBillingCommand({ args: ['subscriptions', '--slug', 'synthetic', '--on'], companies: [company], apply: true, runSqlFor: run, log: () => {} })).rejects.toThrow('Pass --reason.');
    expect(run).not.toHaveBeenCalled();
  });

  it.each(['billing', 'addons', 'billing-close', 'billing-report'])('%s --help prints the usage header and touches no company', (script) => {
    const logs = [];
    expect(printHelpIf(['--help'], new URL(`./${script}.mjs`, import.meta.url).href, (line) => logs.push(line))).toBe(true);
    expect(logs.join('\n').length).toBeGreaterThan(40);
    expect(logs.join('\n')).not.toContain('/**');
    expect(printHelpIf(['--slug', 'synthetic'], new URL(`./${script}.mjs`, import.meta.url).href, () => {})).toBe(false);
  });

  it.each([
    ['mode', ['mode', '--slug', 'synthetic', '--wallet', '--reason', 'approved migration']],
    ['price set', priceArgs],
    ['topup', ['topup', '--slug', 'synthetic', '--amount', '100', '--ref', 'bank-synthetic-1']],
    ['positive adjustment', ['adjust', '--slug', 'synthetic', '--amount', '10', '--ref', 'adjustment-synthetic-1', '--reason', 'wrong charge']],
    ['negative adjustment', ['adjust', '--slug', 'synthetic', '--amount', '-10', '--ref', 'adjustment-synthetic-2', '--reason', 'correction']],
    ['discount', ['discount', '--slug', 'synthetic', '--pct', '10', '--reason', 'approved setting']],
    ['floor', ['floor', '--slug', 'synthetic', '--sar', '200', '--reason', 'approved setting']],
    ['credit limit', ['credit-limit', '--slug', 'synthetic', '--sar', '300', '--reason', 'approved setting']],
    ['included storage', ['storage-gb', '--slug', 'synthetic', '--gb', '12', '--reason', 'approved setting']],
    ['subscriptions on', ['subscriptions', '--slug', 'synthetic', '--on', '--reason', 'owner switch-on step 3']],
  ])('%s dry run prints a plan and performs no SQL write', async (_label, args) => {
    const run = vi.fn();
    const logs = [];
    const exit = await runBillingCommand({ args, companies: [company], runSqlFor: run, now: NOW, log: (line) => logs.push(line) });
    expect(exit).toBe(0);
    expect(run).not.toHaveBeenCalled();
    expect(logs.join('\n')).toContain('dry run; no write');
  });

  it.each([[[], false], [['--force'], true]])('passes the mode force flag to the three-argument switch RPC', async (extra, force) => {
    const calls = [];
    const run = vi.fn(async (_company, sql) => {
      calls.push(sql);
      return [{ r: { ok: true, mode: 'wallet', carried_sar: 0 } }];
    });
    const logs = [];
    const args = ['mode', '--slug', 'synthetic', '--wallet', '--reason', 'approved migration', ...extra];
    const exit = await runBillingCommand({ args, companies: [company], apply: true, runSqlFor: run, log: (line) => logs.push(line) });
    expect(exit).toBe(0);
    expect(calls).toEqual([`SELECT public.app_wallet_switch_mode('wallet', 'approved migration', ${force}) AS r`]);
    expect(logs.join('\n')).toContain('reason: approved migration');
    expect(logs.join('\n').includes('force outside the Riyadh days 1–3 switch window')).toBe(force);
    const help = readFileSync(new URL('./billing.mjs', import.meta.url), 'utf8');
    expect(help).toContain('[--force]');
    expect(help).toContain('Riyadh days 1–3');
  });

  it('requires a reason with a forced mode switch before any SQL', async () => {
    const run = vi.fn();
    const args = ['mode', '--slug', 'synthetic', '--wallet', '--force'];
    await expect(runBillingCommand({ args, companies: [company], apply: true, runSqlFor: run, log: () => {} })).rejects.toThrow('Pass --reason.');
    expect(run).not.toHaveBeenCalled();
  });

  it('records a bank top-up only with apply, using the bank reference idempotently', async () => {
    const calls = [];
    const run = vi.fn(async (_company, sql) => {
      calls.push(sql);
      return [{ r: { ok: true, payment_id: 'payment-synthetic', credited_sar: 100, mode: 'wallet', already: false } }];
    });
    const args = ['topup', '--slug', 'synthetic', '--amount', '100', '--ref', "bank's synthetic", '--note', 'received'];
    const exit = await runBillingCommand({ args, companies: [company], apply: true, runSqlFor: run, log: () => {} });
    expect(exit).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("app_wallet_transfer_topup(100, 'bank''s synthetic', 'received')");
  });

  it.each([
    ['topup outside wallet mode', ['topup', '--slug', 'synthetic', '--amount', '100', '--ref', 'bank-synthetic-1'], 'wallet_not_active'],
    ['wallet mode with an open top-up', ['mode', '--slug', 'synthetic', '--wallet', '--reason', 'approved migration'], 'open_topup'],
    ['wallet mode outside the switch window', ['mode', '--slug', 'synthetic', '--wallet', '--reason', 'approved migration'], 'switch_window'],
  ])('prints the database refusal for %s and exits 1', async (_label, args, reason) => {
    const run = vi.fn(async () => [{ r: { ok: false, reason } }]);
    const logs = [];
    const exit = await runBillingCommand({ args, companies: [company], apply: true, runSqlFor: run, log: (line) => logs.push(line) });
    expect(exit).toBe(1);
    expect(run).toHaveBeenCalledOnce();
    expect(logs.join('\n')).toContain(`The database refused: ${reason}`);
  });

  it('requires an explicit adjustment idempotency ref before any SQL', async () => {
    const run = vi.fn();
    const args = ['adjust', '--slug', 'synthetic', '--amount', '-10', '--reason', 'correction'];
    await expect(runBillingCommand({ args, companies: [company], apply: true, runSqlFor: run, log: () => {} })).rejects.toThrow('Pass --ref.');
    expect(run).not.toHaveBeenCalled();
  });

  it('uses a positive debit for a negative adjustment, with a stable idempotency ref', async () => {
    const calls = [];
    const run = vi.fn(async (_company, sql) => {
      calls.push(sql);
      return [{ r: { ok: true, balance_sar: 490, mode: 'wallet' } }];
    });
    const args = ['adjust', '--slug', 'synthetic', '--amount', '-10', '--reason', 'correction', '--ref', 'correction-synthetic'];
    const exit = await runBillingCommand({ args, companies: [company], apply: true, runSqlFor: run, log: () => {} });
    expect(exit).toBe(0);
    expect(calls).toEqual([`SELECT public.app_wallet_debit('adjust', 10, 'correction-synthetic', 'correction', '{"source":"fleet:billing.mjs adjust"}'::jsonb) AS r`]);
  });

  it('retains the positive-only credit RPC for a positive adjustment', async () => {
    const calls = [];
    const run = vi.fn(async (_company, sql) => {
      calls.push(sql);
      return [{ r: { ok: true, credited_sar: 10, owed_paid_sar: 0, mode: 'wallet' } }];
    });
    const args = ['adjust', '--slug', 'synthetic', '--amount', '10', '--reason', 'goodwill', '--ref', 'goodwill-synthetic'];
    const exit = await runBillingCommand({ args, companies: [company], apply: true, runSqlFor: run, log: () => {} });
    expect(exit).toBe(0);
    expect(calls[0]).toContain("app_wallet_credit('adjust', 10, 'goodwill-synthetic', 'goodwill'");
  });

  const openRefund = { balance_sar: 500, closed_month: '2026-10-01', previous_month: '2026-10-01', month_frozen: true, generic_hold: false, ai_hold: false, activity_after_close: false };

  it('refuses a refund before the latest statement is closed and never writes', async () => {
    const run = vi.fn(async () => [{ ...openRefund, month_frozen: false }]);
    const logs = [];
    const args = ['refund', '--slug', 'synthetic', '--amount', '100', '--to', 'transfer', '--credit-note', 'CN-synthetic'];
    const exit = await runBillingCommand({ args, companies: [company], apply: true, runSqlFor: run, log: (line) => logs.push(line) });
    expect(exit).toBe(1);
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0][1]).toContain('FROM public.app_wallet w');
    expect(run.mock.calls[0][1]).toContain('ORDER BY month DESC LIMIT 1');
    expect(run.mock.calls[0][1]).toContain("l.kind <> 'refund' AND l.pocket = 'main' AND l.amount_sar <> 0");
    expect(run.mock.calls[0][1]).toContain('l.at >= app_private.ai_month_end(latest.month)');
    expect(logs.join('\n')).toContain('latest wallet month 2026-10 is not closed');
  });

  it('refuses a refund when the latest closed statement is not the previous calendar month', async () => {
    const run = vi.fn(async () => [{ ...openRefund, closed_month: '2026-09-01' }]);
    const logs = [];
    const args = ['refund', '--slug', 'synthetic', '--amount', '100', '--to', 'transfer', '--credit-note', 'CN-synthetic'];
    const exit = await runBillingCommand({ args, companies: [company], apply: true, runSqlFor: run, log: (line) => logs.push(line) });
    expect(exit).toBe(1);
    expect(run).toHaveBeenCalledOnce();
    expect(logs.join('\n')).toContain('previous calendar month 2026-10 must be the latest closed month, not 2026-09');
  });

  it('refuses a refund after later non-refund wallet activity', async () => {
    const run = vi.fn(async () => [{ ...openRefund, activity_after_close: true }]);
    const logs = [];
    const args = ['refund', '--slug', 'synthetic', '--amount', '100', '--to', 'transfer', '--credit-note', 'CN-synthetic'];
    const exit = await runBillingCommand({ args, companies: [company], apply: true, runSqlFor: run, log: (line) => logs.push(line) });
    expect(exit).toBe(1);
    expect(run).toHaveBeenCalledOnce();
    expect(logs.join('\n')).toContain('non-refund wallet activity exists after the previous month was closed');
  });

  it('allows the October top-up, November included grant, October close, then refund sequence', async () => {
    const ledger = [
      { kind: 'topup', pocket: 'main', amount_sar: 500, at: '2026-10-20T12:00:00+03:00' },
      { kind: 'included_grant', pocket: 'included', amount_sar: 50, at: '2026-11-01T00:00:00+03:00' },
      { kind: 'included_expire', pocket: 'included', amount_sar: -10, at: '2026-11-01T00:00:01+03:00' },
      { kind: 'hold', pocket: 'main', amount_sar: 0, at: '2026-11-02T12:00:00+03:00' },
      { kind: 'hold_release', pocket: 'main', amount_sar: 0, at: '2026-11-02T13:00:00+03:00' },
      { kind: 'owed', pocket: 'main', amount_sar: 0, at: '2026-11-02T14:00:00+03:00' },
      { kind: 'charge', pocket: 'main', amount_sar: 0, at: '2026-11-02T15:00:00+03:00' },
    ];
    const activityAfterClose = ledger.some((row) => row.kind !== 'refund' && row.pocket === 'main'
      && row.amount_sar !== 0 && row.at >= '2026-11-01T00:00:00+03:00');
    expect(activityAfterClose).toBe(false);
    const calls = [];
    const run = vi.fn(async (_company, sql) => {
      calls.push(sql);
      if (sql.includes('app_wallet_debit')) return [{ r: { ok: true, balance_sar: 400, mode: 'wallet' } }];
      expect(sql).toContain("l.pocket = 'main' AND l.amount_sar <> 0");
      return [{ ...openRefund, activity_after_close: activityAfterClose }];
    });
    const args = ['refund', '--slug', 'synthetic', '--amount', '100', '--to', 'transfer', '--credit-note', 'CN-synthetic'];
    const exit = await runBillingCommand({ args, companies: [company], apply: true, runSqlFor: run, log: () => {} });
    expect(exit).toBe(0);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain("app_wallet_debit('refund', 100, 'CN-synthetic'");
  });

  it.each(['generic_hold', 'ai_hold'])('refuses a refund while an open %s exists', async (hold) => {
    const run = vi.fn(async () => [{ ...openRefund, [hold]: true }]);
    const logs = [];
    const args = ['refund', '--slug', 'synthetic', '--amount', '100', '--to', 'transfer', '--credit-note', 'CN-synthetic'];
    const exit = await runBillingCommand({ args, companies: [company], apply: true, runSqlFor: run, log: (line) => logs.push(line) });
    expect(exit).toBe(1);
    expect(run).toHaveBeenCalledOnce();
    expect(logs.join('\n')).toContain('open wallet or AI holds');
  });

  it('runs only the refund preflight on a dry run', async () => {
    const run = vi.fn(async () => [openRefund]);
    const logs = [];
    const args = ['refund', '--slug', 'synthetic', '--amount', '100', '--to', 'transfer', '--credit-note', 'CN-synthetic'];
    const exit = await runBillingCommand({ args, companies: [company], runSqlFor: run, log: (line) => logs.push(line) });
    expect(exit).toBe(0);
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0][1]).not.toContain('app_wallet_debit');
    expect(logs.join('\n')).toContain('dry run; no write');
  });

  it('records a transfer refund with the credit note as its idempotency ref and metadata', async () => {
    const calls = [];
    const run = vi.fn(async (_company, sql) => {
      calls.push(sql);
      if (sql.includes('app_wallet_debit')) return [{ r: { ok: true, balance_sar: 400, mode: 'wallet' } }];
      return [openRefund];
    });
    const logs = [];
    const args = ['refund', '--slug', 'synthetic', '--amount', '100', '--to', 'transfer', '--credit-note', 'CN-synthetic'];
    const exit = await runBillingCommand({ args, companies: [company], apply: true, runSqlFor: run, log: (line) => logs.push(line) });
    expect(exit).toBe(0);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toBe(`SELECT public.app_wallet_debit('refund', 100, 'CN-synthetic', 'Contract-end wallet refund', '{"credit_note":"CN-synthetic","to":"transfer","source":"fleet:billing.mjs refund"}'::jsonb) AS r`);
    expect(logs.join('\n')).toContain('balance SAR 400.00');
  });

  it('prints card payment ids for manual refund without making a provider request', async () => {
    const provider = vi.fn();
    vi.stubGlobal('fetch', provider);
    try {
      const calls = [];
      const run = vi.fn(async (_company, sql) => {
        calls.push(sql);
        if (sql.includes('app_wallet_debit')) return [{ r: { ok: true, balance_sar: 400, mode: 'wallet' } }];
        if (sql.includes('FROM public.app_wallet_payments')) return [
          { payment_id: 'wallet-payment-1', provider_ref: 'synthetic-paid-payment', gross_sar: '115.00' },
          { payment_id: 'wallet-payment-2', provider_ref: 'synthetic-paid-payment-2', gross_sar: '57.50' },
        ];
        return [openRefund];
      });
      const logs = [];
      const args = ['refund', '--slug', 'synthetic', '--amount', '100', '--to', 'card', '--credit-note', 'CN-synthetic', '--reason', 'contract ended'];
      const exit = await runBillingCommand({ args, companies: [company], apply: true, runSqlFor: run, log: (line) => logs.push(line) });
      expect(exit).toBe(0);
      expect(calls).toHaveLength(3);
      expect(calls[1]).toContain("'CN-synthetic', 'contract ended'");
      expect(calls[1]).toContain('"to":"card"');
      expect(logs.join('\n')).toContain('Moyasar: payment id synthetic-paid-payment ');
      expect(logs.join('\n')).toContain('Moyasar: payment id synthetic-paid-payment-2 ');
      expect(provider).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ['discount', ['discount', '--slug', 'synthetic', '--pct', '10'], '10, NULL, NULL, NULL'],
    ['floor', ['floor', '--slug', 'synthetic', '--sar', '200'], 'NULL, 200, NULL, NULL'],
    ['credit limit', ['credit-limit', '--slug', 'synthetic', '--sar', '300'], 'NULL, NULL, 300, NULL'],
    ['included storage', ['storage-gb', '--slug', 'synthetic', '--gb', '12'], 'NULL, NULL, NULL, 12'],
  ])('%s uses the settings RPC position and records its reason', async (_label, args, values) => {
    const calls = [];
    const run = vi.fn(async (_company, sql) => {
      calls.push(sql);
      return [{ r: { ok: true, discount_pct: 10, floor_sar: 200, credit_limit_sar: 300, included_storage_gb: 12 } }];
    });
    const exit = await runBillingCommand({ args: [...args, '--reason', 'approved setting'], companies: [company], apply: true, runSqlFor: run, log: () => {} });
    expect(exit).toBe(0);
    expect(calls).toEqual([`SELECT public.app_wallet_settings_set(${values}, 'approved setting') AS r`]);
  });

  it.each([
    ['discount', '--pct', '10'],
    ['floor', '--sar', '200'],
    ['credit-limit', '--sar', '300'],
    ['storage-gb', '--gb', '12'],
  ])('%s requires an operator reason', async (command, option, value) => {
    const run = vi.fn();
    const args = [command, '--slug', 'synthetic', option, value];
    await expect(runBillingCommand({ args, companies: [company], apply: true, runSqlFor: run, log: () => {} })).rejects.toThrow('Pass --reason.');
    expect(run).not.toHaveBeenCalled();
  });
});

describe('wallet month close', () => {
  it('does not close without apply', async () => {
    const run = vi.fn(async (_company, sql) => sql.includes('to_regprocedure') ? [{ ok: true }] : []);
    const logs = [];
    const exit = await runBillingClose({ companies: [company], month: '2026-10', runSqlFor: run, log: (line) => logs.push(line) });
    expect(exit).toBe(0);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls.every((call) => call[1].startsWith('SELECT'))).toBe(true);
    expect(logs.join('\n')).toContain('would close');
  });

  it('prints opening, in, out and closing after the database closes the month', async () => {
    const closed = { opening_sar: 100, money_in_sar: 50, money_out_sar: 30, closing_sar: 120 };
    const run = vi.fn(async (_company, sql) => sql.includes('to_regprocedure') ? [{ ok: true }] : [{ r: closed }]);
    const logs = [];
    const exit = await runBillingClose({ companies: [company], month: '2026-10', apply: true, runSqlFor: run, log: (line) => logs.push(line) });
    expect(exit).toBe(0);
    expect(run.mock.calls[1][1]).toContain("app_wallet_month_close('2026-10-01'::date)");
    expect(logs.join('\n')).toContain('opening SAR 100.00, in SAR 50.00, out SAR 30.00, closing SAR 120.00');
    expect(walletMonthIdentity(closed)).toBe(true);
  });

  it('exits 1 when opening plus in minus out is not closing', async () => {
    const run = vi.fn(async (_company, sql) => sql.includes('to_regprocedure') ? [{ ok: true }] : [{ r: { opening_sar: 100, money_in_sar: 50, money_out_sar: 30, closing_sar: 121 } }]);
    const exit = await runBillingClose({ companies: [company], month: '2026-10', apply: true, runSqlFor: run, log: () => {} });
    expect(exit).toBe(1);
  });
});
