// Unit checks for the pure control alert rules. Synthetic readings only; no I/O or providers.
import { describe, expect, it } from 'vitest';
import { evaluate, fleetWide } from '../supabase/functions/_shared/alerts.mjs';

const NOW = new Date('2026-11-12T12:00:00Z');
const OPTIONS = { slug: 'synthetic-one', now: NOW };
const HEALTHY = {
  ok: true, status: 'ACTIVE_HEALTHY', blocked: 0,
  whatsapp: { byState: { WORKING: 1 }, downSince: [] },
  wallet: { balance: 50, daysLeft: 5 }, disk: { usedPct: 50 },
  roles: { failed: 0 }, backup: { lastOk: true, lastAt: '2026-11-12T01:00:00Z' },
};

const byRule = (reading, options = {}) => Object.fromEntries(
  evaluate(reading, { ...OPTIONS, ...options }).map((result) => [result.rule, result]),
);

describe('company alert rules', () => {
  const cases = [
    ['company_down', 'today', { ...HEALTHY, ok: false }],
    ['line_down', 'today', { ...HEALTHY, whatsapp: { downSince: ['2026-11-12T11:29:59Z'] } }],
    ['release_stopped', 'today', HEALTHY, { releaseStopped: true }],
    ['backup_failed', 'today', { ...HEALTHY, backup: { lastOk: false } }],
    ['wallet_empty', 'today', { ...HEALTHY, wallet: { daysLeft: 0 } }],
    ['role_check_failed', 'urgent', { ...HEALTHY, roles: { failed: 1 } }],
    ['blocked_items', 'weekly', { ...HEALTHY, blocked: 1 }],
    ['disk_high', 'weekly', { ...HEALTHY, disk: { usedPct: 80 } }],
  ];

  it.each(cases)('%s raises at %s and resolves', (rule, level, reading, options = {}) => {
    const raised = byRule(reading, options)[rule];
    expect(raised).toMatchObject({ rule, level, ok: false, detail: { slug: OPTIONS.slug } });
    expect(byRule(HEALTHY)[rule]).toMatchObject({ rule, level, ok: true });
  });

  it('company_down also raises when Supabase is not ACTIVE_HEALTHY', () => {
    expect(byRule({ ...HEALTHY, status: 'DEGRADED' }).company_down.ok).toBe(false);
    expect(byRule({ ...HEALTHY, status: 'ACTIVE_HEALTHY' }).company_down.ok).toBe(true);
  });

  it('line_down requires strictly more than thirty minutes', () => {
    const at = (time) => ({ ...HEALTHY, whatsapp: { downSince: [time] } });
    expect(byRule(at('2026-11-12T11:30:00Z')).line_down.ok).toBe(true);
    expect(byRule(at('2026-11-12T11:29:59Z')).line_down.ok).toBe(false);
  });

  it('missing or unknown data never raises any rule', () => {
    for (const reading of [
      {},
      { ok: true },
      { status: null, blocked: null, whatsapp: {}, wallet: { daysLeft: null }, disk: {}, roles: {}, backup: {} },
      { whatsapp: { downSince: ['not-a-date'] }, wallet: { daysLeft: Number.NaN }, disk: { usedPct: Number.NaN } },
    ]) {
      expect(evaluate(reading, OPTIONS).every((result) => result.ok)).toBe(true);
    }
  });

  it('returns all eight company rules', () => {
    expect(evaluate({}, OPTIONS).map((result) => result.rule)).toEqual([
      'company_down', 'line_down', 'release_stopped', 'backup_failed',
      'wallet_empty', 'role_check_failed', 'blocked_items', 'disk_high',
    ]);
  });
});

describe('fleet-wide alert', () => {
  const down = { ok: false, status: 'DEGRADED' };

  it('raises only when at least one active company exists and every active company is down', () => {
    expect(fleetWide([])).toEqual({ rule: 'all_down', level: 'urgent', ok: true });
    expect(fleetWide([down])).toEqual({ rule: 'all_down', level: 'urgent', ok: false });
    expect(fleetWide([down, { ...down, status: 'ACTIVE_HEALTHY' }])).toEqual({ rule: 'all_down', level: 'urgent', ok: false });
    expect(fleetWide([down, HEALTHY])).toEqual({ rule: 'all_down', level: 'urgent', ok: true });
    expect(fleetWide([{ ...down, active: false }])).toEqual({ rule: 'all_down', level: 'urgent', ok: true });
    expect(fleetWide([{ ...down, active: false }, HEALTHY])).toEqual({ rule: 'all_down', level: 'urgent', ok: true });
  });

  it('does not treat an unknown company reading as down', () => {
    expect(fleetWide([down, {}]).ok).toBe(true);
  });
});
