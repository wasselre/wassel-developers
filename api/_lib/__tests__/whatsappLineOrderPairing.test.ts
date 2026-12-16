// The robot's pairing-code request creates the Wassel line's gateway session itself (7 Dec 2026): before, it failed
// with 404 "Session not found" until a person clicked "Link phone" in Settings.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  order: { state: 'linking', connection_session: 'app_line_123e4567e89b' } as Record<string, unknown> | null,
  requireRegistered: vi.fn(),
  requestPairingCode: vi.fn(),
}));

vi.mock('../serviceClient', () => ({
  makeServiceClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: f.order, error: null }) }) }) }),
  }),
}));
vi.mock('../whatsappConnection', async () => {
  const actual = await vi.importActual<typeof import('../whatsappConnection')>('../whatsappConnection');
  return {
    ...actual,
    assertPairingEnabled: () => undefined,
    approvedWebhookUrl: () => 'https://alpha.app.example.test/api/webhook/waha',
    requireRegisteredSession: f.requireRegistered,
  };
});
vi.mock('../whatsappGateway', async () => {
  const { WahaError } = await vi.importActual<typeof import('../waha')>('../waha');
  return { WahaError, getSessionStatus: vi.fn(), createSession: vi.fn(), startSession: vi.fn(), restartSession: vi.fn(), requestPairingCode: f.requestPairingCode };
});

import { ensureLineSession, lineOrderPairingCode, lineOrderState } from '../whatsappLineOrderPairing';
import { WahaError } from '../waha';

function gateway(statuses: Array<string | Error>) {
  const left = [...statuses];
  return {
    getSessionStatus: vi.fn(async () => {
      const next = left.length > 1 ? left.shift() : left[0];
      if (next instanceof Error) throw next;
      return { name: 'app_line_123e4567e89b', status: next as string, me: null, activityTs: null };
    }),
    createSession: vi.fn(async () => undefined),
    startSession: vi.fn(async () => undefined),
    restartSession: vi.fn(async () => undefined),
    sleep: vi.fn(async () => undefined),
  };
}

beforeEach(() => {
  f.order = { state: 'linking', connection_session: 'app_line_123e4567e89b' };
  f.requireRegistered.mockResolvedValue({ expected_phone: '+966551234567' });
  f.requestPairingCode.mockResolvedValue({ code: 'ABCD-EFGH' });
  vi.stubEnv('WAHA_WEBHOOK_SECRET', 'synthetic-webhook-secret');
});
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

