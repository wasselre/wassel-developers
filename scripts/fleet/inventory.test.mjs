/**
 * Synthetic account inventory and region-probe checks: matching, budget alerts, unavailable CLIs,
 * read-only wording and exports, dry-run defaults, timing statistics and credential-free requests.
 */
import { describe, expect, it } from 'vitest';
import * as inventory from './lib/inventory.mjs';
import {
  collectInventory,
  flyApps,
  gcpBudgets,
  gcpInventory,
  gcpProjects,
  inventoryMarkdown,
  matchRegistry,
  resolveVercelScope,
  suggest,
  supabaseProjects,
  vercelProjects,
} from './lib/inventory.mjs';
import { parseInventoryArguments } from './inventory.mjs';
import { probeMarkdown, probeRegions } from './region-probe.mjs';

const FAKE_REF = 'fakeabcdefghijklmnop1';
const registry = {
  companies: {
    synthetic: { slug: 'synthetic', ref: FAKE_REF, hosting: 'wd-synthetic' },
  },
};

describe('read-only account inventory', () => {
  it('matches Supabase refs and canonical Vercel and Fly hosting names', async () => {
    const supabase = await supabaseProjects(async (path) => {
      expect(path).toBe('/projects');
      return [{ id: FAKE_REF, name: 'Synthetic database', region: 'ap-south-1', status: 'ACTIVE_HEALTHY', created_at: '2026-01-01T00:00:00Z' }];
    });
    const vercel = await vercelProjects(async () => ({ projects: [
      { name: 'wd-synthetic', state: 'active', updatedAt: 1_700_000_000_000 },
      { name: 'unregistered-project', state: 'active' },
    ] }));
    const fly = await flyApps(async () => [
      { Name: 'wd-synthetic-ai', Status: 'running', Organization: 'synthetic-org', LatestDeploy: '2026-01-02T00:00:00Z' },
    ]);
    const rows = [...supabase, ...vercel, ...fly];
    for (const row of rows) {
      expect(Object.keys(row)).toEqual(expect.arrayContaining([
        'provider', 'kind', 'name', 'state', 'lastActivity', 'monthlyUsd', 'registrySlug', 'note',
      ]));
    }
    matchRegistry(rows, registry);
    expect(rows.map((row) => row.registrySlug)).toEqual(['synthetic', 'synthetic', null, 'synthetic']);
    expect(supabase[0]).toMatchObject({ ref: FAKE_REF, lastActivity: '2026-01-01T00:00:00Z', monthlyUsd: null, note: 'region: ap-south-1' });
    expect(fly[0]).toMatchObject({ lastActivity: '2026-01-02T00:00:00Z', note: 'organization: synthetic-org' });
  });

  it('selects a Vercel scope from an option, the environment, or exactly one team', async () => {
    let teamReads = 0;
    const listTeams = async () => {
      teamReads += 1;
      return { teams: [{ slug: 'synthetic-team' }], pagination: { next: null } };
    };
    expect(await resolveVercelScope({ environmentScope: 'environment-team', listTeams })).toBe('environment-team');
    expect(teamReads).toBe(0);
    expect(await resolveVercelScope({ scope: 'option-team', environmentScope: 'environment-team', listTeams })).toBe('option-team');
    expect(await resolveVercelScope({ listTeams })).toBe('synthetic-team');
    expect(teamReads).toBe(1);
    await expect(resolveVercelScope({
      listTeams: async () => ({ teams: [{ slug: 'team-one' }, { slug: 'team-two' }], pagination: { next: null } }),
    })).rejects.toMatchObject({ code: 'VERCEL_SCOPE_REQUIRED' });
    await expect(resolveVercelScope({
      listTeams: async () => ({ teams: [{ slug: 'team-one' }], pagination: { next: 123 } }),
    })).rejects.toMatchObject({ code: 'VERCEL_SCOPE_REQUIRED' });

    const result = await collectInventory({
      providers: ['vercel'],
      dryRun: false,
      readers: {
        vercel: () => resolveVercelScope({ listTeams: async () => ({ teams: [{ slug: 'one' }, { slug: 'two' }] }) }),
      },
    });
    expect(result.unread).toEqual([{ provider: 'vercel', reason: 'choose --vercel-scope' }]);
    expect(inventoryMarkdown(result)).toContain('- vercel: not read: choose --vercel-scope');
  });

  it('follows Vercel pagination and recognizes the missing-scope JSON response', async () => {
    const cursors = [];
    const rows = await vercelProjects(async (cursor) => {
      cursors.push(cursor);
      if (cursors.length === 1) return { projects: [{ name: 'first-project', state: 'active' }], pagination: { next: 'next-page' } };
      return { projects: [{ name: 'second-project', state: 'active' }], pagination: { next: null } };
    });
    expect(cursors).toEqual([undefined, 'next-page']);
    expect(rows.map((row) => row.name)).toEqual(['first-project', 'second-project']);
    await expect(vercelProjects(async () => ({ status: 'action_required', reason: 'missing_scope' })))
      .rejects.toMatchObject({ code: 'VERCEL_SCOPE_REQUIRED' });
  });

  it('accepts repeated and comma-separated billing accounts', () => {
    const options = parseInventoryArguments([
      '--vercel-scope', 'synthetic-team',
      '--billing-account', 'billingAccounts/one,billingAccounts/two',
      '--billing-account', 'billingAccounts/three',
      '--billing-account', 'billingAccounts/one',
    ]);
    expect(options.vercelScope).toBe('synthetic-team');
    expect(options.billingAccounts).toEqual(['billingAccounts/one', 'billingAccounts/two', 'billingAccounts/three']);
  });

  it('keeps Google Cloud projects and other budgets when one account cannot be read', async () => {
    const accounts = [];
    const result = await collectInventory({
      providers: ['gcp'],
      dryRun: false,
      readers: {
        gcp: () => gcpInventory({
          projects: async () => [{ projectId: 'synthetic-project', lifecycleState: 'ACTIVE' }],
          budgets: async (billingAccount) => {
            accounts.push(billingAccount);
            if (billingAccount === 'billingAccounts/one') throw Object.assign(new Error('denied'), { status: 403 });
            return [{ displayName: 'Working budget', notificationsRule: { monitoringNotificationChannels: ['channels/synthetic'] } }];
          },
          billingAccounts: ['billingAccounts/one', 'billingAccounts/two'],
        }),
      },
    });
    expect(accounts).toEqual(['billingAccounts/one', 'billingAccounts/two']);
    expect(result.rows.map((row) => row.name)).toEqual(['synthetic-project', 'Working budget']);
    expect(result.unread).toEqual([{ provider: 'gcp budgets', reason: 'billing account 1: gcp access was denied' }]);
    const output = inventoryMarkdown(result);
    expect(output).toContain('| gcp | project | synthetic-project |');
    expect(output).toContain('- gcp budgets: not read: billing account 1: gcp access was denied');
  });

  it('normalizes Google Cloud projects and flags budgets with no recipients', async () => {
    const projects = await gcpProjects(async () => [
      { projectId: 'synthetic-project', name: 'Synthetic project', lifecycleState: 'ACTIVE', createTime: '2026-01-01T00:00:00Z' },
    ]);
    expect(projects[0]).toMatchObject({ provider: 'gcp', kind: 'project', name: 'synthetic-project', state: 'ACTIVE', monthlyUsd: null });

    const budgets = await gcpBudgets(async (billingAccount) => {
      expect(billingAccount).toBe('billingAccounts/synthetic');
      return [
        {
          displayName: 'No alerts',
          amount: { specifiedAmount: { currencyCode: 'USD', units: '50', nanos: 0 } },
          notificationsRule: { disableDefaultIamRecipients: true, monitoringNotificationChannels: [] },
        },
        {
          displayName: 'Alerts',
          amount: { specifiedAmount: { currencyCode: 'USD', units: '75', nanos: 500000000 } },
          notificationsRule: { monitoringNotificationChannels: ['channels/synthetic'] },
        },
      ];
    }, 'billingAccounts/synthetic');
    expect(budgets[0].note).toBe('Budget USD 50; no recipients');
    expect(budgets[1].note).toBe('Budget USD 75.5; notification recipients configured');
    expect(budgets.map((budget) => budget.monthlyUsd)).toEqual([null, null]);
    expect(suggest(budgets[0])).toBe('owner decides whether alerts are needed');
  });

  it('reports a missing CLI as not read and still runs the other providers', async () => {
    const result = await collectInventory({
      providers: ['vercel', 'fly'],
      dryRun: false,
      readers: {
        vercel: () => vercelProjects(async () => { throw Object.assign(new Error('missing executable'), { code: 'ENOENT' }); }),
        fly: () => flyApps(async () => [{ Name: 'wd-synthetic-ai', Status: 'running' }]),
      },
    });
    expect(result.unread).toEqual([{ provider: 'vercel', reason: 'vercel CLI is missing' }]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ provider: 'fly', name: 'wd-synthetic-ai' });
    const output = inventoryMarkdown(result);
    expect(output).toContain('- vercel: not read: vercel CLI is missing');
    expect(output).toContain('| fly | app | wd-synthetic-ai |');
  });

  it('does not invoke any reader by default', async () => {
    let called = false;
    const result = await collectInventory({
      providers: ['supabase'],
      readers: { supabase: async () => { called = true; return []; } },
    });
    expect(called).toBe(false);
    expect(result.rows).toEqual([]);
    expect(result.unread).toEqual([{ provider: 'supabase', reason: 'dry run; pass --live to read' }]);
  });

  it('uses foreign prefixes and keeps action wording only in the suggestion column', () => {
    const rows = [
      { provider: 'supabase', kind: 'project', name: 'paused-database', state: 'PAUSED', lastActivity: null, monthlyUsd: null, registrySlug: null, note: '' },
      { provider: 'vercel', kind: 'project', name: 'scratch-throwaway', state: 'active', lastActivity: null, monthlyUsd: null, registrySlug: null, note: '' },
      { provider: 'fly', kind: 'app', name: 'other-alpha-ai', state: 'running', lastActivity: null, monthlyUsd: null, registrySlug: null, note: '' },
    ];
    const output = inventoryMarkdown({ rows, foreignPrefixes: ['other-'] });
    expect(output).toContain('owner decides; paused projects cost nothing');
    expect(output).toContain("delete after the owner's yes");
    expect(output).toContain('belongs to another project; leave');
    expect(output).toContain('| Provider | Kind | Name | State | Last activity | Monthly USD | Registry | Suggestion | Keep or delete |');

    const table = output.split('\n').filter((line) => line.startsWith('|'));
    for (const line of table.slice(2)) {
      const cells = line.split('|').slice(1, -1).map((value) => value.trim());
      expect(cells).toHaveLength(9);
      expect(cells.filter((_, index) => index !== 7).join(' ')).not.toMatch(/delete/i);
      expect(cells[8]).toBe('');
    }
    expect(table[0]).toContain('Keep or delete');
    expect(output.split('\n').filter((line) => !line.startsWith('|')).join('\n')).not.toMatch(/delete/i);
    expect(output).toContain('- vercel project: scratch-throwaway');
  });

  it('exports no function that could delete, remove, pause or destroy a resource', () => {
    const functions = Object.entries(inventory).filter(([, value]) => typeof value === 'function');
    expect(functions.length).toBeGreaterThan(0);
    for (const [name] of functions) expect(name).not.toMatch(/delete|remove|pause|destroy/i);
  });
});

