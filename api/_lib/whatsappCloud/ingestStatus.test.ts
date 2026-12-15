/** A failure receipt: Meta's reason on the message, and a flow's 131050 recorded as marketing off (polish BW-1). */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ row: null as Record<string, unknown> | null, rpc: vi.fn(), updates: [] as Array<Record<string, unknown>> }));

vi.mock('../supabaseServer.js', () => ({
  getServiceSupabase: () => ({
    rpc: f.rpc,
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: f.row, error: null }) }) }),
      update: (patch: Record<string, unknown>) => ({ eq: async () => { f.updates.push(patch); return { error: null }; } }),
    }),
  }),
}));
vi.mock('../chatIngest.js', () => ({
  applyAck: vi.fn(), attachAdResolution: vi.fn(), bumpConversationRecord: vi.fn(), upsertChatMessage: vi.fn(), uuidV5FromWidSync: vi.fn(),
}));
vi.mock('../transcription/voiceNotes.js', () => ({ queueCloudVoiceNote: vi.fn() }));

import { ingestStatus } from './ingest';
import type { CloudStatus } from './webhook';

const failed = (code: number): CloudStatus => ({
  kind: 'status', wabaId: 'w1', phoneNumberId: 'p1', messageId: 'wamid.F1', status: 'failed', at: '2026-12-15T10:00:00Z',
  recipient: '966500000001', recipientUserId: null, conversationId: null,
  errors: [{ code, title: 'refused', message: null, details: null }],
} as unknown as CloudStatus);

beforeEach(() => {
  f.rpc.mockReset().mockResolvedValue({ error: null });
  f.updates = [];
  f.row = { ack: 'sent', meta: {}, chat_wid: '966500000001@c.us', conversation_record_id: 'rec-1', send_source: 'flow' };
});

describe('a failure receipt', () => {
  it("records a flow message's late 131050 as marketing off for that chat", async () => {
    await ingestStatus(failed(131050));
    expect(f.updates[0]).toMatchObject({ ack: 'failed', meta: { send_error: { code: 131050 } } });
    expect(f.rpc).toHaveBeenCalledWith('app_whatsapp_marketing_off_flow', { p_chat_wid: '966500000001@c.us', p_chat_record_id: 'rec-1' });
  });

  it('records a template sent by hand from the chat the same way', async () => {
    f.row = { ...f.row, send_source: 'composer' };
    await ingestStatus(failed(131050));
    expect(f.rpc).toHaveBeenCalledWith('app_whatsapp_marketing_off_flow', { p_chat_wid: '966500000001@c.us', p_chat_record_id: 'rec-1' });
  });

  it('leaves a broadcast (its own trigger records it), another reason, a delivered message and a repeated failure alone', async () => {
    f.row = { ...f.row, send_source: 'broadcast' };
    await ingestStatus(failed(131050));
    f.row = { ...f.row, send_source: 'flow' };
    await ingestStatus(failed(131026));
    f.row = { ...f.row, ack: 'delivered' };
    await ingestStatus(failed(131050));
    // A repeated or late copy of a receipt already recorded as failed: the team may have restored marketing since.
    f.row = { ...f.row, ack: 'failed' };
    await ingestStatus(failed(131050));
    expect(f.rpc).not.toHaveBeenCalled();
    expect(f.updates).toHaveLength(3);
  });
});
