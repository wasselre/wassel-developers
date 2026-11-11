import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllEnvs());

// A line is approved by this company's registry, not by a committed list: the egress
// guard must ask it, and any doubt must keep the request from leaving.
const registry = vi.hoisted(() => ({ lookup: vi.fn(), select: vi.fn(), available: true }));
vi.mock('../serviceClient', () => ({
  makeServiceClient: () => (registry.available ? { from: () => ({ select: () => ({
    eq: () => ({ maybeSingle: registry.lookup, order: registry.select }),
  }) }) } : null),
}));

import { permitsWhatsAppLine } from '../networkIsolation';
import { lineApproved, registeredSessions } from '../whatsappConnection';

const url = (path: string) => new URL(`https://gateway.invalid/waha/api${path}`);
const approved = { data: { expected_phone: '+966500000009', pairing_enabled: true, paired_phone: null, inbound_enabled: false }, error: null };

describe('WhatsApp lines come from the registry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('APP_WHATSAPP_TENANT', '');
    registry.available = true;
    registry.lookup.mockResolvedValue({ data: null, error: null });
  });

  it('lets a registered line reach its routes, and no line outside the registry', async () => {
    const lines = new Set(['app_rep_ahmed']);
    const ask = async (session: string) => lines.has(session);
    for (const [method, path] of [['GET', '/sessions/app_rep_ahmed'], ['POST', '/app_rep_ahmed/auth/request-code'], ['GET', '/files/app_rep_ahmed/a.jpeg']]) {
      expect(await permitsWhatsAppLine(url(path!), method!, ask), path).toBe(true);
    }
    for (const [method, path] of [['GET', '/sessions/app_other'], ['POST', '/app_other/auth/request-code'], ['GET', '/files/app_other/a.jpeg'], ['GET', '/app_other/lids/1%40lid']]) {
      expect(await permitsWhatsAppLine(url(path!), method!, ask), path).toBe(false);
    }
  });

  it('never asks about a route the capability does not allow', async () => {
    const ask = vi.fn(async () => true);
    expect(await permitsWhatsAppLine(url('/sessions/app_rep_ahmed/logout'), 'POST', ask)).toBe(false);
    expect(await permitsWhatsAppLine(new URL('https://foreign.invalid/waha/api/sessions/app_rep_ahmed'), 'GET', ask)).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });

  it('allows routes that name no line without a registry read', async () => {
    const ask = vi.fn(async () => false);
    expect(await permitsWhatsAppLine(url('/sessions'), 'GET', ask)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it('approves a line the moment the registry opens it: refusals are not remembered', async () => {
    expect(await lineApproved('app_new_line')).toBe(false);
    registry.lookup.mockResolvedValue(approved);
    expect(await lineApproved('app_new_line')).toBe(true);
  });

  it('remembers an approval only briefly, and does not read the registry for each call within it', async () => {
    registry.lookup.mockResolvedValue(approved);
    expect(await lineApproved('app_cached_line')).toBe(true);
    const reads = registry.lookup.mock.calls.length;
    expect(await lineApproved('app_cached_line')).toBe(true);
    expect(registry.lookup.mock.calls.length).toBe(reads);
    vi.useFakeTimers({ now: Date.now() + 61_000 });
    try {
      registry.lookup.mockResolvedValue({ data: null, error: null });
      expect(await lineApproved('app_cached_line')).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('refuses, loudly, when the registry cannot answer', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    registry.lookup.mockResolvedValue({ data: null, error: { message: 'database down' } });
    expect(await lineApproved('app_unknown')).toBe(false);
    registry.available = false;
    expect(await lineApproved('app_unknown')).toBe(false);
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });

  it('refuses a line registered but not opened for pairing', async () => {
    registry.lookup.mockResolvedValue({ data: { ...approved.data, pairing_enabled: false }, error: null });
    expect(await lineApproved('app_draft_line')).toBe(false);
  });

  it('lists the registry\'s lines, dropping anything that is not a line of this application', async () => {
    registry.select.mockResolvedValue({ data: [{ session_name: 'app_sales' }, { session_name: 'app_rep_ahmed' }, { session_name: 'Not_valid' }], error: null });
    await expect(registeredSessions()).resolves.toEqual(['app_sales', 'app_rep_ahmed']);
    registry.select.mockResolvedValue({ data: null, error: { message: 'database down' } });
    await expect(registeredSessions()).rejects.toThrow('registry is unavailable');
  });

  it('refuses another tenant before the registry, while legacy app_sales remains eligible', async () => {
    vi.stubEnv('APP_WHATSAPP_TENANT', 'mine');
    const ask = vi.fn(async (session: string) => session === 'app_mine_sales' || session === 'app_sales');
    expect(await permitsWhatsAppLine(url('/sessions/app_mine_sales'), 'GET', ask)).toBe(true);
    expect(await permitsWhatsAppLine(url('/sessions/app_sales'), 'GET', ask)).toBe(true);
    expect(await permitsWhatsAppLine(url('/sessions/app_other_x'), 'GET', ask)).toBe(false);
    expect(ask).not.toHaveBeenCalledWith('app_other_x');
  });

  it('fails closed when the tenant setting is malformed', async () => {
    vi.stubEnv('APP_WHATSAPP_TENANT', 'INVALID');
    const ask = vi.fn(async () => true);
    expect(await permitsWhatsAppLine(url('/sessions/app_sales'), 'GET', ask)).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });
});
