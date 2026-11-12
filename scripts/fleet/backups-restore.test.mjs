// Operator restore-loop checks with synthetic SQL and filesystem fakes; no provider, secret or registry I/O.
import { describe, expect, it, vi } from 'vitest';
import {
  actBy, assertKeepPath, formatRiyadh, main, parseArguments, reconciliationLines,
} from './backups-restore.mjs';

const ID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-11-12T09:00:00.000Z');
const ENV = { FLEET_ALLOW_PROVIDER_WRITES: '1', SUPABASE_ACCESS_TOKEN: 'synthetic-token' };
const registry = { companies: { synthetic: { slug: 'synthetic', ref: 'fakeabcdefghijklmnop1' } } };
const request = {
  id: ID, action: 'restore', restore_to: '2026-11-12T08:00:00.000Z',
  requested_at: '2026-11-12T08:30:00.000Z', requested_by: null, state: 'requested', progress: null,
};
const snapshot = () => ({
  format: 'wassel.pitr-restore.v1', exportedAt: '2026-11-12T08:45:00.000Z', request: { ...request },
  wallet: {
    ledgerEntries: [
      { id: 1, kind: 'charge', ref: 'renew:synthetic:2026-11', at: '2026-11-12T08:10:00Z', amount_sar: 130 },
      { id: 2, kind: 'adjust', ref: 'adjust:synthetic', at: '2026-11-12T08:11:00Z', amount_sar: 5 },
    ],
    topUps: [{ id: 'pay-synthetic', created_at: '2026-11-12T08:12:00Z', method: 'card', net_sar: 100, gross_sar: 115, provider_ref: 'synthetic-moyasar-id' }],
    subscriptionRenewals: [{ id: 1, ref: 'renew:synthetic:2026-11' }],
    addonRequests: [{ id: 'addon-synthetic', created_at: '2026-11-12T08:13:00Z', item: 'pitr', quantity: 1, state: 'requested', ref: 'request:synthetic' }],
  },
});

function harness(value = snapshot()) {
  const calls = [];
  const events = [];
  const runSqlFor = vi.fn(async (_company, sql) => {
    calls.push(sql);
    events.push('sql');
    if (sql.includes('backups_restore_snapshot')) return [{ r: value }];
    if (sql.includes('backups_restore_list')) return [{ r: [{ ...request, progress: 'in_progress' }] }];
    if (sql.includes('backups_restore_start')) return [{ r: { ...request, progress: 'in_progress' } }];
    if (sql.includes('backups_restore_finish')) return [{ r: { ...request, state: 'done' } }];
    if (sql.includes('backups_request_decide_v2')) return [{ r: { id: ID, state: 'refused' } }];
    if (sql.includes('backups_offer_set')) return [{ r: { ok: true } }];
    throw new Error('unexpected synthetic SQL');
  });
  return { calls, events, runSqlFor };
}

const args = (action, extra = []) => ['--slug', 'synthetic', action, ...(action === '--list' || action === '--offer' ? [] : [ID]), ...extra];

describe('restore operator arguments and formatting', () => {
  it('requires one action, decision evidence and a safe operator keep path', () => {
    expect(() => parseArguments(['--slug', 'synthetic'])).toThrow(/exactly one/);
    expect(() => parseArguments(args('--decide', ['refused', '--note', 'reason']))).toThrow(/--confirmation/);
    for (const file of ['.fleet/restore.json', 'secrets/restore.json', '.env-restore', '.kimi-restore']) {
      expect(() => assertKeepPath(file)).toThrow(/--keep/);
    }
    expect(assertKeepPath('operator-copy.json')).toMatch(/operator-copy\.json$/);
  });

  it('computes restore_to plus seven days and formats it in Riyadh B6.3 form', () => {
    expect(actBy(request).toISOString()).toBe('2026-11-19T08:00:00.000Z');
    expect(formatRiyadh(actBy(request), NOW)).toBe('Thursday 19 November · 11:00 AM');
  });
});