describe('the gateway session of a Wassel line, with no "Link phone" click', () => {
  it('creates a missing session with this deployment\'s signed webhook, as the Settings button does', async () => {
    const calls = gateway([new WahaError(404, 'Session not found'), 'STARTING']);
    expect(await ensureLineSession('app_line_123e4567e89b', calls)).toBe('STARTING');
    expect(calls.createSession).toHaveBeenCalledWith('app_line_123e4567e89b', 'https://alpha.app.example.test/api/webhook/waha', 'synthetic-webhook-secret');
    expect(f.requireRegistered).toHaveBeenCalledWith('app_line_123e4567e89b', true);
  });

  it('starts a stopped session and leaves a running one alone', async () => {
    const stopped = gateway(['STOPPED', 'STARTING']);
    expect(await ensureLineSession('app_line_123e4567e89b', stopped)).toBe('STARTING');
    expect(stopped.startSession).toHaveBeenCalledTimes(1);
    expect(stopped.restartSession).not.toHaveBeenCalled();
    const running = gateway(['SCAN_QR_CODE']);
    expect(await ensureLineSession('app_line_123e4567e89b', running)).toBe('SCAN_QR_CODE');
    expect(running.createSession).not.toHaveBeenCalled();
    expect(running.startSession).not.toHaveBeenCalled();
    expect(running.restartSession).not.toHaveBeenCalled();
  });

  it('restarts a failed session (its QR timed out after a logout) instead of starting it (16 Dec 2026)', async () => {
    const failed = gateway(['FAILED', 'STARTING']);
    expect(await ensureLineSession('app_line_123e4567e89b', failed)).toBe('STARTING');
    expect(failed.restartSession).toHaveBeenCalledWith('app_line_123e4567e89b');
    expect(failed.startSession).not.toHaveBeenCalled();
  });

  it('falls back to start when the gateway refuses the restart of a failed session (4xx), and passes 5xx on', async () => {
    const refused = gateway(['FAILED', 'STARTING']);
    refused.restartSession.mockRejectedValueOnce(new WahaError(422, 'Session cannot be restarted'));
    expect(await ensureLineSession('app_line_123e4567e89b', refused)).toBe('STARTING');
    expect(refused.restartSession).toHaveBeenCalledTimes(1);
    expect(refused.startSession).toHaveBeenCalledTimes(1);
    const down = gateway(['FAILED']);
    down.restartSession.mockRejectedValueOnce(new WahaError(502, 'down'));
    await expect(ensureLineSession('app_line_123e4567e89b', down)).rejects.toMatchObject({ status: 502 });
    expect(down.startSession).not.toHaveBeenCalled();
  });

  it('gives the robot a pairing code after restarting a failed session and reaching the linking screen', async () => {
    const calls = gateway(['FAILED', 'STARTING', 'SCAN_QR_CODE']);
    expect(await lineOrderPairingCode('123e4567-e89b-42d3-a456-426614174000', calls)).toEqual({ code: 'ABCD-EFGH' });
    expect(calls.restartSession).toHaveBeenCalledTimes(1);
    expect(calls.startSession).not.toHaveBeenCalled();
    expect(f.requestPairingCode).toHaveBeenCalledWith('app_line_123e4567e89b', '+966551234567');
  });

  it('refuses to create a session without the webhook secret, and passes other gateway errors on', async () => {
    vi.stubEnv('WAHA_WEBHOOK_SECRET', '');
    await expect(ensureLineSession('app_line_123e4567e89b', gateway([new WahaError(404, 'Session not found')]))).rejects.toMatchObject({ code: 'PAIRING_NOT_CONFIGURED' });
    await expect(ensureLineSession('app_line_123e4567e89b', gateway([new WahaError(502, 'down')]))).rejects.toMatchObject({ status: 502 });
  });

  it('gives the robot a pairing code once the new session reaches the linking screen', async () => {
    const calls = gateway([new WahaError(404, 'Session not found'), 'STARTING', 'STARTING', 'SCAN_QR_CODE']);
    expect(await lineOrderPairingCode('123e4567-e89b-42d3-a456-426614174000', calls)).toEqual({ code: 'ABCD-EFGH' });
    expect(calls.createSession).toHaveBeenCalledTimes(1);
    expect(f.requestPairingCode).toHaveBeenCalledWith('app_line_123e4567e89b', '+966551234567');
  });

  it('answers "still starting" (409) instead of a code when the session is slow, so the robot asks again', async () => {
    const calls = gateway(['STARTING']);
    await expect(lineOrderPairingCode('123e4567-e89b-42d3-a456-426614174000', calls)).rejects.toMatchObject({ status: 409, code: 'GATEWAY_STARTING' });
    expect(f.requestPairingCode).not.toHaveBeenCalled();
    await expect(lineOrderPairingCode('123e4567-e89b-42d3-a456-426614174000', gateway(['WORKING']))).rejects.toMatchObject({ status: 409, code: 'LINE_ALREADY_LINKED' });
  });

  it('uses the registered session and expected phone through the existing pairing implementation', async () => {
    await expect(lineOrderPairingCode('123e4567-e89b-42d3-a456-426614174000', gateway(['SCAN_QR_CODE']))).resolves.toEqual({ code: 'ABCD-EFGH' });
    expect(f.requireRegistered).toHaveBeenCalledWith('app_line_123e4567e89b', true);
    expect(f.requestPairingCode).toHaveBeenCalledWith('app_line_123e4567e89b', '+966551234567');
  });

  it('refuses an order that is not at linking or has no connection, before touching the gateway', async () => {
    for (const order of [
      { state: 'registered', connection_session: 'app_line_123e4567e89b' },
      { state: 'linking', connection_session: null },
    ]) {
      f.order = order;
      const calls = gateway(['SCAN_QR_CODE']);
      await expect(lineOrderPairingCode('123e4567-e89b-42d3-a456-426614174000', calls)).rejects.toMatchObject({ status: 409, code: 'PAIRING_NOT_READY' });
      expect(calls.getSessionStatus).not.toHaveBeenCalled();
    }
    expect(f.requestPairingCode).not.toHaveBeenCalled();
  });

  it('does not request a code for a missing order', async () => {
    f.order = null;
    await expect(lineOrderPairingCode('123e4567-e89b-42d3-a456-426614174000', gateway(['SCAN_QR_CODE']))).rejects.toMatchObject({ status: 404, code: 'ORDER_NOT_FOUND' });
    expect(f.requestPairingCode).not.toHaveBeenCalled();
  });

  it('reads the order state for the line service', async () => {
    f.order = { state: 'live', connection_session: 'app_line_123e4567e89b' };
    expect(await lineOrderState('123e4567-e89b-42d3-a456-426614174000')).toEqual({ state: 'live' });
  });
});