describe('credential-free region probe', () => {
  it('plans all three endpoints without fetching by default and refuses HTTP', async () => {
    let called = false;
    const results = await probeRegions({
      origin: 'https://app.example.test',
      supabaseRef: FAKE_REF,
      functionName: 'synthetic-check',
      fetchImpl: async () => { called = true; },
    });
    expect(called).toBe(false);
    expect(results.map((result) => result.url)).toEqual([
      'https://app.example.test/api/version',
      `https://${FAKE_REF}.supabase.co/auth/v1/health`,
      `https://${FAKE_REF}.supabase.co/functions/v1/synthetic-check`,
    ]);
    expect(results.every((result) => result.requests === 0)).toBe(true);
    expect(probeMarkdown({ origin: 'https://app.example.test', results })).toContain('Dry run; no requests were sent.');
    await expect(probeRegions({ origin: 'http://app.example.test' })).rejects.toThrow(/HTTPS/);
  });

  it('calculates median and nearest-rank p90 with an injected clock', async () => {
    const times = [0, 10, 20, 50, 60, 120];
    const calls = [];
    const [result] = await probeRegions({
      origin: 'https://app.example.test',
      count: 3,
      live: true,
      now: () => times.shift(),
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return { status: 200, arrayBuffer: async () => new ArrayBuffer(0) };
      },
    });
    expect(result).toMatchObject({ requests: 3, medianMs: 30, p90Ms: 60, statuses: { 200: 3 } });
    expect(calls.map((call) => call.url)).toEqual(Array(3).fill('https://app.example.test/api/version'));
    for (const call of calls) {
      expect(call.init.method).toBe('GET');
      expect(call.init.headers).toEqual({ Accept: 'application/json' });
      expect(call.init).not.toHaveProperty('headers.Authorization');
      expect(call.init).not.toHaveProperty('headers.apikey');
    }
  });

  it('records a 401 as a measured auth round trip without a key', async () => {
    let tick = 0;
    const results = await probeRegions({
      origin: 'https://app.example.test',
      supabaseRef: FAKE_REF,
      count: 1,
      live: true,
      now: () => { tick += 5; return tick; },
      fetchImpl: async (url) => ({ status: url.includes('/auth/v1/health') ? 401 : 200 }),
    });
    expect(results[1]).toMatchObject({ medianMs: 5, p90Ms: 5, statuses: { 401: 1 } });
  });
});
