import { describe, expect, it } from 'vitest';
import { cloudChatWid, inboundRow } from './ingest';
import { parseWebhook } from './webhook';

const documented = {
  object: 'whatsapp_business_account',
  entry: [{
    id: '1444133197851144',
    changes: [{
      field: 'messages',
      value: {
        messaging_product: 'whatsapp',
        metadata: { display_phone_number: '15551945085', phone_number_id: '1417581324770534' },
        contacts: [{ profile: { name: 'Sheena Nelson', username: 'realsheenanelson' }, user_id: 'US.13491208655302741918', parent_user_id: 'US.ENT.11815799212886844830' }],
        messages: [{
          from_user_id: 'US.13491208655302741918',
          from_parent_user_id: 'US.ENT.11815799212886844830',
          id: 'wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQzQTRBNjU5OUFFRTAzODEwMTQ0RgA=',
          timestamp: '1749416383',
          type: 'text',
          text: { body: 'Does it come in another color?' },
        }],
      },
    }],
  }],
};

describe('business-scoped user conversations', () => {
  it('accepts Meta’s documented payload without from or wa_id', () => {
    const { events, skipped } = parseWebhook(documented);
    expect(skipped).toEqual([]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'message', from: null, fromPhone: null, userId: 'US.13491208655302741918',
      profileName: 'Sheena Nelson', text: 'Does it come in another color?',
    });
    const message = events[0];
    if (message?.kind !== 'message') throw new Error('message missing');
    const wid = cloudChatWid(message.fromPhone, message.userId);
    expect(wid).toBe('bsuid:US.13491208655302741918');
    const row = inboundRow(message, { deviceId: 'app_official', internal: false }, wid!, '2026-11-11T00:00:00.000Z', null);
    expect(row).toMatchObject({ chat_wid: wid, from_phone: null, meta: { provider: 'meta_cloud', bsuid: message.userId } });
  });

  it('keeps visible-phone threads unchanged and refuses malformed hidden identities', () => {
    expect(cloudChatWid('966500000001', 'US.13491208655302741918')).toBe('966500000001@c.us');
    expect(cloudChatWid(null, 'not-a-user')).toBeNull();
    expect(cloudChatWid(null, null)).toBeNull();
  });
});
