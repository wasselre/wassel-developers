/** session.status reaches the line's state from the signed webhook, and never fails it. */
import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  rpc: vi.fn(async (_name: string, _args: Record<string, unknown>) => ({ data: true, error: null as { message: string } | null })),
  dlq: vi.fn(async (_row: Record<string, unknown>) => ({ error: null })),
  registered: vi.fn(),
  upsert: vi.fn(async () => ({ isNew: true })),
  bump: vi.fn(async () => undefined),
}));
vi.mock('../chatIngest', () => ({ upsertChatMessage: f.upsert, bumpConversationRecord: f.bump, applyAck: vi.fn(), attachAdResolution: vi.fn(), uuidV5FromWidSync: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('../whatsappConnection', async () => {
  const actual = await vi.importActual<typeof import('../whatsappConnection')>('../whatsappConnection');
  return { ...actual, assertInboundEnabled: () => undefined, requireRegisteredSession: f.registered };
});
vi.mock('../supabaseServer', () => ({
  getServiceSupabase: () => {
    const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: null, error: null }), insert: f.dlq };
    return { from: () => chain, rpc: f.rpc };
  },
}));
vi.mock('../activityLogger', () => ({ logWebhookReceipt: vi.fn() }));
vi.mock('../leadPortals', () => ({ wakeWorker: vi.fn() }));
vi.mock('../waha', () => ({ resolveWahaCounterpartyPhone: () => '+966500000001', resolveLidToPhone: vi.fn(), extractAdReferral: () => null, mirrorWahaHostedMedia: vi.fn(), recoverWahaText: () => ({ text: 'Synthetic', field: 'body' }), getGroupSubject: vi.fn() }));

import { handleWahaWebhook } from '../../webhook/waha';

const SECRET = 'fixture-secret';
const AT = 1793403674187;
let next = 0;
const statusEvent = (status: unknown, over: Record<string, unknown> = {}) => {
  next += 1;
  return { id: `evt_${next}`, event: 'session.status', session: 'app_sales', timestamp: AT, payload: { name: 'app_sales', status, statuses: [{ status, timestamp: AT }] }, ...over };
};
const post = (event: unknown, signature?: string) => {
  const body = JSON.stringify(event);
  return handleWahaWebhook(new Request('https://app.invalid/api/webhook/waha', { method: 'POST', body, headers: { 'x-webhook-hmac': signature ?? createHmac('sha512', SECRET).update(body).digest('hex') } }));
};
const observed = () => f.rpc.mock.calls.filter(([name]) => name === 'app_whatsapp_line_observe').map(([, args]) => args);

describe('session.status reaches the line state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.WAHA_WEBHOOK_SECRET = SECRET;
    f.registered.mockResolvedValue({ expected_phone: '+966500000001' });
    f.rpc.mockResolvedValue({ data: true, error: null });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it('reports a drop the moment it arrives, with the time it happened', async () => {
    expect((await post(statusEvent('FAILED'))).status).toBe(200);
    expect(observed()).toEqual([{ p_session: 'app_sales', p_status: 'FAILED', p_source: 'webhook', p_at: new Date(AT).toISOString(), p_detail: null }]);
  });
  it('passes the FAILED reason detail through unchanged', async () => {
    const data = { reason: { event: 'TemporaryBan', Code: 402, Expire: '120000000000' } };
    await post(statusEvent('FAILED', { payload: { name: 'app_sales', status: 'FAILED', data } }));
    expect(observed()).toEqual([{ p_session: 'app_sales', p_status: 'FAILED', p_source: 'webhook', p_at: new Date(AT).toISOString(), p_detail: data }]);
  });
  it('reports WORKING too: that is what ends an outage after a re-link', async () => {
    await post(statusEvent('WORKING'));
    expect(observed()[0]?.p_status).toBe('WORKING');
  });
  it('reports a retried delivery of the same event once', async () => {
    const event = statusEvent('STOPPED');
    await post(event);
    await post(event);
    expect(observed()).toHaveLength(1);
  });
  it('ignores an event with no status', async () => {
    expect((await post(statusEvent(undefined))).status).toBe(200);
    expect(observed()).toHaveLength(0);
  });
  it('never fails the webhook: a failed report goes to the dead-letter queue and WAHA gets its 200', async () => {
    f.rpc.mockResolvedValue({ data: null, error: { message: 'database down' } } as never);
    expect((await post(statusEvent('FAILED'))).status).toBe(200);
    expect(f.dlq).toHaveBeenCalledOnce();
    expect(f.dlq.mock.calls[0]![0]).toMatchObject({ event_type: 'waha:session.status', device_wid: 'app_sales' });
  });
  it('survives a client that throws', async () => {
    f.rpc.mockRejectedValue(new Error('socket hang up'));
    expect((await post(statusEvent('FAILED'))).status).toBe(200);
  });
  it('changes nothing on a bad signature', async () => {
    expect((await post(statusEvent('FAILED'), 'nope')).status).toBe(401);
    expect(observed()).toHaveLength(0);
  });
  it('changes nothing for a session that is not approved', async () => {
    f.registered.mockRejectedValue(new Error('registry down'));
    expect((await post(statusEvent('FAILED'))).status).toBe(503);
    expect(observed()).toHaveLength(0);
  });
});

describe('a message proves its line is up', () => {
  const message = (id: string, session: string, timestamp: number | null = AT) => ({
    event: 'message.any', id, session, timestamp,
    payload: { id: `false_966500000001@c.us_${id}`, from: '966500000001@c.us', fromMe: false, body: 'Synthetic' },
  });
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.WAHA_WEBHOOK_SECRET = SECRET;
    f.registered.mockResolvedValue({ expected_phone: '+966500000001' });
    f.rpc.mockResolvedValue({ data: true, error: null });
  });

  it('heals a line whose WORKING event was lost, by the message\'s own time', async () => {
    expect((await post(message('m1', 'app_heartbeat_a'))).status).toBe(200);
    expect(observed()).toEqual([{ p_session: 'app_heartbeat_a', p_status: 'WORKING', p_source: 'message', p_at: new Date(AT).toISOString(), p_detail: null }]);
  });
  it('reports once a minute per line, not per message', async () => {
    await post(message('m2', 'app_heartbeat_b'));
    await post(message('m3', 'app_heartbeat_b'));
    expect(observed()).toHaveLength(1);
  });
  it('says nothing when the event has no time to order it by', async () => {
    await post(message('m4', 'app_heartbeat_c', null));
    expect(observed()).toHaveLength(0);
  });
  it('does not take a heartbeat from a message that failed to store', async () => {
    f.upsert.mockRejectedValueOnce(new Error('Synthetic DB interruption'));
    expect((await post(message('m5', 'app_heartbeat_d'))).status).toBe(503);
    expect(observed()).toHaveLength(0);
  });
});
