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
  const project = (ref) => ({
    ref,
    id: 'deprecated-id',
    organization_slug: 'fake-organisation',
    organization_id: 'deprecated-organisation-id',
    name: 'Fake project',
    region: 'ap-south-1',
    created_at: '2026-11-01T00:00:00Z',
    status: 'ACTIVE_HEALTHY',
    database: { host: 'fake-host', version: '17', postgres_engine: '17', release_channel: 'stable' },
  });
  // Quoted from supabase-management.md's billing add-ons JSONC example.
  const addonsExample = {
    selected_addons: [
      {
        type: 'pitr',
        variant: {
          id: 'pitr_7', name: 'string',
          price: { description: 'string', type: 'fixed', interval: 'monthly', amount: 0 },
          meta: {},
        },
      },
    ],
    available_addons: [
      {
        type: 'pitr', name: 'string',
        variants: [{ id: 'pitr_7', name: 'string', price: { description: 'string', type: 'fixed', interval: 'monthly', amount: 0 }, meta: {} }],
      },
    ],
  };

  it('parses the documented Supabase project and add-on shapes without an organisation API call', async () => {
    const paths = [];
    const rows = await supabaseCosts({
      month: '2026-11',
      companies: [companies[0]],
      organizationSlug: 'fake-organisation',
      organizationFeeUsd: 25,
      api: async (path) => {
        paths.push(path);
        if (path === '/projects') return [project('fakeabcdefghijklmnop1')];
        if (path === '/projects/fakeabcdefghijklmnop1/billing/addons') return addonsExample;
        throw new Error(`undocumented call: ${path}`);
      },
    });
    expect(paths).toEqual(['/projects', '/projects/fakeabcdefghijklmnop1/billing/addons']);
    expect(rows).toEqual([
      expect.objectContaining({ slug: 'fake-one', provider: 'supabase', item: 'add-on pitr: string', amountUsd: 0 }),
      expect.objectContaining({ slug: null, provider: 'supabase', item: 'organisation fee', amountUsd: 25 }),
    ]);
  });

  it('converts a documented hourly compute price using the requested month', async () => {
    const addons = structuredClone(addonsExample);
    addons.selected_addons[0] = {
      type: 'compute_instance',
      variant: {
        id: 'ci_micro', name: 'Micro',
        price: { description: 'string', type: 'usage', interval: 'hourly', amount: 0.01 },
        meta: {},
      },
    };
    const rows = await supabaseCosts({
      month: '2026-11',
      companies: [companies[0]],
      api: async (path) => path === '/projects' ? [project('fakeabcdefghijklmnop1')] : addons,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ slug: 'fake-one', item: 'compute: Micro' });
    expect(rows[0].amountUsd).toBeCloseTo(7.2, 8);
  });

  it('requests Vercel FOCUS JSONL and parses the documented charge example', async () => {
    // Quoted verbatim from vercel.md's trimmed GET /v1/billing/charges row.
    const documented = '{"BilledCost":"123","BillingCurrency":"USD","ChargeCategory":"Adjustment","ChargePeriodStart":"string","ChargePeriodEnd":"string","ConsumedQuantity":"1","ConsumedUnit":"units","EffectiveCost":"123","ServiceName":"Example Name","ServiceCategory":"AI and Machine Learning","SkuId":"example_id","SubAccountId":"example_id","SubAccountName":"Example Name","Tags":"value","x_CostAttribution":"calibrated_estimate"}';
    const projectCharge = {
      ...JSON.parse(documented),
      BilledCost: '3.25',
      Tags: { ProjectId: 'fake-project-id', ProjectName: 'wd-fake-one' },
    };
    let requestedPath;
    const rows = await vercelCosts({
      month: '2026-11',
      companies,
      teamSlug: 'fake-team',
      api: async (path) => {
        requestedPath = path;
        return `${documented}\n${JSON.stringify(projectCharge)}\n`;
      },
    });
    const [endpoint, query] = requestedPath.split('?');
    const params = new URLSearchParams(query);
    expect(endpoint).toBe('/v1/billing/charges');
    expect(params.get('from')).toBe('2026-11-01T00:00:00.000Z');
    expect(params.get('to')).toBe('2026-12-01T00:00:00.000Z');
    expect(params.get('slug')).toBe('fake-team');
    expect(rows).toEqual([
      expect.objectContaining({ slug: null, provider: 'vercel', item: 'Example Name (example_id)', amountUsd: 123 }),
      expect.objectContaining({ slug: 'fake-one', provider: 'vercel', amountUsd: 3.25 }),
    ]);
  });

  it('does not invent costs from the documented Fly Machines API example', async () => {
    // Quoted from fly.md's trimmed GET /v1/apps/{app_name}/machines example.
    const machines = [{
      id: 'a5c5de9ce64ca12',
      name: 'aged-wind-2649',
      state: 'started',
      region: 'ord',
      image_ref: {
        registry: 'registry-1.docker.io',
        repository: 'rebelthor/sleep',
        tag: 'latest',
        digest: 'sha256:597c3e12f830132be2aa69b4c0deccb0657ea4253e6d59c6f38e41e9f69a0add',
      },
      instance_id: '1RREBN3T5K95DK9IVP4XHTTPEY2',
      created_at: '2023-10-31T02:30:10Z',
      updated_at: '2023-10-31T02:35:26Z',
      config: {},
    }];
    await expect(flyCosts({ companies, machines })).resolves.toEqual([]);
    await expect(flyCosts({ companies, rows: [{ app: 'wd-fake-one-ai', amountUsd: 4 }] })).rejects.toThrow(/not documented/);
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

  it('prints 10 USD for sample-b from 20 shared over two companies even with --slug sample-b', async () => {
    const file = temporaryManual([{ slug: null, provider: 'duoplus', item: 'subscription', amountUsd: 20, source: 'manual-test' }]);
    const output = [];
    const result = await runCosts({
      args: ['--month', '2026-11', '--manual', file, '--slug', 'sample-b'],
      companies: [
        { slug: 'sample-b', ref: 'fakeabcdefghijklmnop1', status: 'active' },
        { slug: 'suspended', ref: 'fakebcdefghijklmnop2', status: 'suspended' },
        { slug: 'leaving', ref: 'fakecdefghijklmnop3', status: 'offboarding' },
        { slug: 'removed', ref: 'fakeddefghijklmnop4', status: 'removed' },
      ],
      env: {}, log: (line) => output.push(line),
    });
    const printed = output.join('\n');
    expect(printed).toContain('sample-b | duoplus | 10.0000');
    expect(printed).not.toContain('suspended | duoplus');
    expect(result.rows.filter((row) => row.allocated)).toEqual([
      expect.objectContaining({ slug: 'sample-b', amountUsd: 10 }),
      expect.objectContaining({ slug: 'suspended', amountUsd: 10 }),
    ]);
    expect(result.controlRows).toHaveLength(3);
  });

  it('apply records the full set and raises margin_negative only when collected is known', async () => {
    const file = temporaryManual([{ slug: null, provider: 'duoplus', item: 'subscription', amountUsd: 20, source: 'manual-test' }]);
    const write = vi.fn();
    const raiseAlert = vi.fn();
    const result = await runCosts({
      args: ['--month', '2026-11', '--manual', file, '--apply'],
      companies: companies.map((company) => ({ ...company, status: 'active' })),
      env: { FLEET_CONTROL_REF: 'fakecontrolabcdefgh1' },
      collectedBySlug: { 'fake-one': 5, 'fake-two': null },
      write, raiseAlert, log: () => {},
    });
    expect(write).toHaveBeenCalledOnce();
    expect(write.mock.calls[0][0].rows).toHaveLength(3);
    expect(result.margins.bySlug['fake-one']).toEqual({ paid: 10, collected: 5, margin: -5 });
    expect(result.margins.bySlug['fake-two']).toEqual({ paid: 10, collected: null, margin: null });
    expect(raiseAlert).toHaveBeenCalledWith({
      ref: 'fakecontrolabcdefgh1',
      alert: { rule: 'margin_negative', level: 'today', slug: 'fake-one', paid: 10, collected: 5, margin: -5 },
    });
  });
});
