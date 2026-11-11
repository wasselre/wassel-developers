import { beforeEach, describe, expect, it, vi } from 'vitest';

// The machine-only monitor maps database refusals without exposing their details, and its
// successful payload carries operational counts and states rather than people or contact facts.
const f = vi.hoisted(() => ({ rpc: vi.fn(), available: true }));
vi.mock('./isolation.js', () => ({ isolatedHandler: (handler: unknown) => handler }));
vi.mock('./serviceClient.js', () => ({
  makeServiceClient: () => (f.available ? { rpc: f.rpc } : null),
}));

import handler from '../fleet/monitor';

const call = (token?: string, method = 'GET') => handler(new Request('https://app.example.test/api/fleet/monitor', {
  method,
  headers: token === undefined ? undefined : { Authorization: `Bearer ${token}` },
}));

beforeEach(() => {
  f.rpc.mockReset();
  f.available = true;
});

describe('GET /api/fleet/monitor', () => {
  it('rejects a missing bearer token without calling the database', async () => {
    const response = await call();
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'unauthorized' });
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('maps SQLSTATE 28000 to the same refusal for a wrong token', async () => {
    f.rpc.mockResolvedValue({ data: null, error: { code: '28000', message: 'private database detail' } });
    const response = await call('wrong');
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'unauthorized' });
    expect(f.rpc).toHaveBeenCalledWith('fleet_monitor', { p_token: 'wrong' });
  });

  it('maps every other database error to 503 without detail', async () => {
    f.rpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'private database detail' } });
    const response = await call('tok');
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'unavailable' });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('answers the summary with no-store and no contact or personal-name fields', async () => {
    const summary = {
      ok: true,
      version: 'synthetic-release-sha',
      pendingMigrations: null,
      blocked: 2,
      jobs: [],
      whatsapp: { byState: { WORKING: 2, STOPPED: 1 }, downSince: ['2026-11-11T01:02:03+00:00'] },
      ai: { spentToday: 12.5, spentMonth: 40, monthCeiling: 300, trippedBreakers: 1 },
      wallet: { balance: 40, daysLeft: 8 },
      disk: { bytes: 12345678, usedPct: null },
      roles: null,
      backup: null,
    };
    f.rpc.mockResolvedValue({ data: summary, error: null });
    const response = await call('tok');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual(summary);
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toMatch(/@/);
    expect(serialized).not.toMatch(/\+966/);
    expect(serialized).not.toMatch(/\d{9,}/);
    expect(serialized).not.toMatch(/"(?:name|email|phone)"\s*:/i);
  });

  it('allows GET only', async () => {
    const response = await call('tok', 'POST');
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET');
    expect(f.rpc).not.toHaveBeenCalled();
  });
});
