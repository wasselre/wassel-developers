import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cloudAccountId, cloudPhoneNumberId, GRAPH_VERSION, permitsWhatsAppCloud, whatsappCloudCapability as cloud, whatsappCloudPathEnabled, type CloudBinding } from './whatsappCloud';

beforeEach(() => { vi.stubEnv('APP_PROJECT_REF', 'fakeverifywhatsap001'); });

const off: CloudBinding = {
  application: 'wassel-developers', graphVersion: GRAPH_VERSION, inboundEnabled: false, sendingEnabled: false,
  templateSendingEnabled: false, mediaEnabled: false, templateManagementEnabled: false, flowsEnabled: false, broadcastsEnabled: false,
  signupEnabled: false, coexistenceEnabled: false, usageMeteringEnabled: true, walletMetaBillingEnabled: false,
};
const on: CloudBinding = { ...off, inboundEnabled: true, sendingEnabled: true, templateSendingEnabled: true, mediaEnabled: true, templateManagementEnabled: true, flowsEnabled: true, broadcastsEnabled: true };
const WABA_ID = '1444133197851144';
const url = (s: string) => new URL(s);
const PHONE_ID = '1417581324770534';

describe('the shipped switches', () => {
  it('keeps the original test connection on and the new capabilities at their reviewed defaults', () => {
    expect(cloud).toMatchObject({ ...on, signupEnabled: true, application: cloud.application, graphVersion: GRAPH_VERSION });
    expect(cloud).toMatchObject({ signupEnabled: true, coexistenceEnabled: false, usageMeteringEnabled: true, walletMetaBillingEnabled: false });
    for (const path of ['/api/whatsapp/cloud-send', '/api/whatsapp/cloud-media', '/api/whatsapp/cloud-templates', '/api/whatsapp/cloud-flow', '/api/whatsapp/cloud-tick']) {
      expect(whatsappCloudPathEnabled(path)).toBe(true);
    }
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-signup')).toBe(true);
    expect(whatsappCloudPathEnabled('/api/webhook/whatsapp-cloud')).toBe(true);
    expect(whatsappCloudPathEnabled('/api/webhook/waha')).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/${PHONE_ID}/messages`), 'POST')).toBe(true);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/me/accounts`), 'GET')).toBe(false);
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

  it('opens each later part with its own switch', () => {
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-send', { ...off, sendingEnabled: true })).toBe(true);
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-read', { ...off, inboundEnabled: true })).toBe(false);
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-media', { ...off, mediaEnabled: true })).toBe(true);
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-templates', { ...off, templateSendingEnabled: true })).toBe(true);
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-flow', { ...off, flowsEnabled: true })).toBe(false);
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-flow', { ...off, flowsEnabled: true, sendingEnabled: true })).toBe(true);
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-tick', { ...off, broadcastsEnabled: true })).toBe(true);
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-tick', { ...off, sendingEnabled: true })).toBe(false);
  });

  it('opens sign-up, subscription and registration only with both sign-up switches', () => {
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-signup', off)).toBe(false);
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-signup', { ...off, signupEnabled: true }, false)).toBe(false);
    expect(whatsappCloudPathEnabled('/api/whatsapp/cloud-signup', { ...off, signupEnabled: true }, true)).toBe(true);
    const subscription = `https://graph.facebook.com/${GRAPH_VERSION}/${WABA_ID}/subscribed_apps`;
    const registration = `https://graph.facebook.com/${GRAPH_VERSION}/${PHONE_ID}/register`;
    expect(permitsWhatsAppCloud(url(subscription), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(registration), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(subscription), 'POST', { ...off, signupEnabled: true })).toBe(true);
    expect(permitsWhatsAppCloud(url(registration), 'POST', { ...off, signupEnabled: true })).toBe(true);
  });

  it('stays closed for another application or a malformed version', () => {
    expect(whatsappCloudPathEnabled('/api/webhook/whatsapp-cloud', { ...on, application: 'other' })).toBe(false);
    expect(whatsappCloudPathEnabled('/api/webhook/whatsapp-cloud', { ...on, graphVersion: 'latest' })).toBe(false);
  });
});