describe('restore operator reads and dry-runs', () => {
  it('lists the in-progress phase and act-by time through a read-only service function', async () => {
    const db = harness();
    const logs = [];
    const result = await main(args('--list'), { registry, runSqlFor: db.runSqlFor, now: NOW, log: (line) => logs.push(line) });
    expect(result.requests[0].progress).toBe('in_progress');
    expect(db.calls).toHaveLength(1);
    expect(db.calls[0]).toContain('SET LOCAL transaction_read_only = on;');
    expect(db.calls[0]).toContain('app_private.backups_restore_list()');
    expect(logs.join('\n')).toContain('in_progress');
    expect(logs.join('\n')).toContain('Act by Thursday 19 November · 11:00 AM');
  });

  it('prints a start snapshot without saving or marking it during dry-run', async () => {
    const db = harness();
    const writeFile = vi.fn();
    const logs = [];
    const result = await main(args('--start', ['--keep', 'operator-copy.json']), {
      registry, runSqlFor: db.runSqlFor, now: NOW, writeFile, log: (line) => logs.push(line),
    });
    expect(result.changed).toBe(false);
    expect(result.snapshot.slug).toBe('synthetic');
    expect(writeFile).not.toHaveBeenCalled();
    expect(db.calls.some((sql) => sql.includes('backups_restore_start'))).toBe(false);
    expect(logs.join('\n')).toContain('"format": "wassel.pitr-restore.v1"');
    expect(logs.join('\n')).toContain('DRY-RUN');
  });

  it('refuses to start after the act-by time before any file or state write', async () => {
    const late = snapshot();
    late.request.restore_to = '2026-11-01T08:00:00.000Z';
    const db = harness(late);
    const writeFile = vi.fn();
    await expect(main(args('--start', ['--keep', 'operator-copy.json', '--apply']), {
      registry, env: ENV, runSqlFor: db.runSqlFor, now: NOW, writeFile, log: () => {},
    })).rejects.toThrow(/act-by time passed/);
    expect(writeFile).not.toHaveBeenCalled();
    expect(db.calls.some((sql) => sql.includes('backups_restore_start'))).toBe(false);
  });

  it('prints reconciliation during finish dry-run without any SQL call', async () => {
    const db = harness();
    const kept = { ...snapshot(), slug: 'synthetic' };
    const logs = [];
    const result = await main(args('--finish', ['--keep', 'operator-copy.json']), {
      registry, runSqlFor: db.runSqlFor, readFile: async () => JSON.stringify(kept), log: (line) => logs.push(line),
    });
    expect(result.changed).toBe(false);
    expect(db.runSqlFor).not.toHaveBeenCalled();
    expect(logs.join('\n')).toContain('Moyasar id to read back synthetic-moyasar-id');
    expect(logs.join('\n')).toContain('subscription renewal');
    expect(logs.join('\n')).toContain('no money rows are changed');
  });
});

describe('restore operator applies', () => {
  it('requires both provider-write gates before doing any work', async () => {
    const db = harness();
    await expect(main(['--slug', 'synthetic', '--offer', 'on', '--apply'], { registry, runSqlFor: db.runSqlFor, env: {}, log: () => {} }))
      .rejects.toThrow(/FLEET_ALLOW_PROVIDER_WRITES=1/);
    await expect(main(['--slug', 'synthetic', '--offer', 'on', '--apply'], {
      registry, runSqlFor: db.runSqlFor, env: { FLEET_ALLOW_PROVIDER_WRITES: '1' }, log: () => {},
    })).rejects.toThrow(/SUPABASE_ACCESS_TOKEN/);
    expect(db.runSqlFor).not.toHaveBeenCalled();
  });

  it('sets the offer and records a v2 decision without logging the access token', async () => {
    const db = harness();
    const logs = [];
    await main(['--slug', 'synthetic', '--offer', 'off', '--apply'], { registry, env: ENV, runSqlFor: db.runSqlFor, log: (line) => logs.push(line) });
    await main(args('--decide', ['refused', '--note', 'synthetic decision', '--confirmation', 'written:synthetic', '--apply']), {
      registry, env: ENV, runSqlFor: db.runSqlFor, log: (line) => logs.push(line),
    });
    expect(db.calls[0]).toContain('app_private.backups_offer_set(false)');
    expect(db.calls[1]).toContain('app_private.backups_request_decide_v2');
    expect(db.calls[1]).toContain('synthetic decision');
    expect(db.calls[1]).toContain('written:synthetic');
    expect(logs.join('\n')).not.toContain('synthetic-token');
  });

  it('saves the snapshot before the start RPC and never overwrites an existing keep file', async () => {
    const db = harness();
    const writes = [];
    const result = await main(args('--start', ['--keep', 'operator-copy.json', '--apply']), {
      registry, env: ENV, runSqlFor: db.runSqlFor, now: NOW,
      mkdir: async () => { db.events.push('mkdir'); },
      writeFile: async (file, body, options) => { db.events.push('write'); writes.push({ file, body, options }); },
      log: () => {},
    });
    expect(result.changed).toBe(true);
    expect(db.calls).toHaveLength(2);
    expect(db.events).toEqual(['sql', 'mkdir', 'write', 'sql']);
    expect(db.calls[1]).toContain('app_private.backups_restore_start');
    expect(writes[0].options).toMatchObject({ flag: 'wx', mode: 0o600 });
    expect(JSON.parse(writes[0].body)).toMatchObject({ slug: 'synthetic', request: { id: ID } });
  });

  it('finishes only the request and lists every lost wallet category once', async () => {
    const db = harness();
    const kept = { ...snapshot(), slug: 'synthetic' };
    const logs = [];
    const result = await main(args('--finish', ['--keep', 'operator-copy.json', '--restored-at', '2026-11-12T08:50:00Z', '--note', 'restore complete', '--confirmation', 'written:synthetic', '--apply']), {
      registry, env: ENV, runSqlFor: db.runSqlFor, readFile: async () => JSON.stringify(kept), log: (line) => logs.push(line),
    });
    expect(result.changed).toBe(true);
    expect(db.calls).toHaveLength(1);
    expect(db.calls[0]).toContain('app_private.backups_restore_finish');
    expect(db.calls[0]).not.toContain('app_wallet_');
    expect(result.reconciliation.filter((line) => line.includes('subscription renewal'))).toHaveLength(1);
    expect(result.reconciliation.filter((line) => line.includes('wallet top-up'))).toHaveLength(1);
    expect(result.reconciliation.filter((line) => line.includes('add-on request'))).toHaveLength(1);
    expect(logs.join('\n')).toContain('Moyasar id to read back synthetic-moyasar-id');
    expect(logs.join('\n')).not.toContain('synthetic-token');
  });
});

