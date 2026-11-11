import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ observe: vi.fn(), service: vi.fn() }));
vi.mock('../isolation', () => ({ isolatedHandler: (handler: unknown) => handler }));
vi.mock('../auth', () => ({
  jsonOk: (body: unknown, status = 200) => Response.json(body, { status }),
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
}));
vi.mock('../serviceClient', () => ({ makeServiceClient: f.service }));
vi.mock('../whatsappLine', () => ({ observeLine: f.observe }));

import handler from '../../whatsapp/line-probe';

const key = 'synthetic-line-service-key';
const event = { event_id: 'probe-event-1', session: 'app_sales', status: 'WORKING', at: '2026-11-12T00:00:00.000Z', detail: { reason: { event: 'LoggedOut' } } };

function request(body: Record<string, unknown>, timestamp = Math.floor(Date.now() / 1000).toString(), signature?: string): Request {
  const raw = JSON.stringify(body);
  const signed = signature ?? createHmac('sha256', key).update(`${timestamp}.${raw}`).digest('hex');
  return new Request('https://app.example.test/api/whatsapp/line-probe', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-wassel-timestamp': timestamp, 'x-wassel-signature': signed }, body: raw,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('APP_WHATSAPP_LINE_SERVICE_KEY', key);
  f.service.mockReturnValue({ synthetic: 'service' });
  f.observe.mockResolvedValue(true);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('company line probe', () => {
  it('refuses a bad signature before observing', async () => {
    const response = await handler(request(event, undefined, '0'.repeat(64)));
    expect(response.status).toBe(401);
    expect(f.observe).not.toHaveBeenCalled();
  });

  it('refuses a stale signature', async () => {
    const stale = (Math.floor(Date.now() / 1000) - 301).toString();
    const response = await handler(request(event, stale));
    expect(response.status).toBe(401);
    expect(f.observe).not.toHaveBeenCalled();
  });

  it('observes through the control-plane source with its time and detail', async () => {
    const response = await handler(request(event));
    expect(response.status).toBe(200);
    expect(f.observe).toHaveBeenCalledWith({ synthetic: 'service' }, 'app_sales', 'WORKING', 'probe', event.at, event.detail);
    expect(f.service).toHaveBeenCalledWith('api:whatsapp-line-probe');
  });

  it('acknowledges a replayed event id without observing it again', async () => {
    const first = await handler(request({ ...event, event_id: 'probe-replay' }));
    const replay = await handler(request({ ...event, event_id: 'probe-replay', status: 'FAILED' }));
    expect(first.status).toBe(200);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ ok: true, replayed: true });
    expect(f.observe).toHaveBeenCalledOnce();
  });

  it('leaves a failed observation retryable', async () => {
    f.observe.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const failed = await handler(request({ ...event, event_id: 'probe-retry' }));
    const retry = await handler(request({ ...event, event_id: 'probe-retry' }));
    expect(failed.status).toBe(503);
    expect(retry.status).toBe(200);
    expect(f.observe).toHaveBeenCalledTimes(2);
  });
});
