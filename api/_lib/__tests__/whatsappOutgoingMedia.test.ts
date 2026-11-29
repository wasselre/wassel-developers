import { beforeEach, describe, expect, it, vi } from 'vitest';

// chat_messages in memory, for the send path's own record of an outgoing file.
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ rows: new Map<string, Record<string, unknown>>() }));
vi.mock('../supabaseServer', () => ({
  getServiceSupabase: () => ({
    from: () => {
      let run = (): { data?: unknown; error: null } => ({ data: [], error: null });
      const q = {
        select: () => q,
        upsert: (row: Row) => {
          run = () => { db.rows.set(row.id as string, row); return { data: [{ id: row.id }], error: null }; };
          return q;
        },
        then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, ko),
      };
      return q;
    },
  }),
}));
import { outgoingMedia } from '../whatsappMediaFacts';
import { cloudMediaKind } from '../whatsappCloud/send';
import { recordOutboundMessage } from '../whatsappSendAuth';

describe('what an outgoing file message is', () => {
  it('reads a picture, video or audio note from the stored ref', () => {
    expect(outgoingMedia('wt_waha-outbound/3f2a9c1e.png')).toEqual({ kind: 'image', mime: 'image/png' });
    expect(outgoingMedia('wt_waha-outbound/3f2a9c1e.JPG')).toEqual({ kind: 'image', mime: 'image/jpeg' });
    expect(outgoingMedia('https://storage.example/object/sign/a/clip.mp4?token=abc')).toEqual({ kind: 'video', mime: 'video/mp4' });
    expect(outgoingMedia('wt_waha-outbound/note.ogg')).toEqual({ kind: 'audio', mime: 'audio/ogg' });
  });

  it('falls back to the file name, and keeps documents as documents', () => {
    expect(outgoingMedia('wt_waha-outbound/3f2a9c1e.bin', 'site photo.jpeg')).toEqual({ kind: 'image', mime: 'image/jpeg' });
    expect(outgoingMedia('wt_waha-outbound/3f2a9c1e.pdf', 'الملف التعريفي.pdf')).toEqual({ kind: 'document', mime: 'application/pdf' });
    expect(outgoingMedia('wt_waha-outbound/3f2a9c1e.webp')).toEqual({ kind: 'document', mime: null });
    expect(outgoingMedia('wt_waha-outbound/no-extension')).toEqual({ kind: 'document', mime: null });
  });

  it('agrees with the type an official line sends to Meta', () => {
    for (const ext of ['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', '3gp', 'mov', 'aac', 'amr', 'mp3', 'm4a', 'ogg', 'opus', 'wav', 'pdf', 'docx', 'xlsx', 'zip']) {
      expect(outgoingMedia(`wt_waha-outbound/file.${ext}`).kind, ext).toBe(cloudMediaKind(undefined, `file.${ext}`));
    }
  });
});

describe('the chat record of a picture sent from the composer', () => {
  beforeEach(() => db.rows.clear());

  it('is a picture with its type, not a document', async () => {
    await recordOutboundMessage({
      chatWid: '962780280900@c.us', deviceId: 'app_official', mediaFileId: 'wt_waha-outbound/3f2a9c1e.png',
      mediaFileName: 'wassel-test-image.png', mediaCaption: 'Wassel TEST: file test',
      reference: 'composer-1', messageWid: 'wamid.TEST1', outcome: 'accepted', sendSource: 'composer',
    });
    expect(db.rows.get('wamid.TEST1')).toMatchObject({ kind: 'image', media_mime: 'image/png', media_file_id: 'wt_waha-outbound/3f2a9c1e.png' });
  });

  it('still records a brochure as a document, and text as text', async () => {
    await recordOutboundMessage({
      chatWid: '962780280900@c.us', deviceId: 'app_official', mediaFileId: 'wt_waha-outbound/9b1c.pdf',
      mediaFileName: 'brochure.pdf', reference: 'composer-2', messageWid: 'wamid.TEST2', outcome: 'accepted',
    });
    await recordOutboundMessage({ chatWid: '962780280900@c.us', deviceId: 'app_official', body: 'hi', reference: 'composer-3', messageWid: 'wamid.TEST3', outcome: 'accepted' });
    expect(db.rows.get('wamid.TEST2')).toMatchObject({ kind: 'document', media_mime: 'application/pdf' });
    expect(db.rows.get('wamid.TEST3')).toMatchObject({ kind: 'text', media_mime: null });
  });
});
