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
  ownerSettlementCommands,
  removalList,
  riyadhCalendarDate,
  runOffboarding,
  shiftCalendarDate,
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
const END_DATE = '2026-01-02';
const START = '2026-01-03T12:00:00.000Z';
const AFTER_WAIT = '2026-02-02T12:00:00.000Z';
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

function baseRecord(step = null, endDate = END_DATE) {
  return {
    slug: COMPANY.slug,
    startedAt: '2026-01-01T09:00:00.000Z',
    endDate,
    step,
    steps: {},
    approvedListHash: null,
    approvedBy: null,
    finishedAt: null,
  };
}

function completedThroughWait() {
  const done = (detail = {}) => ({ state: 'done', at: START, detail });
  const record = baseRecord('wait');
  record.steps = {
    notice: done({ registryStatus: 'unchanged' }),
    close_month: done({ month: '2026-01', walletSettledByOwner: 'synthetic-settlement' }),
    export: done(),
    hand_over: done({ receivedConfirmed: true, readOnly: true, status: 'offboarding' }),
    wait: done({ eligibleAt: AFTER_WAIT }),
  };
  return record;
}

function completedThrough(step, endDate = END_DATE) {
  const done = (detail = {}) => ({ state: 'done', at: START, detail });
  const record = baseRecord(step, endDate);
  record.steps.notice = done({ registryStatus: 'unchanged' });
  if (['export', 'hand_over'].includes(step)) {
    record.steps.close_month = done({ month: endDate.slice(0, 7), walletSettledByOwner: 'synthetic-settlement' });
  }
  if (step === 'hand_over') record.steps.export = done();
  return record;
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
    closeMonth: vi.fn(async () => ({ closingSar: 25 })),
    makeExport: vi.fn(async () => ({
      location: 'https://exports.example.invalid/fake-leaving/full-export.zip',
      expiresAt: new Date(Date.parse(clock.at) + EXPORT_LINK_DAYS * 24 * 60 * 60 * 1000).toISOString(),
      checksum: CHECKSUM,
    })),
    sendExportLink: vi.fn(async () => {}),
    runNightly: vi.fn(async () => ({ ok: true, results: [{ slug: COMPANY.slug, ok: true }] })),
    setReadOnly: vi.fn(async () => {}),
  };
  const run = (overrides = {}) => runOffboarding({
    company: COMPANY,
    apply: true,
    env: { FLEET_ALLOW_PROVIDER_WRITES: '1' },
    endDate: initialRecord?.endDate ?? END_DATE,
    walletSettledByOwner: 'synthetic-owner-settlement',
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

  it('destroys the planned worker through runPlan with an injected executor', async () => {
    const parts = removalParts([]);
    delete parts.fly;
    const workerExec = vi.fn(async () => {});
    const collected = await collectRemovalParts(COMPANY, { parts, workerExec, log: () => {} });
    await collected.fly.remove(COMPANY, collected.fly.items[0]);
    expect(workerExec).toHaveBeenCalledWith('fly', ['apps', 'destroy', 'wd-fake-leaving-ai', '--yes'], { input: undefined });
    const withoutExecutor = await collectRemovalParts(COMPANY, { parts, log: () => {} });
    expect(withoutExecutor.fly.remove).toBeUndefined();
  });
});

