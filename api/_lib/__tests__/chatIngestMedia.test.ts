import { beforeEach, describe, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({ existing: null as Record<string, unknown> | null, updates: [] as Record<string, unknown>[] }));
vi.mock('../supabaseServer', () => ({
  getServiceSupabase: () => ({
    from: () => {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        like: () => chain,
        limit: async () => ({ data: [], error: null }),
        maybeSingle: async () => ({ data: db.existing, error: null }),
        update: (patch: Record<string, unknown>) => { db.updates.push(patch); return { eq: async () => ({ error: null }) }; },
        upsert: async () => ({ error: null }),
      };
      return chain;
    },
  }),
}));
import { upsertChatMessage, type ChatMessageRow } from '../chatIngest';

// WhatsApp's echo of a brochure the send path already recorded (with no name or size).
const echo = (overrides: Partial<ChatMessageRow>): ChatMessageRow => ({
  id: 'true_966500000001@c.us_3EB0F3', chat_wid: '966500000001@c.us', conversation_record_id: '00000000-0000-4000-8000-000000000001',
  device_id: 'alkhoyool_sales', flow: 'out', kind: 'document', subtype: null, body: null, from_phone: null, to_phone: '+966500000001',
  ack: 'sent', date: '2026-10-18T09:00:00.000Z', media_file_id: 'wf_alkhoyool_sales/3EB0F3.pdf', media_mime: 'application/pdf',
  media_size: 5_205_732, media_caption: null, reference: null, quoted: null, meta: { media_filename: 'الملف التعريفي.pdf' },
  ...overrides,
});

describe('merging WhatsApp echoes of a document', () => {
  beforeEach(() => { db.updates = []; db.existing = { id: 'true_966500000001@c.us_3EB0F3', ack: 'sent', meta: {} }; });

  it('adds the name and size to a document we sent', async () => {
    expect(await upsertChatMessage(echo({}))).toEqual({ isNew: false });
    expect(db.updates[0]).toMatchObject({ media_size: 5_205_732, meta: { media_filename: 'الملف التعريفي.pdf' } });
  });

  it('never replaces a name already stored, or anything else in meta', async () => {
    db.existing = { id: 'x', ack: 'sent', meta: { media_filename: 'أول اسم.pdf' } };
    await upsertChatMessage(echo({}));
    expect(db.updates[0]).not.toHaveProperty('meta');
  });

  it('leaves the meta of a client message alone', async () => {
    db.existing = { id: 'x', ack: null, meta: { ad: { ad_id: '1' } } };
    await upsertChatMessage(echo({ flow: 'in', ack: null }));
    expect(db.updates[0]).not.toHaveProperty('meta');
  });

  it('never blanks a size with an echo that carries none', async () => {
    await upsertChatMessage(echo({ media_size: null, meta: undefined }));
    expect(db.updates[0]).not.toHaveProperty('media_size');
    expect(db.updates[0]).not.toHaveProperty('meta');
  });
});
