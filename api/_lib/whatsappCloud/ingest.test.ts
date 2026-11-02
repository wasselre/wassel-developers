import { describe, expect, it } from 'vitest';
import { uuidV5FromWidSync } from '../chatIngest';
import { cloudAdReferral, cloudChatWid, cloudKind, inboundRow, statusAck } from './ingest';
import type { CloudInboundMessage } from './webhook';

const base: CloudInboundMessage = {
  kind: 'message', wabaId: '1444133197851144', phoneNumberId: '1417581324770534', displayPhone: '15551945085',
  messageId: 'wamid.IN1', from: '966500000001', fromPhone: '966500000001', userId: null, profileName: 'Sara',
  sentAt: '2026-11-02T10:00:00.000Z', type: 'text', text: 'Hello', media: null, location: null, reaction: null,
  reply: null, contextMessageId: null, referral: null, errors: [],
};
const line = { deviceId: 'app_official', internal: false };

describe('cloudChatWid', () => {
  it('uses the same chat id as every other line', () => {
    expect(cloudChatWid('966500000001')).toBe('966500000001@c.us');
    expect(cloudChatWid(null)).toBeNull();
  });
});

describe('inboundRow', () => {
  it('files a text message like the gateway does, on the official line', () => {
    const row = inboundRow(base, line, '966500000001@c.us', '2026-11-02T10:00:05.000Z', null);
    expect(row).toEqual({
      id: 'wamid.IN1',
      chat_wid: '966500000001@c.us',
      conversation_record_id: uuidV5FromWidSync('966500000001@c.us'),
      device_id: 'app_official',
      flow: 'in',
      kind: 'text',
      subtype: null,
      body: 'Hello',
      from_phone: '+966500000001',
      to_phone: null,
      ack: null,
      date: '2026-11-02T10:00:00.000Z',
      media_file_id: null,
      media_mime: null,
      media_size: null,
      media_caption: null,
      reference: null,
      quoted: null,
      meta: { provider: 'meta_cloud' },
    });
  });

  it('names a received file so the inbox can fetch it, and keeps its caption', () => {
    const media = { id: '880011', mimeType: 'application/pdf', sha256: 'abc', caption: 'Plan', filename: 'plan.pdf', voice: false };
    const row = inboundRow({ ...base, type: 'document', text: 'Plan', media }, line, '966500000001@c.us', 'x', null);
    expect(row).toMatchObject({ kind: 'document', media_file_id: 'wc_880011', media_mime: 'application/pdf', media_caption: 'Plan', body: 'Plan' });
    expect(row.meta).toEqual({ provider: 'meta_cloud', cloud_media: media, media_filename: 'plan.pdf' });
  });

  it('marks replies, voice notes, places and the reply-to message', () => {
    const reply = inboundRow({ ...base, type: 'interactive', text: 'Book a visit', reply: { kind: 'button_reply', id: 'book', title: 'Book a visit' }, contextMessageId: 'wamid.OUT1' }, line, 'w@c.us', 'x', null);
    expect(reply).toMatchObject({ kind: 'text', subtype: 'button_reply', quoted: { wid: 'wamid.OUT1', body: null, kind: 'text' } });
    expect(reply.meta).toMatchObject({ reply: { kind: 'button_reply', id: 'book', title: 'Book a visit' } });
    const voice = { id: '1', mimeType: 'audio/ogg', sha256: null, caption: null, filename: null, voice: true };
    expect(cloudKind({ ...base, type: 'audio', media: voice })).toEqual({ kind: 'audio', subtype: 'voice' });
    expect(cloudKind({ ...base, type: 'location' })).toEqual({ kind: 'text', subtype: 'location' });
    expect(cloudKind({ ...base, type: 'unsupported' })).toEqual({ kind: 'text', subtype: 'unsupported' });
  });

  it('uses the time it arrived when Meta gave none, and says so', () => {
    const row = inboundRow({ ...base, sentAt: null }, line, 'w@c.us', '2026-11-02T10:00:05.000Z', null);
    expect(row.date).toBe('2026-11-02T10:00:05.000Z');
    expect(row.meta).toMatchObject({ time_from: 'received' });
  });

  it('keeps a business-scoped id beside the phone', () => {
    expect(inboundRow({ ...base, userId: 'SA.555' }, line, 'w@c.us', 'x', null).meta).toMatchObject({ bsuid: 'SA.555' });
  });
});

describe('cloudAdReferral', () => {
  it('stores an ad lead in the shape the ad reports read', () => {
    expect(cloudAdReferral({ sourceUrl: 'https://fb.me/x', sourceId: '120200001', sourceType: 'ad', headline: 'Villas', body: 'Ready', mediaType: 'image', ctwaClid: 'ARAbc' }, '2026-11-02T10:00:00.000Z')).toEqual({
      ad_id: '120200001', ctwa_clid: 'ARAbc', source_app: null, source_url: 'https://fb.me/x', source_type: 'ad', source_id: '120200001',
      conversion_source: null, ad_title: 'Villas', ad_body: 'Ready', media_type: 'image', captured_at: '2026-11-02T10:00:00.000Z',
    });
  });

  it('never names an ad for a post, and has nothing without a referral', () => {
    expect(cloudAdReferral({ sourceUrl: null, sourceId: '999', sourceType: 'post', headline: null, body: null, mediaType: null, ctwaClid: null }, 'x')?.ad_id).toBeNull();
    expect(cloudAdReferral(null, 'x')).toBeNull();
  });
});

describe('statusAck', () => {
  it('speaks the inbox\'s ack words and ignores what it does not know', () => {
    expect(['sent', 'delivered', 'read', 'failed'].map(statusAck)).toEqual(['sent', 'delivered', 'read', 'failed']);
    expect(statusAck('deleted')).toBeNull();
    expect(statusAck('warning')).toBeNull();
  });
});
