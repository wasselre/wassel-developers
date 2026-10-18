import { beforeEach, describe, expect, it, vi } from 'vitest';

// chat_messages in memory, answering the queries the two writers make: the
// send path's record and the webhook's merge of WhatsApp's echo.
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ rows: new Map<string, Record<string, unknown>>() }));
vi.mock('../supabaseServer', () => ({
  getServiceSupabase: () => ({
    from: () => {
      // JSON drops undefined keys, so PostgREST never receives them.
      const sent = (row: Row) => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined));
      const where: ((r: Row) => boolean)[] = [];
      const matching = () => [...db.rows.values()].filter((r) => where.every((w) => w(r)));
      let run = (): { data?: unknown; error: null } => ({ data: matching(), error: null });
      const q = {
        select: () => q,
        eq: (column: string, value: unknown) => { where.push((r) => r[column] === value); return q; },
        like: (column: string, pattern: string) => { where.push((r) => String(r[column]).endsWith(pattern.slice(1))); return q; },
        limit: () => q,
        maybeSingle: async () => ({ data: matching()[0] ?? null, error: null }),
        update: (patch: Row) => {
          run = () => { for (const r of matching()) Object.assign(r, sent(patch)); return { error: null }; };
          return q;
        },
        upsert: (row: Row, opts: { ignoreDuplicates?: boolean }) => {
          run = () => {
            const held = db.rows.get(row.id as string);
            if (held && opts.ignoreDuplicates) return { data: [], error: null };
            db.rows.set(row.id as string, held ? { ...held, ...sent(row) } : { send_source: null, meta: {}, ...sent(row) });
            return { data: [{ id: row.id }], error: null };
          };
          return q;
        },
        then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, ko),
      };
      return q;
    },
  }),
}));
import { applyAck, upsertChatMessage, uuidV5FromWidSync, type ChatMessageRow } from '../chatIngest';
import { recordOutboundMessage } from '../whatsappSendAuth';

const chatWid = '966500000001@c.us';
const wid = `true_${chatWid}_3EB0C1`;
// WhatsApp's echo of a brochure from the composer, as the webhook stores it.
const echo = (overrides: Partial<ChatMessageRow> = {}): ChatMessageRow => ({
  id: wid, chat_wid: chatWid, conversation_record_id: uuidV5FromWidSync(chatWid), device_id: 'alkhoyool_sales',
  flow: 'out', kind: 'document', subtype: null, body: null, from_phone: null, to_phone: '+966500000001',
  ack: 'sent', date: '2026-10-18T09:00:00.000Z', media_file_id: 'wf_alkhoyool_sales/3EB0C1.pdf',
  media_mime: 'application/pdf', media_size: 5_205_732, media_caption: null, reference: null, quoted: null,
  meta: { media_filename: 'الملف التعريفي.pdf' },
  ...overrides,
});
// The send path's record of the same message: the upload ref and the rep's file name.
const record = (overrides: Partial<Parameters<typeof recordOutboundMessage>[0]> = {}) => recordOutboundMessage({
  chatWid, deviceId: 'alkhoyool_sales', mediaFileId: 'wt_waha-outbound/3f2a9c1e.pdf', mediaFileName: 'الملف التعريفي.pdf',
  reference: 'composer-1', messageWid: wid, outcome: 'accepted', sendSource: 'composer',
  ...overrides,
});
const stored = () => db.rows.get(wid);

describe("the send record and WhatsApp's echo of a document", () => {
  beforeEach(() => db.rows.clear());

  it('keeps the file, type, size and time the echo stored when it lands first', async () => {
    await upsertChatMessage(echo());
    await record();
    expect(stored()).toMatchObject({
      kind: 'document', media_file_id: 'wf_alkhoyool_sales/3EB0C1.pdf', media_mime: 'application/pdf',
      media_size: 5_205_732, date: '2026-10-18T09:00:00.000Z', ack: 'sent',
      reference: 'composer-1', send_source: 'composer', meta: { media_filename: 'الملف التعريفي.pdf' },
    });
  });

  it('ends with the same row in either order', async () => {
    await upsertChatMessage(echo());
    await record();
    const echoFirst = structuredClone(stored());
    db.rows.clear();
    await record();
    await upsertChatMessage(echo());
    expect(echoFirst).toEqual(stored());
  });

  it('leaves a photo a photo, and a delivered tick delivered', async () => {
    await upsertChatMessage(echo({
      kind: 'image', media_mime: 'image/jpeg', media_file_id: 'wf_alkhoyool_sales/3EB0C1.jpeg', media_size: 182_204, meta: undefined,
    }));
    await applyAck(wid, 'delivered');
    await record({ mediaFileId: 'wt_waha-outbound/5c4d.jpg', mediaFileName: 'IMG_2041.jpg' });
    expect(stored()).toMatchObject({
      kind: 'image', media_file_id: 'wf_alkhoyool_sales/3EB0C1.jpeg', media_size: 182_204, ack: 'delivered',
      reference: 'composer-1', meta: { media_filename: 'IMG_2041.jpg' },
    });
  });

  it("names the file when WhatsApp's copy has no name, and moves a pending tick to sent", async () => {
    await upsertChatMessage(echo({ ack: 'pending', meta: undefined }));
    await record();
    expect(stored()).toMatchObject({ ack: 'sent', meta: { media_filename: 'الملف التعريفي.pdf' } });
  });

  it('still records a send WhatsApp has not echoed', async () => {
    await record();
    expect(stored()).toMatchObject({
      kind: 'document', media_file_id: 'wt_waha-outbound/3f2a9c1e.pdf', media_size: null, ack: 'sent',
      reference: 'composer-1', send_source: 'composer', meta: { media_filename: 'الملف التعريفي.pdf' },
    });
  });
});
