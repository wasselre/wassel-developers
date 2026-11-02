import { describe, expect, it } from 'vitest';
import { cloudPhoneNumberId, permitsWhatsAppCloud, whatsappCloudCapability as cloud, whatsappCloudPathEnabled, type CloudBinding } from './whatsappCloud';

const off: CloudBinding = { application: 'wassel-developers', graphVersion: 'v26.0', inboundEnabled: false, sendingEnabled: false, templateSendingEnabled: false, mediaEnabled: false };
const on: CloudBinding = { ...off, inboundEnabled: true, sendingEnabled: true, templateSendingEnabled: true, mediaEnabled: true };
const url = (s: string) => new URL(s);
const PHONE_ID = '1417581324770534';

describe('the shipped switches', () => {
  it('keep every part off until a reviewed change', () => {
    expect(cloud).toMatchObject({ inboundEnabled: false, sendingEnabled: false, templateSendingEnabled: false, mediaEnabled: false });
    expect(whatsappCloudPathEnabled('/api/webhook/whatsapp-cloud')).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${cloud.graphVersion}/${PHONE_ID}/messages`), 'POST')).toBe(false);
  });
});

describe('whatsappCloudPathEnabled', () => {
  it('opens the webhook with inbound and the line check with either part', () => {
    expect(whatsappCloudPathEnabled('/api/webhook/whatsapp-cloud', { ...off, inboundEnabled: true })).toBe(true);
    expect(whatsappCloudPathEnabled('/api/webhook/whatsapp-cloud', { ...off, sendingEnabled: true })).toBe(false);
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-line', { ...off, sendingEnabled: true })).toBe(true);
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-line', off)).toBe(false);
    expect(whatsappCloudPathEnabled('/api/webhook/waha', on)).toBe(false);
  });

  it('stays closed for another application or a malformed version', () => {
    expect(whatsappCloudPathEnabled('/api/webhook/whatsapp-cloud', { ...on, application: 'other' })).toBe(false);
    expect(whatsappCloudPathEnabled('/api/webhook/whatsapp-cloud', { ...on, graphVersion: 'latest' })).toBe(false);
  });
});

describe('permitsWhatsAppCloud', () => {
  it('allows a send only to a number\'s messages edge, without a query', () => {
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/v26.0/${PHONE_ID}/messages`), 'POST', on)).toBe(true);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/v26.0/${PHONE_ID}/messages?x=1`), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/v25.0/${PHONE_ID}/messages`), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/v26.0/${PHONE_ID}/register`), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/v26.0/me/messages`), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://evil.example/v26.0/${PHONE_ID}/messages`), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://user:pw@graph.facebook.com/v26.0/${PHONE_ID}/messages`), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/v26.0/${PHONE_ID}/messages`), 'POST', { ...on, sendingEnabled: false })).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/v26.0/${PHONE_ID}/messages`), 'DELETE', on)).toBe(false);
  });

  it('allows reading a number\'s fields and a received file, nothing else', () => {
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/v26.0/${PHONE_ID}?fields=display_phone_number,verified_name`), 'GET', { ...off, sendingEnabled: true })).toBe(true);
    expect(permitsWhatsAppCloud(url('https://graph.facebook.com/v26.0/880011'), 'GET', { ...off, mediaEnabled: true })).toBe(true);
    expect(permitsWhatsAppCloud(url('https://graph.facebook.com/v26.0/880011'), 'GET', { ...off, inboundEnabled: true })).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/v26.0/${PHONE_ID}?fields=access_token&debug=all`), 'GET', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/v26.0/${PHONE_ID}/message_templates`), 'GET', on)).toBe(false);
    expect(permitsWhatsAppCloud(url('https://graph.facebook.com/v26.0/me?fields=id'), 'GET', on)).toBe(false);
  });

  it('names the number a send is for', () => {
    expect(cloudPhoneNumberId(url(`https://graph.facebook.com/v26.0/${PHONE_ID}/messages`), on)).toBe(PHONE_ID);
    expect(cloudPhoneNumberId(url(`https://graph.facebook.com/v26.0/${PHONE_ID}`), on)).toBeNull();
    expect(cloudPhoneNumberId(url(`https://graph.facebook.com/v26.0x/${PHONE_ID}/messages`), on)).toBeNull();
  });
});
