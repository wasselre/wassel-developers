import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ fetch: vi.fn(), rpc: vi.fn(), registered: vi.fn() }));
vi.mock('../whatsappConnection', async () => {
  const actual = await vi.importActual<typeof import('../whatsappConnection')>('../whatsappConnection');
  return {
    ...actual,
    gatewayTransport: () => ({ url: 'https://gateway-fixture.invalid', headers: { 'X-Api-Key': 'fixture-only' } }),
    registeredSessions: f.registered,
  };
});
vi.mock('../serviceClient', () => ({ makeServiceClient: () => ({ rpc: f.rpc }) }));

import {
  createSession, getSessionStatus, listDevices, parseWahaRestriction, readRestrictions, sendMessage, WahaError,
} from '../waha';

const NOW = 1_700_000_000_000;
const later = String(NOW / 1000 + 3600);
const until = new Date(NOW + 3600_000).toISOString();

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv('APP_WHATSAPP_TENANT', '');
  vi.stubGlobal('fetch', f.fetch);
  f.registered.mockResolvedValue([]);
  f.rpc.mockImplementation(async (name: string) => ({
    data: name === 'app_whatsapp_line_restriction_observe', error: null,
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('tenant naming at the gateway boundary', () => {
  it('creates only an own-prefixed session', async () => {
    vi.stubEnv('APP_WHATSAPP_TENANT', 'mine');
    vi.stubEnv('APP_ORIGIN', 'https://app.invalid');
    vi.stubEnv('APP_WHATSAPP_WEBHOOK_BYPASS', 'b'.repeat(32));
    f.fetch.mockResolvedValue(Response.json({}));
    await createSession('app_mine_sales', 'https://app.invalid/api/webhook/waha', 'h'.repeat(64));
    expect(JSON.parse(String(f.fetch.mock.calls[0]?.[1]?.body)).name).toBe('app_mine_sales');

    f.fetch.mockClear();
    await expect(createSession('app_other_x', 'https://app.invalid/api/webhook/waha', 'h'.repeat(64)))
      .rejects.toMatchObject({ code: 'TENANT_SESSION_REQUIRED' });
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it('filters the relay result to own or registry-approved legacy names', async () => {
    vi.stubEnv('APP_WHATSAPP_TENANT', 'mine');
    f.registered.mockResolvedValue(['app_sales', 'app_rep_ahmed']);
    f.fetch.mockResolvedValue(Response.json([
      { name: 'app_mine_sales', status: 'WORKING' },
      { name: 'app_sales', status: 'WORKING' },
      { name: 'app_rep_ahmed', status: 'WORKING' },
      { name: 'app_other_x', status: 'WORKING' },
    ]));
    expect((await listDevices()).map((device) => device.id))
      .toEqual(['app_mine_sales', 'app_sales', 'app_rep_ahmed']);
  });
});

describe('WhatsApp restriction readings', () => {
  it('parses timelock expiry in epoch seconds', () => {
    expect(parseWahaRestriction({ reachoutTimelock: { isActive: true, timeEnforcementEnds: later } }, NOW))
      .toEqual({ kind: 'timelock', until });
  });

  it('gives an active timelock priority over capping and parses warnings', () => {
    expect(parseWahaRestriction({
      reachoutTimelock: { isActive: true, timeEnforcementEnds: later },
      messageCapping: { cappingStatus: 'CAPPED', cycleEnd: later },
    }, NOW).kind).toBe('timelock');
    expect(parseWahaRestriction({ messageCapping: { cappingStatus: 'CAPPED', cycleEnd: later } }, NOW))
      .toEqual({ kind: 'capped', until });
    expect(parseWahaRestriction({ messageCapping: { cappingStatus: 'FIRST_WARNING', cycleEnd: later } }, NOW))
      .toEqual({ kind: 'capping_warning', until });
  });

  it('clears expired or inactive readings', () => {
    const expired = String(NOW / 1000 - 1);
    expect(parseWahaRestriction({ reachoutTimelock: { isActive: true, timeEnforcementEnds: expired } }, NOW))
      .toEqual({ kind: null, until: null });
    expect(parseWahaRestriction({ reachoutTimelock: { isActive: false }, messageCapping: { cappingStatus: 'NONE' } }, NOW))
      .toEqual({ kind: null, until: null });
  });

  it('probes me and records the reading without changing the line status', async () => {
    f.fetch.mockResolvedValue(Response.json({ reachoutTimelock: { isActive: true, timeEnforcementEnds: later }, messageCapping: null }));
    await expect(readRestrictions('app_mine_sales')).resolves.toEqual({ kind: 'timelock', until });
    expect(f.fetch).toHaveBeenCalledWith('https://gateway-fixture.invalid/api/app_mine_sales/me', expect.anything());
    expect(f.rpc).toHaveBeenCalledWith('app_whatsapp_line_restriction_observe', {
      p_session: 'app_mine_sales', p_kind: 'timelock', p_until: until,
    });
  });

  it('does not clear a stored reading when me omits both fields', async () => {
    f.fetch.mockResolvedValue(Response.json({ id: '966500000001@c.us' }));
    await readRestrictions('app_mine_sales');
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('reads restrictions only when the status caller asks for the probe', async () => {
    f.fetch.mockResolvedValueOnce(Response.json({ name: 'app_sales', status: 'WORKING' }))
      .mockResolvedValueOnce(Response.json({ messageCapping: { cappingStatus: 'SECOND_WARNING', cycleEnd: later } }));
    await expect(getSessionStatus('app_sales', undefined, true)).resolves.toMatchObject({ status: 'WORKING' });
    expect(f.fetch).toHaveBeenCalledTimes(2);
    expect(f.rpc).toHaveBeenCalledWith('app_whatsapp_line_restriction_observe', {
      p_session: 'app_sales', p_kind: 'capping_warning', p_until: until,
    });
  });
});

describe('new-contact send refusal', () => {
  const input = { deviceId: 'app_sales', phone: '+966500000001', body: 'Hello' };

  it('refuses before contacting the gateway', async () => {
    f.rpc.mockImplementation(async (name: string) => ({ data: name === 'app_whatsapp_new_contact_send_blocked', error: null }));
    const error = await sendMessage(input).catch((err: unknown) => err) as WahaError;
    expect(error).toBeInstanceOf(WahaError);
    expect(error.status).toBe(409);
    expect(error.body).toMatchObject({ code: 'NEW_CONTACT_SEND_BLOCKED', chatId: '966500000001@c.us' });
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it('sends when the database says this is an existing customer reply', async () => {
    f.fetch.mockResolvedValue(Response.json({ id: 'true_966500000001@c.us_3EB0' }));
    await expect(sendMessage(input)).resolves.toMatchObject({ status: 'sent' });
    expect(f.rpc).toHaveBeenCalledWith('app_whatsapp_new_contact_send_blocked', {
      p_session: 'app_sales', p_chat_wid: '966500000001@c.us',
    });
    expect(f.fetch).toHaveBeenCalledOnce();
  });

  it('refuses, without contacting the gateway, when the restriction state cannot be read', async () => {
    f.rpc.mockResolvedValue({ data: null, error: { message: 'database down' } });
    const error = await sendMessage(input).catch((err: unknown) => err) as { status?: number };
    expect(error.status).toBe(503);
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it('says until when a restricted line is restricted', async () => {
    f.rpc.mockImplementation(async (name: string) => ({
      data: name === 'app_whatsapp_new_contact_send_blocked' ? true
        : name === 'app_whatsapp_new_contact_send_restriction' ? { restricted_until: '2026-11-13T09:00:00Z' } : null,
      error: null,
    }));
    const error = await sendMessage(input).catch((err: unknown) => err) as WahaError;
    expect(error.status).toBe(409);
    expect(error.body).toMatchObject({ code: 'NEW_CONTACT_SEND_BLOCKED', restricted_until: '2026-11-13T09:00:00Z' });
  });
});
