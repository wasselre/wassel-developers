import { beforeEach, describe, it, expect, vi } from 'vitest';
import { createHmac } from 'node:crypto';

const fixture = vi.hoisted(() => ({ upsert: vi.fn(), registered: vi.fn(), resolveLid: vi.fn() }));
vi.mock('../chatIngest', () => ({ upsertChatMessage: fixture.upsert, bumpConversationRecord: vi.fn(), applyAck: vi.fn(), attachAdResolution: vi.fn(), uuidV5FromWidSync: (wid: string) => `uuid:${wid}` }));
vi.mock('../whatsappConnection', async () => { const actual = await vi.importActual<typeof import('../whatsappConnection')>('../whatsappConnection'); return { ...actual, assertInboundEnabled: () => {}, requireRegisteredSession: fixture.registered }; });
vi.mock('../supabaseServer', () => ({ getServiceSupabase: () => { const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: null, error: null }), insert: async () => ({ error: null }) }; return { from: () => chain }; } }));
vi.mock('../activityLogger', () => ({ logWebhookReceipt: vi.fn() }));
vi.mock('../leadPortals', () => ({ wakeWorker: vi.fn() }));
// A group gives the counterparty resolver nothing: `from` is the group.
vi.mock('../waha', () => ({ resolveWahaCounterpartyPhone: () => null, resolveLidToPhone: fixture.resolveLid, extractAdReferral: () => null, mirrorWahaHostedMedia: vi.fn(), recoverWahaText: () => null, getGroupSubject: vi.fn() }));
import { handleWahaWebhook } from '../../webhook/waha';

const GROUP = '120363000000000001@g.us';
const TARGET = `false_${GROUP}_3AC000000000000000_100000000000001@lid`;

function reaction(id: string, payload: Record<string, unknown>) {
  const body = JSON.stringify({ event: 'message.reaction', id, session: 'alkhoyool_sales', payload: { from: GROUP, timestamp: 1792256893, ...payload } });
  return new Request('https://alkhoyool-os-wassel1.vercel.app/api/webhook/waha', { method: 'POST', body, headers: { 'x-webhook-hmac': createHmac('sha512', 'fixture-secret').update(body).digest('hex') } });
}

describe('WAHA group reactions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.WAHA_WEBHOOK_SECRET = 'fixture-secret';
    fixture.registered.mockResolvedValue({ expected_phone: '+966500000001' });
    fixture.upsert.mockResolvedValue({ isNew: true });
    fixture.resolveLid.mockResolvedValue(null);
  });

  it('stores a member reaction in the group chat with the reactor phone from SenderAlt', async () => {
    const res = await handleWahaWebhook(reaction('r1', { fromMe: false, participant: '200000000000002@lid', _data: { Info: { Sender: '200000000000002@lid', SenderAlt: '966500000002@s.whatsapp.net' } }, reaction: { text: '👍', messageId: TARGET } }));
    expect(res.status).toBe(200);
    expect(fixture.upsert).toHaveBeenCalledWith(expect.objectContaining({
      id: `reaction_${TARGET}_966500000002`, chat_wid: GROUP, conversation_record_id: `uuid:${GROUP}`,
      flow: 'in', kind: 'reaction', body: '👍', from_phone: '+966500000002', to_phone: null,
    }));
  });

  it('resolves a LID-only reactor through the LID map', async () => {
    fixture.resolveLid.mockResolvedValue('+966500000003');
    await handleWahaWebhook(reaction('r2', { fromMe: false, participant: '300000000000003@lid', reaction: { text: '❤️', messageId: TARGET } }));
    expect(fixture.resolveLid).toHaveBeenCalledWith('alkhoyool_sales', '300000000000003@lid');
    expect(fixture.upsert).toHaveBeenCalledWith(expect.objectContaining({ id: `reaction_${TARGET}_966500000003`, chat_wid: GROUP, from_phone: '+966500000003' }));
  });

  it('keeps an unresolved reactor\'s reaction, keyed by their own id, instead of dropping it', async () => {
    await handleWahaWebhook(reaction('r3', { fromMe: false, participant: '400000000000004@lid', reaction: { text: '😂', messageId: TARGET } }));
    expect(fixture.upsert).toHaveBeenCalledWith(expect.objectContaining({ id: `reaction_${TARGET}_400000000000004@lid`, chat_wid: GROUP, from_phone: null }));
  });

  it('stores our own group reaction as outbound with no phone', async () => {
    await handleWahaWebhook(reaction('r4', { fromMe: true, participant: '966500000001@c.us', reaction: { text: '🙏', messageId: TARGET } }));
    expect(fixture.resolveLid).not.toHaveBeenCalled();
    expect(fixture.upsert).toHaveBeenCalledWith(expect.objectContaining({ id: `reaction_${TARGET}_me`, chat_wid: GROUP, flow: 'out', from_phone: null, to_phone: null }));
  });
});
