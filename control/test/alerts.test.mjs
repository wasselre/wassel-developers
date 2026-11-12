// Unit checks for the pure control alert rules. Synthetic readings only; no I/O or providers.
import { describe, expect, it } from 'vitest';
import { evaluate, fleetWide } from '../supabase/functions/_shared/alerts.mjs';

const NOW = new Date('2026-11-12T12:00:00Z');
const OPTIONS = { slug: 'synthetic-one', now: NOW };
const HEALTHY = {
  ok: true, monitorOk: true, public: { down: false }, blocked: 0,
  whatsapp: { byState: { WORKING: 1 }, downSince: [] },
  wallet: { balance: 50, daysLeft: 5 }, disk: { usedPct: 50 },
  roles: { failed: 0 }, backup: { lastOk: true, lastAt: '2026-11-12T01:00:00Z' },
  restores: { open: 0, oldestRequestedAt: null },
};

const byRule = (reading, options = {}) => Object.fromEntries(
  evaluate(reading, { ...OPTIONS, ...options }).map((result) => [result.rule, result]),
);

describe('company alert rules', () => {
  const cases = [
    ['monitor_unreachable', 'today', { ...HEALTHY, monitorOk: false, monitorError: 'monitor_unavailable' }],
    ['company_down', 'today', { ...HEALTHY, public: { down: true } }],
    ['line_down', 'today', { ...HEALTHY, whatsapp: { downSince: ['2026-11-12T11:29:59Z'] } }],
    ['backup_failed', 'today', { ...HEALTHY, backup: { lastOk: false } }],
    ['wallet_empty', 'today', { ...HEALTHY, wallet: { daysLeft: 0 } }],
    ['restore_waiting', 'today', { ...HEALTHY, restores: { open: 2, oldestRequestedAt: '2026-11-12T10:00:00Z' } }],
    ['role_check_failed', 'urgent', { ...HEALTHY, roles: { failed: 1 } }],
    ['blocked_items', 'weekly', { ...HEALTHY, blocked: 1 }],
    ['disk_high', 'weekly', { ...HEALTHY, disk: { usedPct: 80 } }],
  ];

  it.each(cases)('%s raises at %s and resolves', (rule, level, reading, options = {}) => {
    const raised = byRule(reading, options)[rule];
    expect(raised).toMatchObject({ rule, level, ok: false, detail: { slug: OPTIONS.slug } });
    expect(byRule(HEALTHY)[rule]).toMatchObject({ rule, level, ok: true });
  });

  it('does not infer company_down from monitor or provider status', () => {
    expect(byRule({ ...HEALTHY, ok: false, status: 'DEGRADED' }).company_down.ok).toBe(true);
    expect(byRule({ ...HEALTHY, monitorOk: false }).company_down.ok).toBe(true);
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

  it('returns all nine company rules, with release state handled at fleet level', () => {
    expect(evaluate({}, OPTIONS).map((result) => result.rule)).toEqual([
      'monitor_unreachable', 'company_down', 'line_down', 'backup_failed',
      'wallet_empty', 'restore_waiting', 'role_check_failed', 'blocked_items', 'disk_high',
    ]);
  });

  it('includes the waiting count and oldest request in restore_waiting detail', () => {
    const oldestRequestedAt = '2026-11-12T10:00:00Z';
    expect(byRule({ ...HEALTHY, restores: { open: 1, oldestRequestedAt } }).restore_waiting)
      .toMatchObject({ ok: false, detail: { open: 1, oldestRequestedAt } });
    expect(byRule({ ...HEALTHY, restores: { open: 0, oldestRequestedAt: null } }).restore_waiting.ok).toBe(true);
  });
});

describe('fleet-wide alert', () => {
  const down = { public: { down: true } };

  it('raises only when at least one active company exists and every active company is publicly down', () => {
    expect(fleetWide([])).toEqual({ rule: 'all_down', level: 'urgent', ok: true });
    expect(fleetWide([down])).toEqual({ rule: 'all_down', level: 'urgent', ok: false });
    expect(fleetWide([down, { ...down, monitorOk: true }])).toEqual({ rule: 'all_down', level: 'urgent', ok: false });
    expect(fleetWide([down, HEALTHY])).toEqual({ rule: 'all_down', level: 'urgent', ok: true });
    expect(fleetWide([{ ...down, active: false }])).toEqual({ rule: 'all_down', level: 'urgent', ok: true });
    expect(fleetWide([{ ...down, active: false }, HEALTHY])).toEqual({ rule: 'all_down', level: 'urgent', ok: true });
  });

  it('does not treat an unknown or unreachable monitor as publicly down', () => {
    expect(fleetWide([down, {}]).ok).toBe(true);
    expect(fleetWide([{ monitorOk: false, ok: false }]).ok).toBe(true);
  });
});
