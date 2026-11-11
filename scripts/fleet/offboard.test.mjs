/**
 * Offboarding state-machine and CLI tests with synthetic companies, fake refs and injected fakes.
 * No provider, credential file, real registry or network service is used.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  EXPORT_LINK_DAYS,
  OFFBOARDING_STEPS,
  OFFBOARDING_WAIT_DAYS,
  canonicalJson,
  collectRemovalParts,
  deletionCertificate,
  listHash,
  removalList,
  runOffboarding,
} from './lib/offboard.mjs';
import { controlOffboardingRecords, main, parseOffboardArguments } from './offboard.mjs';

const REF = 'fakeabcdefghijklmnop1';
const COMPANY = {
  slug: 'fake-leaving',
  ref: REF,
  origin: 'https://fake-leaving.example.invalid',
  hosting: 'wd-fake-leaving',
  ring: 'rest',
};
const START = '2026-01-01T00:00:00.000Z';
const AFTER_WAIT = '2026-01-31T00:00:00.000Z';
const CHECKSUM = 'a'.repeat(64);

function removalParts(calls, shouldFail = () => false) {
  const remover = (key) => vi.fn(async () => {
    calls.push(key);
    if (shouldFail(key)) throw new Error('synthetic provider failure');
  });
  return {
    supabase: { id: REF, remove: remover(`supabase:project:${REF}`) },
    vercel: [
      { kind: 'project', id: COMPANY.hosting, remove: remover(`vercel:project:${COMPANY.hosting}`) },
      { kind: 'domain', id: 'fake-leaving.example.invalid', remove: remover('vercel:domain:fake-leaving.example.invalid') },
    ],
    fly: { kind: 'app', id: 'wd-fake-leaving-ai', remove: remover('fly:app:wd-fake-leaving-ai') },
    cloudPhone: { id: null, name: 'none recorded', recorded: false },
    gateway: { id: null, name: 'none recorded', recorded: false },
    adAccounts: { id: 'fake-ad-account', remove: remover('marketing:ad_account:fake-ad-account') },
    telephony: { id: 'fake-call-link', remove: remover('calling:telephony_link:fake-call-link') },
    secrets: { id: `company/${COMPANY.slug}`, remove: remover(`secrets:entry:company/${COMPANY.slug}`) },
    outsideBackups: { id: `${COMPANY.slug}/`, remove: remover(`outside_backup:backup_prefix:${COMPANY.slug}/`) },
  };
}

function completedThroughWait() {
  const done = (detail = {}) => ({ state: 'done', at: START, detail });
  return {
    slug: COMPANY.slug,
    startedAt: START,
    endDate: '2026-01-02',
    step: 'wait',
    steps: {
      notice: done({ status: 'offboarding' }),
      close_month: done(),
      export: done(),
      hand_over: done({ receivedConfirmed: true, readOnly: true }),
      wait: done({ eligibleAt: AFTER_WAIT }),
    },
    approvedListHash: null,
    approvedBy: null,
    finishedAt: null,
  };
}

function harness({ initialRecord = null, start = START, failRemoval = () => false } = {}) {
  let stored = initialRecord ? structuredClone(initialRecord) : null;
  const clock = { at: start };
  const calls = { statuses: [], removals: [], logs: [], saved: [] };
  const parts = removalParts(calls.removals, failRemoval);
  const fakes = {
    loadRecord: vi.fn(async () => stored ? structuredClone(stored) : null),
    saveRecord: vi.fn(async (record) => {
      stored = structuredClone(record);
      calls.saved.push(structuredClone(record));
    }),
    setCompanyStatus: vi.fn(async (slug, status) => { calls.statuses.push({ slug, status }); }),
    closeWallet: vi.fn(async () => {}),
    makeExport: vi.fn(async () => ({
      location: 'https://exports.example.invalid/fake-leaving/full-export.zip',
      expiresAt: new Date(Date.parse(clock.at) + EXPORT_LINK_DAYS * 24 * 60 * 60 * 1000).toISOString(),
      checksum: CHECKSUM,
    })),
    sendExportLink: vi.fn(async () => {}),
    setReadOnly: vi.fn(async () => {}),
  };
  const run = (overrides = {}) => runOffboarding({
    company: COMPANY,
    apply: true,
    env: { FLEET_ALLOW_PROVIDER_WRITES: '1' },
    endDate: initialRecord ? undefined : '2026-01-02',
    now: () => new Date(clock.at),
    log: (line) => calls.logs.push(String(line)),
    parts,
    ...fakes,
    ...overrides,
  });
  return {
    calls,
    clock,
    fakes,
    parts,
    run,
    state: () => structuredClone(stored),
  };
}

describe('deterministic removal inventory', () => {
  it('includes every resource in a fixed order and hashes canonical JSON with SHA-256', async () => {
    const calls = [];
    const parts = removalParts(calls);
    const first = removalList(COMPANY, parts);
    const second = removalList(COMPANY, Object.fromEntries(Object.entries(parts).reverse()));
    expect(second).toEqual(first);
    expect(listHash(first)).toMatch(/^[a-f0-9]{64}$/);
    expect(listHash(first)).toBe(listHash(second));
    expect(first.map((item) => item.provider)).toEqual([
      'supabase', 'vercel', 'vercel', 'fly', 'whatsapp', 'whatsapp',
      'marketing', 'calling', 'secrets', 'outside_backup',
    ]);
    expect(first.find((item) => item.provider === 'outside_backup').id).toBe('fake-leaving/');
    expect(first.filter((item) => item.provider === 'whatsapp').every((item) => item.name === 'none recorded')).toBe(true);
    expect(JSON.stringify(first)).not.toContain('remove');
    expect(calls).toEqual([]);

    const collected = await collectRemovalParts(COMPANY, { parts });
    expect(removalList(COMPANY, collected)).toEqual(first);
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });
});

describe('resumable offboarding', () => {
  it('runs the full sequence, preserves the end date and prints an Arabic then English certificate', async () => {
    const h = harness();
    const first = await h.run({ confirmReceived: true });
    expect(first.step).toBe('wait');
    expect(first.record.steps.wait.state).toBe('waiting');
    expect(first.record.steps.wait.detail.eligibleAt).toBe(AFTER_WAIT);
    expect(h.fakes.makeExport).toHaveBeenCalledWith(COMPANY);
    expect(h.fakes.sendExportLink).toHaveBeenCalledTimes(1);
    expect(h.state().endDate).toBe('2026-01-02');

    h.clock.at = AFTER_WAIT;
    const approval = await h.run({ confirmReceived: true });
    expect(approval.step).toBe('remove');
    expect(approval.record.steps.remove.state).toBe('waiting');
    expect(approval.hash).toBe(listHash(approval.list));
    expect(h.calls.removals).toEqual([]);
    expect(h.state().endDate).toBe('2026-01-02');

    const finished = await h.run({ approve: approval.hash });
    expect(OFFBOARDING_STEPS.every((key) => finished.record.steps[key]?.state === 'done')).toBe(true);
    expect(h.state().endDate).toBe('2026-01-02');
    expect(h.state().finishedAt).toBe(AFTER_WAIT);
    expect(h.calls.statuses).toEqual([
      { slug: COMPANY.slug, status: 'offboarding' },
      { slug: COMPANY.slug, status: 'removed' },
    ]);
    expect(h.fakes.closeWallet).toHaveBeenCalledTimes(1);
    expect(h.fakes.makeExport).toHaveBeenCalledTimes(1);
    expect(h.fakes.sendExportLink).toHaveBeenCalledTimes(1);
    expect(h.fakes.setReadOnly).toHaveBeenCalledTimes(1);
    expect(h.calls.removals).toHaveLength(8);
    const note = finished.record.steps.certificate.detail.note;
    expect(note.indexOf('إشعار حذف الشركة')).toBeLessThan(note.indexOf('Company deletion certificate'));
    expect(h.calls.logs.join('\n')).toContain(note);
    expect(deletionCertificate(finished.record)).toBe(note);
  });

  it('changes nothing and calls no operation again on a repeated completed run', async () => {
    const h = harness();
    await h.run({ confirmReceived: true });
    h.clock.at = AFTER_WAIT;
    const approval = await h.run();
    await h.run({ approve: approval.hash });
    const before = JSON.stringify(h.state());
    const saveCount = h.fakes.saveRecord.mock.calls.length;
    const operationCounts = [
      h.fakes.setCompanyStatus, h.fakes.closeWallet, h.fakes.makeExport,
      h.fakes.sendExportLink, h.fakes.setReadOnly,
    ].map((fake) => fake.mock.calls.length);
    const removalCount = h.calls.removals.length;

    const repeated = await h.run({ approve: approval.hash });
    expect(JSON.stringify(h.state())).toBe(before);
    expect(JSON.stringify(repeated.record)).toBe(before);
    expect(h.fakes.saveRecord).toHaveBeenCalledTimes(saveCount);
    expect([
      h.fakes.setCompanyStatus, h.fakes.closeWallet, h.fakes.makeExport,
      h.fakes.sendExportLink, h.fakes.setReadOnly,
    ].map((fake) => fake.mock.calls.length)).toEqual(operationCounts);
    expect(h.calls.removals).toHaveLength(removalCount);
  });

  it('waits when the wallet adapter is not available yet', async () => {
    const h = harness();
    const result = await h.run({ closeWallet: undefined });
    expect(result.waiting).toBe(true);
    expect(result.record.steps.close_month).toMatchObject({
      state: 'waiting', detail: { reason: 'wallet close not available yet' },
    });
    expect(h.fakes.makeExport).not.toHaveBeenCalled();
  });

  it('stops before removal without the hash and prints the list and hash', async () => {
    const h = harness({ initialRecord: completedThroughWait(), start: AFTER_WAIT });
    const result = await h.run();
    expect(result.waiting).toBe(true);
    expect(result.record.steps.remove.state).toBe('waiting');
    expect(h.calls.removals).toEqual([]);
    const output = h.calls.logs.join('\n');
    expect(output).toContain('Removal list:');
    expect(output).toContain(`Removal list SHA-256: ${result.hash}`);
    expect(output).toContain(`--approve ${result.hash}`);
    expect(result.record.approvedListHash).toBeNull();
  });

  it('refuses a wrong approval hash before calling any remover', async () => {
    const h = harness({ initialRecord: completedThroughWait(), start: AFTER_WAIT });
    await expect(h.run({ approve: '0'.repeat(64) })).rejects.toMatchObject({
      code: 'OFFBOARD_APPROVAL_MISMATCH',
    });
    expect(h.calls.removals).toEqual([]);
    expect(h.state().steps.remove.state).toBe('failed');
    expect(h.state().approvedListHash).toBeNull();
    expect(h.state().steps.certificate).toBeUndefined();
  });

  it('resumes after the last removed item when one removal fails', async () => {
    let shouldFail = false;
    let failedOnce = false;
    const failingKey = 'vercel:domain:fake-leaving.example.invalid';
    const h = harness({
      initialRecord: completedThroughWait(),
      start: AFTER_WAIT,
      failRemoval: (key) => {
        if (shouldFail && key === failingKey && !failedOnce) {
          failedOnce = true;
          return true;
        }
        return false;
      },
    });
    const approval = await h.run();
    shouldFail = true;
    await expect(h.run({ approve: approval.hash })).rejects.toThrow(`Removal failed for ${failingKey}`);
    const failedItems = h.state().steps.remove.detail.items;
    expect(failedItems.find((item) => item.key === `supabase:project:${REF}`).state).toBe('done');
    expect(failedItems.find((item) => item.key === failingKey).state).toBe('failed');

    const unapprovedRetry = await h.run();
    expect(unapprovedRetry.record.steps.remove.detail.items).toEqual(failedItems);
    expect(h.calls.removals).toHaveLength(2);

    h.calls.removals.length = 0;
    const resumed = await h.run({ approve: approval.hash });
    expect(failedOnce).toBe(true);
    expect(h.calls.removals[0]).toBe(failingKey);
    expect(h.calls.removals).not.toContain(`supabase:project:${REF}`);
    expect(resumed.record.steps.remove.detail.items.every((item) => item.state === 'done')).toBe(true);
    expect(resumed.record.steps.certificate.state).toBe('done');
  });

  it('refuses to leave the wait before 30 days and retains outside backups', async () => {
    const initial = completedThroughWait();
    delete initial.steps.wait;
    initial.step = 'hand_over';
    const h = harness({ initialRecord: initial, start: '2026-01-30T23:59:59.000Z' });
    const collectors = Object.fromEntries([
      'supabase', 'vercel', 'fly', 'cloudPhone', 'gateway', 'adAccounts', 'telephony', 'secrets', 'outsideBackups',
    ].map((key) => [key, vi.fn()]));
    const result = await h.run({ collectors });
    expect(result.step).toBe('wait');
    expect(result.record.steps.wait.state).toBe('waiting');
    expect(result.record.steps.wait.detail.eligibleAt).toBe(AFTER_WAIT);
    expect(OFFBOARDING_WAIT_DAYS).toBe(30);
    expect(h.calls.logs.join('\n')).toContain(AFTER_WAIT);
    expect(h.calls.removals).toEqual([]);
    for (const collector of Object.values(collectors)) expect(collector).not.toHaveBeenCalled();
    expect(result.record.steps.remove).toBeUndefined();
  });

  it('calls nothing at all in dry-run, including records, collectors and removers', async () => {
    const h = harness();
    const collectors = Object.fromEntries([
      'supabase', 'vercel', 'fly', 'cloudPhone', 'gateway', 'adAccounts', 'telephony', 'secrets', 'outsideBackups',
    ].map((key) => [key, vi.fn()]));
    const result = await h.run({
      apply: false,
      confirmReceived: true,
      approve: '0'.repeat(64),
      collectors,
    });
    expect(result.dryRun).toBe(true);
    expect(h.state()).toBeNull();
    for (const fake of Object.values(h.fakes)) expect(fake).not.toHaveBeenCalled();
    for (const collector of Object.values(collectors)) expect(collector).not.toHaveBeenCalled();
    for (const value of Object.values(h.parts)) {
      const entries = Array.isArray(value) ? value : [value];
      for (const entry of entries) if (entry.remove) expect(entry.remove).not.toHaveBeenCalled();
    }
    expect(h.calls.logs.join('\n')).toContain('DRY-RUN');
  });
});

describe('CLI gates and control records', () => {
  it('requires --allow-test even for a test-ring dry-run', async () => {
    const registry = { companies: { test: { ...COMPANY, slug: 'test', ring: 'test' } } };
    await expect(main(['--slug', 'test'], { registry, env: {}, log: () => {} }))
      .rejects.toThrow(/--allow-test/);
    await expect(main(['--slug', 'test', '--allow-test'], { registry, env: {}, log: () => {} })).resolves.toBe(0);
  });

  it('refuses apply before any operation without the provider-write switch', async () => {
    const h = harness();
    await expect(main(['--slug', COMPANY.slug, '--apply'], {
      registry: { companies: { [COMPANY.slug]: COMPANY } },
      env: {},
      records: { load: h.fakes.loadRecord, save: h.fakes.saveRecord },
      setCompanyStatus: h.fakes.setCompanyStatus,
      log: () => {},
    })).rejects.toThrow(/FLEET_ALLOW_PROVIDER_WRITES=1/);
    for (const fake of Object.values(h.fakes)) expect(fake).not.toHaveBeenCalled();
  });

  it('parses status as read-only and saves the existing control record shape', async () => {
    expect(parseOffboardArguments(['--slug', 'fake-leaving', '--status'])).toMatchObject({
      slug: 'fake-leaving', status: true, apply: false,
    });
    expect(() => parseOffboardArguments(['--slug', 'fake-leaving', '--status', '--apply'])).toThrow(/read-only/);
    const statements = [];
    const records = controlOffboardingRecords(async (sql) => {
      statements.push(sql);
      return [];
    });
    expect(await records.load(COMPANY)).toBeNull();
    const record = completedThroughWait();
    await records.save(record);
    expect(statements[0]).toContain('FROM public.fleet_offboardings');
    expect(statements[1]).toContain('INSERT INTO public.fleet_offboardings');
    expect(statements[1]).toContain('ON CONFLICT (slug) DO UPDATE');
    expect(statements[1]).toContain('approved_list_hash = excluded.approved_list_hash');
  });
});