describe('Riyadh calendar gates and hand-over', () => {
  it('uses Asia/Riyadh calendar dates and three-day export arithmetic', () => {
    expect(riyadhCalendarDate('2026-01-02T20:59:59.000Z')).toBe('2026-01-02');
    expect(riyadhCalendarDate('2026-01-02T21:00:00.000Z')).toBe('2026-01-03');
    expect(shiftCalendarDate('2026-01-02', -3)).toBe('2025-12-30');
  });

  it('notice leaves the registry and normal operations unchanged, then close_month waits for the end date to pass', async () => {
    const h = harness({ start: '2026-01-02T20:59:59.000Z' });
    const result = await h.run();
    expect(result.step).toBe('close_month');
    expect(result.record.steps.notice.state).toBe('done');
    expect(result.record.steps.close_month).toMatchObject({ state: 'waiting', detail: { endDate: END_DATE } });
    expect(h.calls.statuses).toEqual([]);
    expect(h.fakes.closeMonth).not.toHaveBeenCalled();
    expect(h.fakes.makeExport).not.toHaveBeenCalled();
    expect(h.calls.logs.join('\n')).toContain(`after ${END_DATE}`);
  });

  it('export may start three days before the end date but not earlier', async () => {
    const initial = completedThrough('export', '2026-01-10');
    const h = harness({ initialRecord: initial, start: '2026-01-06T20:59:59.000Z' });
    const early = await h.run({ endDate: '2026-01-10' });
    expect(early.step).toBe('export');
    expect(early.record.steps.export).toMatchObject({ state: 'waiting', detail: { availableOn: '2026-01-07' } });
    expect(h.fakes.makeExport).not.toHaveBeenCalled();

    h.clock.at = '2026-01-07T00:00:00.000Z';
    const allowed = await h.run({ endDate: '2026-01-10' });
    expect(allowed.record.steps.export.state).toBe('done');
    expect(allowed.step).toBe('hand_over');
    expect(allowed.record.steps.hand_over.state).toBe('waiting');
    expect(h.fakes.makeExport).toHaveBeenCalledTimes(1);
    expect(h.fakes.runNightly).not.toHaveBeenCalled();
  });

  it('hand_over waits for the end date even after export and receipt confirmation', async () => {
    const h = harness({ initialRecord: completedThrough('hand_over'), start: '2026-01-02T12:00:00.000Z' });
    const result = await h.run({ confirmReceived: true });
    expect(result.step).toBe('hand_over');
    expect(result.record.steps.hand_over.state).toBe('waiting');
    expect(h.fakes.runNightly).not.toHaveBeenCalled();
    expect(h.fakes.setReadOnly).not.toHaveBeenCalled();
    expect(h.calls.statuses).toEqual([]);
  });

  it('takes one final company-only outside copy before read-only and the offboarding status', async () => {
    const h = harness({ initialRecord: completedThrough('hand_over') });
    const events = [];
    const result = await h.run({
      confirmReceived: true,
      runNightly: vi.fn(async (input) => {
        events.push('backup');
        expect(input.plan).toHaveLength(1);
        expect(input.plan[0].slug).toBe(COMPANY.slug);
        expect(Object.keys(input.registry.companies)).toEqual([COMPANY.slug]);
        expect(input.protectedSlugs).toEqual([COMPANY.slug]);
        return { ok: true, results: [{ slug: COMPANY.slug, ok: true }] };
      }),
      setReadOnly: vi.fn(async () => { events.push('read-only'); }),
      setCompanyStatus: vi.fn(async (slug, status) => { events.push(`${slug}:${status}`); }),
    });
    expect(events).toEqual(['backup', 'read-only', 'fake-leaving:offboarding']);
    expect(result.record.steps.hand_over).toMatchObject({
      state: 'done', detail: { status: 'offboarding', finalOutsideCopyDate: '2026-01-03' },
    });
    expect(result.step).toBe('wait');
  });

  it('does not change access or registry status when the final outside copy fails', async () => {
    const h = harness({ initialRecord: completedThrough('hand_over') });
    await expect(h.run({
      confirmReceived: true,
      runNightly: vi.fn(async () => ({ ok: false, results: [{ slug: COMPANY.slug, ok: false }] })),
    })).rejects.toThrow('final outside copy did not record one successful company-only result');
    expect(h.fakes.setReadOnly).not.toHaveBeenCalled();
    expect(h.calls.statuses).toEqual([]);
    expect(h.state().steps.hand_over.state).toBe('failed');
  });
});

