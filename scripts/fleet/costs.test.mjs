/**
 * Offline checks for provider-name mapping, exact shared-cost splits, margin alerts and the CLI's
 * manual-only dry run. All companies, project references, provider responses and writes are fakes.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  aiCosts,
  flyCosts,
  gcpCosts,
  margin,
  splitShared,
  supabaseCosts,
  toControlRows,
  vercelCosts,
} from './lib/costs.mjs';
import { runCosts } from './costs.mjs';

const companies = [
  { slug: 'fake-one', ref: 'fakeabcdefghijklmnop1', hosting: 'wd-fake-one' },
  { slug: 'fake-two', ref: 'fakebcdefghijklmnop2', hosting: 'wd-fake-two' },
];
const dirs = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true }); });

function temporaryManual(rows) {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-costs-'));
  dirs.push(dir);
  const file = join(dir, 'manual.json');
  writeFileSync(file, `${JSON.stringify({ rows })}\n`);
  return file;
}

describe('provider cost readers', () => {
  it('maps project refs to registry slugs and keeps the organisation fee shared', async () => {
    const paths = [];
    const rows = await supabaseCosts({
      month: '2026-11',
      companies: [companies[0]],
      organizationSlug: 'fake-organisation',
      api: async (path) => {
        paths.push(path);
        if (path === '/organizations/fake-organisation') return { plan: { name: 'Pro' }, feeUsd: 25 };
        expect(path).toBe('/projects/fakeabcdefghijklmnop1/billing/addons');
        return {
          selected_addons: [
            { type: 'compute_instance', variant: { id: 'ci_micro', name: 'Micro', price: { amount: 0.01, interval: 'hourly' } } },
            { type: 'ipv4', variant: { name: 'Dedicated IPv4', price: { amount: 2, interval: 'monthly' } } },
          ],
        };
      },
    });
    expect(paths).toHaveLength(2);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ slug: 'fake-one', provider: 'supabase', item: 'compute: Micro' });
    expect(rows[0].amountUsd).toBeCloseTo(7.2, 8);
    expect(rows[1]).toMatchObject({ slug: 'fake-one', amountUsd: 2 });
    expect(rows[2]).toMatchObject({ slug: null, item: 'organisation Pro', amountUsd: 25 });
  });

  it('maps registered Vercel projects and leaves fixed team charges shared', async () => {
    const rows = await vercelCosts({
      companies,
      rows: [
        { project: 'wd-fake-one', item: 'bandwidth', amountUsd: '3.25' },
        { item: 'team seats', amountUsd: 40 },
      ],
    });
    expect(rows).toMatchObject([
      { slug: 'fake-one', amountUsd: 3.25 },
      { slug: null, amountUsd: 40 },
    ]);
  });

  it('maps wd-<slug>-ai apps and leaves unknown apps unassigned with the app named', async () => {
    const rows = await flyCosts({
      companies,
      rows: [
        { app: 'wd-fake-one-ai', item: 'compute', amountUsd: 1.25 },
        { app: 'unregistered-worker', item: 'compute', amountUsd: 4 },
      ],
    });
    expect(rows[0]).toMatchObject({ slug: 'fake-one', item: 'compute' });
    expect(rows[1]).toMatchObject({ slug: null, item: 'unregistered-worker: compute', amountUsd: 4 });
  });

  it('maps GCP gateway labels and otherwise leaves rows shared', async () => {
    const rows = await gcpCosts({
      companies,
      rows: [
        { project: 'unrelated-project', labels: { workload: 'wd-fake-two-gw' }, item: 'egress', amountUsd: 2 },
        { project: 'unrelated-project', item: 'logging', amountUsd: 1 },
      ],
    });
    expect(rows[0]).toMatchObject({ slug: 'fake-two', amountUsd: 2 });
    expect(rows[1]).toMatchObject({ slug: null, amountUsd: 1 });
  });

  it('uses each company ledger cost, never its customer price', async () => {
    const rows = await aiCosts({
      companies: [companies[0]],
      readCompanyCosts: async (company) => {
        expect(company.slug).toBe('fake-one');
        return [{ supplier: 'anthropic', feature: 'summary', cost_usd: '2.50', price_usd: 99 }];
      },
    });
    expect(rows).toEqual([expect.objectContaining({ slug: 'fake-one', provider: 'anthropic', amountUsd: 2.5, source: 'ai:ledger' })]);
    await expect(aiCosts({
      companies: [companies[0]],
      readCompanyCosts: async () => [{ supplier: 'anthropic', price_usd: 99 }],
    })).rejects.toThrow(/price is not a cost/);
  });
});

describe('shared cost allocation and margins', () => {
  it('keeps originals and splits to four decimals with the remainder on the first company', () => {
    const original = { slug: null, provider: 'duoplus', item: 'subscription', amountUsd: 10, source: 'manual' };
    const direct = { slug: 'fake-one', provider: 'fly', item: 'compute', amountUsd: 1, source: 'fake' };
    const result = splitShared([original, direct], ['fake-one', 'fake-two', 'fake-three']);
    const allocated = result.filter((row) => row.allocated);
    expect(result[0]).toBe(original);
    expect(result[1]).toBe(direct);
    expect(allocated.map((row) => row.amountUsd)).toEqual([3.3334, 3.3333, 3.3333]);
    expect(allocated.map((row) => row.source)).toEqual(['split:manual', 'split:manual', 'split:manual']);
    expect(allocated.reduce((sum, row) => sum + Math.round(row.amountUsd * 10000), 0)).toBe(100000);
  });

  it('returns a negative-margin candidate and treats null collected as unknown', () => {
    const result = margin({
      costsBySlug: { 'fake-one': 12, 'fake-two': 4 },
      collectedBySlug: { 'fake-one': 10, 'fake-two': null },
    });
    expect(result.bySlug['fake-one']).toEqual({ paid: 12, collected: 10, margin: -2 });
    expect(result.bySlug['fake-two']).toEqual({ paid: 4, collected: null, margin: null });
    expect(result.alerts).toEqual([{ rule: 'margin_negative', level: 'today', slug: 'fake-one' }]);
    expect(margin({ costsBySlug: { 'fake-two': 4 }, collectedBySlug: null }).alerts).toEqual([]);
  });

  it('normalises control rows to the first of the month and the table columns', () => {
    expect(toControlRows('2026-11', [{ slug: null, provider: 'vercel', item: 'Pro', amountUsd: 20, source: 'fake' }])).toEqual([
      { month: '2026-11-01', slug: null, provider: 'vercel', item: 'Pro', amount_usd: 20, source: 'fake' },
    ]);
  });
});

describe('costs CLI', () => {
  it('prints a manual-only dry run without reading providers or writing control rows', async () => {
    const file = temporaryManual([
      { slug: null, provider: 'duoplus', item: 'subscription', amountUsd: 5, source: 'manual-test' },
      { slug: 'fake-two', provider: 'dataimpulse', item: 'bandwidth', amountUsd: 1, source: 'manual-test' },
    ]);
    const provider = vi.fn(async () => { throw new Error('provider must not be read'); });
    const write = vi.fn();
    const output = [];
    const result = await runCosts({
      args: ['--month', '2026-11', '--manual', file],
      companies,
      env: {},
      providers: { supabase: provider },
      write,
      log: (line) => output.push(line),
    });
    const printed = output.join('\n');
    expect(provider).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(printed).toContain('Provider reads skipped');
    expect(printed).toContain('Shared split');
    expect(printed).toContain('Per company and provider');
    expect(printed).toContain('fake-one | duoplus | 2.5000');
    expect(printed).toContain('fake-two | duoplus | 2.5000');
    expect(printed).toContain('DRY RUN: nothing written');
    expect(result.controlRows).toHaveLength(4);
  });

  it('passes YYYY-MM to enabled provider readers', async () => {
    let providerMonth;
    await runCosts({
      args: ['--month', '2026-11'],
      companies,
      env: { FLEET_ALLOW_PROVIDER_READS: '1' },
      providers: { supabase: async ({ month }) => { providerMonth = month; return []; } },
      log: () => {},
    });
    expect(providerMonth).toBe('2026-11');
  });

  it('refuses --apply before any work when the control project is not configured', async () => {
    const provider = vi.fn();
    const write = vi.fn();
    await expect(runCosts({
      args: ['--month', '2026-11', '--apply'],
      companies,
      env: { FLEET_ALLOW_PROVIDER_READS: '1' },
      providers: { supabase: provider },
      write,
      log: () => {},
    })).rejects.toThrow('control project not configured');
    expect(provider).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });
});