describe('reviewed fixes (BW4-10, RV5-1, BW4-11)', () => {
  it('sends every statement as service_role, after the read-only setting for reads', async () => {
    const db = harness();
    await main(args('--list'), { registry, runSqlFor: db.runSqlFor, now: NOW, log: () => {} });
    await main(['--slug', 'synthetic', '--offer', 'on', '--apply'], { registry, env: ENV, runSqlFor: db.runSqlFor, now: NOW, log: () => {} });
    expect(db.calls).toHaveLength(2);
    expect(db.calls[0]).toMatch(/^SET LOCAL transaction_read_only = on;\nSET LOCAL ROLE service_role;\nSELECT app_private\.backups_restore_list\(\)/);
    expect(db.calls[1]).toMatch(/^SET LOCAL ROLE service_role;\nSELECT app_private\.backups_offer_set\(true\)/);
  });

  it('refuses --finish --apply without --restored-at, before any SQL', async () => {
    const db = harness();
    const kept = { ...snapshot(), slug: 'synthetic' };
    await expect(main(args('--finish', ['--keep', 'operator-copy.json', '--apply']), {
      registry, env: ENV, runSqlFor: db.runSqlFor, readFile: async () => JSON.stringify(kept), log: () => {},
    })).rejects.toThrow(/--restored-at/);
    expect(db.calls).toHaveLength(0);
  });

  it('warns when the dashboard restore started more than 15 minutes after the snapshot', async () => {
    const db = harness();
    const kept = { ...snapshot(), slug: 'synthetic' };
    const logs = [];
    await main(args('--finish', ['--keep', 'operator-copy.json', '--restored-at', '2026-11-12T09:30:00Z']), {
      registry, runSqlFor: db.runSqlFor, readFile: async () => JSON.stringify(kept), log: (line) => logs.push(line),
    });
    expect(logs.join('\n')).toMatch(/WARNING: the restore started 45 minutes after the snapshot/);
    const quiet = [];
    await main(args('--finish', ['--keep', 'operator-copy.json', '--restored-at', '2026-11-12T08:50:00Z']), {
      registry, runSqlFor: db.runSqlFor, readFile: async () => JSON.stringify(kept), log: (line) => quiet.push(line),
    });
    expect(quiet.join('\n')).not.toMatch(/WARNING/);
  });
});

describe('wallet reconciliation edge cases', () => {
  it('uses bank references for transfers and explains an empty wallet export', () => {
    const empty = snapshot();
    empty.wallet = { ledgerEntries: [], topUps: [], subscriptionRenewals: [], addonRequests: [] };
    expect(reconciliationLines(empty)[0]).toContain('No wallet ledger entries');
    const transfer = snapshot();
    transfer.wallet.topUps = [{ id: 'transfer-synthetic', method: 'transfer', bank_ref: 'bank:synthetic', net_sar: 100, gross_sar: 100 }];
    expect(reconciliationLines(transfer).join('\n')).toContain('bank reference to reconcile bank:synthetic');
  });
});