describe('owner-settled final month', () => {
  it('closes only the final statement, prints the owner refund command and waits without closing twice', async () => {
    const h = harness();
    const waiting = await h.run({ walletSettledByOwner: undefined });
    expect(waiting.step).toBe('close_month');
    expect(waiting.record.steps.close_month).toMatchObject({
      state: 'waiting', detail: { month: '2026-01', statementClosed: true, closingSar: 25 },
    });
    expect(h.fakes.closeMonth).toHaveBeenCalledWith(COMPANY, { month: '2026-01' });
    const output = h.calls.logs.join('\n');
    expect(output).toContain(`node scripts/fleet/billing.mjs refund --slug ${COMPANY.slug} --amount 25.00 --to card|transfer --credit-note <ref>`);
    expect(output).toContain('--wallet-settled-by-owner <ref>');
    expect(h.fakes.makeExport).not.toHaveBeenCalled();

    await h.run({ walletSettledByOwner: undefined });
    expect(h.fakes.closeMonth).toHaveBeenCalledTimes(1);
    const settled = await h.run();
    expect(settled.record.steps.close_month).toMatchObject({
      state: 'done', detail: { walletSettledByOwner: 'synthetic-owner-settlement' },
    });
    expect(h.fakes.closeMonth).toHaveBeenCalledTimes(1);
  });

  it('stays waiting when the final statement adapter is not available yet', async () => {
    const h = harness();
    const result = await h.run({ closeMonth: undefined });
    expect(result.waiting).toBe(true);
    expect(result.record.steps.close_month).toMatchObject({
      state: 'waiting', detail: { reason: 'final statement not available yet' },
    });
    expect(h.fakes.makeExport).not.toHaveBeenCalled();
  });

  it('prints a supplied invoice command for a negative statement and never executes money movement', () => {
    expect(ownerSettlementCommands(COMPANY, {
      closingSar: -40, invoiceCommand: 'owner-invoice --amount 40.00 --ref synthetic-invoice',
    })).toEqual(['owner-invoice --amount 40.00 --ref synthetic-invoice']);
    expect(ownerSettlementCommands(COMPANY, { closingSar: -40 })[0]).toContain('not available yet');
    expect(ownerSettlementCommands(COMPANY, {})).toEqual([
      `node scripts/fleet/billing.mjs refund --slug ${COMPANY.slug} --amount <n> --to card|transfer --credit-note <ref>`,
    ]);
  });
});