describe('permitsWhatsAppCloud', () => {
  it('allows a send only to a number\'s messages edge, without a query', () => {
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/${PHONE_ID}/messages`), 'POST', on)).toBe(true);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/${PHONE_ID}/messages?x=1`), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/v25.0/${PHONE_ID}/messages`), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/${PHONE_ID}/register`), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/me/messages`), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://evil.example/${GRAPH_VERSION}/${PHONE_ID}/messages`), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://user:pw@graph.facebook.com/${GRAPH_VERSION}/${PHONE_ID}/messages`), 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/${PHONE_ID}/messages`), 'POST', { ...on, sendingEnabled: false })).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/${PHONE_ID}/messages`), 'DELETE', on)).toBe(false);
  });

  it('allows reading a number\'s fields and a received file, nothing else', () => {
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/${PHONE_ID}?fields=display_phone_number,verified_name`), 'GET', { ...off, sendingEnabled: true })).toBe(true);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/880011`), 'GET', { ...off, mediaEnabled: true })).toBe(true);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/880011`), 'GET', { ...off, inboundEnabled: true })).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/${PHONE_ID}?fields=access_token&debug=all`), 'GET', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/${PHONE_ID}/message_templates`), 'GET', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/me?fields=id`), 'GET', on)).toBe(false);
  });

  it("allows an account's templates only while template management is on", () => {
    const list = url(`https://graph.facebook.com/${GRAPH_VERSION}/${WABA_ID}/message_templates?fields=id,name,status&limit=100&after=QVFIUm`);
    expect(permitsWhatsAppCloud(list, 'GET', { ...off, templateManagementEnabled: true })).toBe(true);
    expect(permitsWhatsAppCloud(list, 'GET', { ...off, templateSendingEnabled: true })).toBe(true);
    expect(permitsWhatsAppCloud(list, 'GET', { ...off, sendingEnabled: true })).toBe(false);
    const create = url(`https://graph.facebook.com/${GRAPH_VERSION}/${WABA_ID}/message_templates`);
    expect(permitsWhatsAppCloud(create, 'POST', { ...off, templateManagementEnabled: true })).toBe(true);
    expect(permitsWhatsAppCloud(create, 'POST', { ...off, templateSendingEnabled: true, sendingEnabled: true })).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/${WABA_ID}/message_templates?name=visit_reminder&hsm_id=123456`), 'DELETE', on)).toBe(true);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/${WABA_ID}/message_templates?name=x&access_token=y`), 'DELETE', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/${WABA_ID}/message_templates?fields=id&fields=name`), 'GET', on)).toBe(false);
    expect(permitsWhatsAppCloud(url(`https://graph.facebook.com/${GRAPH_VERSION}/${WABA_ID}/phone_numbers`), 'GET', on)).toBe(false);
    expect(cloudAccountId(create, on)).toBe(WABA_ID);
  });

  it("downloads a received file from Meta's file host only while media is on", () => {
    const file = url('https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1&ext=2&hash=abc');
    expect(permitsWhatsAppCloud(file, 'GET', { ...off, mediaEnabled: true })).toBe(true);
    expect(permitsWhatsAppCloud(file, 'GET', { ...off, inboundEnabled: true })).toBe(false);
    expect(permitsWhatsAppCloud(file, 'POST', on)).toBe(false);
    expect(permitsWhatsAppCloud(url('https://lookaside.fbsbx.com/other/'), 'GET', on)).toBe(false);
  });

  it('names the number a send is for', () => {
    expect(cloudPhoneNumberId(url(`https://graph.facebook.com/${GRAPH_VERSION}/${PHONE_ID}/messages`), on)).toBe(PHONE_ID);
    expect(cloudPhoneNumberId(url(`https://graph.facebook.com/${GRAPH_VERSION}/${PHONE_ID}`), on)).toBeNull();
    expect(cloudPhoneNumberId(url(`https://graph.facebook.com/${GRAPH_VERSION}x/${PHONE_ID}/messages`), on)).toBeNull();
  });
});