describe('resumable offboarding', () => {
  it('runs the full sequence and prints an Arabic then English certificate', async () => {
    const h = harness();
    const first = await h.run({ confirmReceived: true });
    expect(first.step).toBe('wait');
    expect(first.record.steps.wait.state).toBe('waiting');
    expect(first.record.steps.wait.detail.eligibleAt).toBe(AFTER_WAIT);
    expect(h.fakes.makeExport).toHaveBeenCalledWith(COMPANY);
    expect(h.fakes.sendExportLink).toHaveBeenCalledTimes(1);
    expect(h.state().endDate).toBe(END_DATE);

    h.clock.at = AFTER_WAIT;
    const approval = await h.run({ confirmReceived: true });
    expect(approval.step).toBe('remove');
    expect(approval.record.steps.remove.state).toBe('waiting');
    expect(approval.hash).toBe(listHash(approval.list));
    expect(h.calls.removals).toEqual([]);

    const finished = await h.run({ approve: approval.hash });
    expect(OFFBOARDING_STEPS.every((key) => finished.record.steps[key]?.state === 'done')).toBe(true);
    expect(h.state().endDate).toBe(END_DATE);
    expect(h.state().finishedAt).toBe(AFTER_WAIT);
    expect(h.calls.statuses).toEqual([
      { slug: COMPANY.slug, status: 'offboarding' },
      { slug: COMPANY.slug, status: 'removed' },
    ]);
    expect(h.fakes.closeMonth).toHaveBeenCalledTimes(1);
    expect(h.fakes.makeExport).toHaveBeenCalledTimes(1);
    expect(h.fakes.sendExportLink).toHaveBeenCalledTimes(1);
    expect(h.fakes.runNightly).toHaveBeenCalledTimes(1);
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
      h.fakes.setCompanyStatus, h.fakes.closeMonth, h.fakes.makeExport,
      h.fakes.sendExportLink, h.fakes.runNightly, h.fakes.setReadOnly,
    ].map((fake) => fake.mock.calls.length);
    const removalCount = h.calls.removals.length;

    const repeated = await h.run({ approve: approval.hash });
    expect(JSON.stringify(h.state())).toBe(before);
    expect(JSON.stringify(repeated.record)).toBe(before);
    expect(h.fakes.saveRecord).toHaveBeenCalledTimes(saveCount);
    expect([
      h.fakes.setCompanyStatus, h.fakes.closeMonth, h.fakes.makeExport,
      h.fakes.sendExportLink, h.fakes.runNightly, h.fakes.setReadOnly,
    ].map((fake) => fake.mock.calls.length)).toEqual(operationCounts);
    expect(h.calls.removals).toHaveLength(removalCount);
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

  it('resumes the stored approved list after failure without another approval', async () => {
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

    h.calls.removals.length = 0;
    const resumed = await h.run();
    expect(failedOnce).toBe(true);
    expect(h.calls.removals[0]).toBe(failingKey);
    expect(h.calls.removals).not.toContain(`supabase:project:${REF}`);
    expect(resumed.record.steps.remove.detail.items.every((item) => item.state === 'done')).toBe(true);
    expect(resumed.record.steps.certificate.state).toBe('done');
  });

  it('resumes approved items while newly discovered items wait for a separate hash and approval', async () => {
    let failDomain = false;
    let failedOnce = false;
    const domainKey = 'vercel:domain:fake-leaving.example.invalid';
    const h = harness({
      initialRecord: completedThroughWait(),
      start: AFTER_WAIT,
      failRemoval: (key) => {
        if (failDomain && key === domainKey && !failedOnce) {
          failedOnce = true;
          return true;
        }
        return false;
      },
    });
    const initial = await h.run();
    failDomain = true;
    await expect(h.run({ approve: initial.hash })).rejects.toThrow(domainKey);

    const oldTelephony = h.parts.telephony;
    const newKey = 'calling:telephony_link:fake-new-call-link';
    h.parts.telephony = [oldTelephony, {
      id: 'fake-new-call-link', remove: vi.fn(async () => { h.calls.removals.push(newKey); }),
    }];
    h.calls.removals.length = 0;
    const pending = await h.run();
    expect(pending.waiting).toBe(true);
    expect(pending.step).toBe('remove');
    expect(pending.hash).not.toBe(initial.hash);
    expect(pending.list).toHaveLength(1);
    expect(pending.list[0].key).toBe(newKey);
    expect(h.calls.removals).not.toContain(newKey);
    expect(h.calls.removals).toContain(domainKey);
    expect(pending.record.steps.remove.detail.items.filter((item) => item.key !== newKey).every((item) => item.state === 'done')).toBe(true);
    expect(h.state().steps.remove.detail.items.filter((item) => item.key !== newKey).every((item) => item.state === 'done')).toBe(true);
    expect(h.state().steps.certificate).toBeUndefined();
    expect(h.calls.statuses.filter((entry) => entry.status === 'removed')).toEqual([]);
    expect(h.calls.logs.join('\n')).toContain('New removal items requiring a new owner approval');

    h.calls.removals.length = 0;
    let firstResumedSave;
    const finished = await h.run({
      approve: pending.hash,
      saveRecord: async (record) => {
        firstResumedSave ??= structuredClone(record);
        await h.fakes.saveRecord(record);
      },
    });
    expect(firstResumedSave.steps.remove.detail.items.filter((item) => item.key !== newKey).every((item) => item.state === 'done')).toBe(true);
    expect(finished.record.steps.remove.state).toBe('done');
    expect(finished.record.steps.remove.detail.approvals).toHaveLength(2);
    expect(finished.record.approvedListHash).toBe(pending.hash);
    expect(h.calls.removals).toEqual([newKey]);
    expect(finished.record.steps.certificate.state).toBe('done');
  });

  it('refuses to leave the wait before 30 days and retains outside backups', async () => {
    const initial = completedThroughWait();
    delete initial.steps.wait;
    initial.step = 'hand_over';
    const h = harness({ initialRecord: initial, start: '2026-02-02T11:59:59.000Z' });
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

describe('CLI gates, sibling wiring and control records', () => {
  it('requires --allow-test even for a test-ring dry-run', async () => {
    const registry = { companies: { test: { ...COMPANY, slug: 'test', ring: 'test' } } };
    await expect(main(['--slug', 'test'], { registry, env: {}, log: () => {} }))
      .rejects.toThrow(/--allow-test/);
    await expect(main(['--slug', 'test', '--allow-test'], { registry, env: {}, log: () => {} })).resolves.toBe(0);
  });

  it('requires an end date and the provider-write switch before any applied operation', async () => {
    expect(() => parseOffboardArguments(['--slug', COMPANY.slug, '--apply'])).toThrow('--end-date is required with --apply');
    const h = harness();
    await expect(main(['--slug', COMPANY.slug, '--apply', '--end-date', END_DATE], {
      registry: { companies: { [COMPANY.slug]: COMPANY } },
      env: {},
      records: { load: h.fakes.loadRecord, save: h.fakes.saveRecord },
      setCompanyStatus: h.fakes.setCompanyStatus,
      log: () => {},
    })).rejects.toThrow(/FLEET_ALLOW_PROVIDER_WRITES=1/);
    for (const fake of Object.values(h.fakes)) expect(fake).not.toHaveBeenCalled();
  });

  it('runs billing-close with execFile, no shell and apply only inside the applied offboarding gate', async () => {
    const h = harness();
    const calls = [];
    const lines = [];
    await main(['--slug', COMPANY.slug, '--apply', '--end-date', END_DATE], {
      registry: { companies: { [COMPANY.slug]: COMPANY } },
      env: { FLEET_ALLOW_PROVIDER_WRITES: '1' },
      records: { load: h.fakes.loadRecord, save: h.fakes.saveRecord },
      fileExists: (path) => path.endsWith('billing-close.mjs'),
      execFile: vi.fn((file, args, options, callback) => {
        calls.push({ file, args, options });
        callback(null, 'fake-leaving 2026-01: closed; opening SAR 0.00, in SAR 0.00, out SAR 0.00, closing SAR 25.00');
      }),
      now: () => new Date(START),
      setCompanyStatus: h.fakes.setCompanyStatus,
      log: (line) => lines.push(String(line)),
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].file).toBe('node');
    expect(calls[0].args).toEqual([
      'scripts/fleet/billing-close.mjs', '--month', '2026-01', '--slug', COMPANY.slug, '--apply',
    ]);
    expect(calls[0].options.shell).toBe(false);
    expect(lines.join('\n')).toContain('node scripts/fleet/billing.mjs refund');
    expect(calls[0].args[0]).not.toBe('scripts/fleet/billing.mjs');
    expect(h.state().steps.close_month.state).toBe('waiting');
    expect(h.calls.statuses).toEqual([]);
  });

  it('keeps ad-account removal unavailable when its sibling script is absent', async () => {
    const h = harness({ initialRecord: completedThroughWait(), start: AFTER_WAIT });
    await expect(main(['--slug', COMPANY.slug, '--apply', '--end-date', END_DATE], {
      registry: { companies: { [COMPANY.slug]: COMPANY } },
      env: { FLEET_ALLOW_PROVIDER_WRITES: '1' },
      records: { load: h.fakes.loadRecord, save: h.fakes.saveRecord },
      fileExists: () => false,
      now: () => new Date(AFTER_WAIT),
      log: () => {},
    })).rejects.toThrow('ad account removal is not available yet');
    expect(h.calls.removals).toEqual([]);
    expect(h.state().steps.remove.state).toBe('failed');
  });

  it('runs the ad-account sibling removal command after its list is approved', async () => {
    const h = harness({ initialRecord: completedThroughWait(), start: AFTER_WAIT });
    const parts = { ...h.parts };
    delete parts.adAccounts;
    const calls = [];
    const deps = {
      registry: { companies: { [COMPANY.slug]: COMPANY } },
      env: { FLEET_ALLOW_PROVIDER_WRITES: '1' },
      records: { load: h.fakes.loadRecord, save: h.fakes.saveRecord },
      fileExists: (path) => path.endsWith('ads-accounts.mjs'),
      execFile: vi.fn((file, args, options, callback) => {
        calls.push({ file, args, options });
        callback(null, '');
      }),
      parts,
      now: () => new Date(AFTER_WAIT),
      setCompanyStatus: h.fakes.setCompanyStatus,
      log: () => {},
    };
    await main(['--slug', COMPANY.slug, '--apply', '--end-date', END_DATE], deps);
    const hash = h.state().steps.remove.detail.hash;
    await main(['--slug', COMPANY.slug, '--apply', '--end-date', END_DATE, '--approve', hash], deps);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      file: 'node',
      args: ['scripts/fleet/ads-accounts.mjs', 'remove', '--company', COMPANY.slug],
      options: { shell: false },
    });
    expect(h.state().steps.remove.state).toBe('done');
  });

  it('parses owner settlement and status safely and saves the existing control record shape', async () => {
    expect(parseOffboardArguments(['--slug', 'fake-leaving', '--status'])).toMatchObject({
      slug: 'fake-leaving', status: true, apply: false,
    });
    expect(parseOffboardArguments(['--slug', 'fake-leaving', '--wallet-settled-by-owner', 'synthetic-ref'])).toMatchObject({
      walletSettledByOwner: 'synthetic-ref',
    });
    expect(() => parseOffboardArguments(['--slug', 'fake-leaving', '--status', '--apply', '--end-date', END_DATE])).toThrow(/read-only/);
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
