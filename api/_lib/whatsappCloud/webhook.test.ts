import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseWebhook, phoneDigits, subscriptionAnswer, unixToIso, verifySignature, type CloudInboundMessage, type CloudStatus } from './webhook';

const WABA = '1444133197851144';
const PHONE_ID = '1417581324770534';

function delivery(value: Record<string, unknown>, field = 'messages') {
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: WABA,
      changes: [{
        field,
        value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '15551945085', phone_number_id: PHONE_ID }, ...value },
      }],
    }],
  };
}

function onlyMessage(value: Record<string, unknown>): CloudInboundMessage {
  const { events, skipped } = parseWebhook(delivery(value));
  expect(skipped).toEqual([]);
  expect(events).toHaveLength(1);
  expect(events[0].kind).toBe('message');
  return events[0] as CloudInboundMessage;
}

describe('parseWebhook: customer messages', () => {
  it('reads a text message with the sender and their profile name', () => {
    const m = onlyMessage({
      contacts: [{ profile: { name: 'Sara' }, wa_id: '966500000001' }],
      messages: [{ from: '966500000001', id: 'wamid.A1', timestamp: '1793600000', type: 'text', text: { body: 'Is the villa still available?' } }],
    });
    expect(m).toMatchObject({
      wabaId: WABA,
      phoneNumberId: PHONE_ID,
      displayPhone: '15551945085',
      messageId: 'wamid.A1',
      from: '966500000001',
      fromPhone: '966500000001',
      userId: null,
      profileName: 'Sara',
      type: 'text',
      text: 'Is the villa still available?',
      media: null,
      referral: null,
    });
    expect(m.sentAt).toBe(new Date(1793600000 * 1000).toISOString());
  });

  it('reads a photo with its caption as the text', () => {
    const m = onlyMessage({
      messages: [{ from: '966500000001', id: 'wamid.A2', timestamp: '1793600001', type: 'image', image: { id: '880011', mime_type: 'image/jpeg', sha256: 'abc', caption: 'This one' } }],
    });
    expect(m.media).toEqual({ id: '880011', mimeType: 'image/jpeg', sha256: 'abc', caption: 'This one', filename: null, voice: false });
    expect(m.text).toBe('This one');
  });

  it('marks a voice note', () => {
    const m = onlyMessage({
      messages: [{ from: '966500000001', id: 'wamid.A3', timestamp: '1793600002', type: 'audio', audio: { id: '880012', mime_type: 'audio/ogg; codecs=opus', voice: true } }],
    });
    expect(m.media?.voice).toBe(true);
    expect(m.text).toBeNull();
  });

  it('reads a reply to an interactive button and a template button', () => {
    const interactive = onlyMessage({
      messages: [{ from: '966500000001', id: 'wamid.A4', timestamp: '1793600003', type: 'interactive', context: { from: '15551945085', id: 'wamid.OUT1' }, interactive: { type: 'button_reply', button_reply: { id: 'book_visit', title: 'Book a visit' } } }],
    });
    expect(interactive.reply).toEqual({ kind: 'button_reply', id: 'book_visit', title: 'Book a visit' });
    expect(interactive.text).toBe('Book a visit');
    expect(interactive.contextMessageId).toBe('wamid.OUT1');

    const template = onlyMessage({
      messages: [{ from: '966500000001', id: 'wamid.A5', timestamp: '1793600004', type: 'button', button: { text: 'Yes', payload: 'confirm' } }],
    });
    expect(template.reply).toEqual({ kind: 'button', id: 'confirm', title: 'Yes' });
  });

  it('reads a list choice, a reaction and a location', () => {
    expect(onlyMessage({
      messages: [{ from: '966500000001', id: 'wamid.A6', timestamp: '1', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'north', title: 'North Riyadh', description: 'x' } } }],
    }).reply).toEqual({ kind: 'list_reply', id: 'north', title: 'North Riyadh' });
    expect(onlyMessage({
      messages: [{ from: '966500000001', id: 'wamid.A7', timestamp: '1', type: 'reaction', reaction: { message_id: 'wamid.OUT2', emoji: '👍' } }],
    }).reaction).toEqual({ messageId: 'wamid.OUT2', emoji: '👍' });
    const location = onlyMessage({
      messages: [{ from: '966500000001', id: 'wamid.A8', timestamp: '1', type: 'location', location: { latitude: 24.7, longitude: 46.6, name: 'Office' } }],
    });
    expect(location.location).toEqual({ latitude: 24.7, longitude: 46.6, name: 'Office', address: null });
    expect(location.text).toBe('Office');
  });

  it('keeps the ad details of a message that came from a Click-to-WhatsApp ad', () => {
    const m = onlyMessage({
      messages: [{
        from: '966500000001', id: 'wamid.A9', timestamp: '1', type: 'text', text: { body: 'Hi' },
        referral: { source_url: 'https://fb.me/x', source_id: '120200001', source_type: 'ad', headline: 'Villas', body: 'Ready now', media_type: 'image', ctwa_clid: 'ARAbc' },
      }],
    });
    expect(m.referral).toEqual({ sourceUrl: 'https://fb.me/x', sourceId: '120200001', sourceType: 'ad', headline: 'Villas', body: 'Ready now', mediaType: 'image', ctwaClid: 'ARAbc' });
  });

  it('treats a sender without a phone number as a business-scoped user', () => {
    const m = onlyMessage({
      contacts: [{ profile: { name: 'Nora' }, wa_id: 'SA.13491208655302741918', user_id: 'SA.13491208655302741918' }],
      messages: [{ from: 'SA.13491208655302741918', id: 'wamid.B1', timestamp: '1', type: 'text', text: { body: 'Hello' } }],
    });
    expect(m.fromPhone).toBeNull();
    expect(m.userId).toBe('SA.13491208655302741918');
    expect(m.profileName).toBe('Nora');
  });

  it('keeps the business-scoped id Meta sends next to a visible phone number', () => {
    const m = onlyMessage({
      contacts: [{ profile: { name: 'Sara' }, wa_id: '966500000001', user_id: 'SA.555' }],
      messages: [{ from: '966500000001', id: 'wamid.B2', timestamp: '1', type: 'text', text: { body: 'Hello' } }],
    });
    expect(m.fromPhone).toBe('966500000001');
    expect(m.userId).toBe('SA.555');
  });

  it('records an unsupported message with its error instead of dropping it', () => {
    const m = onlyMessage({
      messages: [{ from: '966500000001', id: 'wamid.B3', timestamp: '1', type: 'unsupported', errors: [{ code: 131051, title: 'Message type unknown', message: 'Message type unknown', error_data: { details: 'Message type is currently not supported.' } }] }],
    });
    expect(m.type).toBe('unsupported');
    expect(m.errors).toEqual([{ code: 131051, title: 'Message type unknown', message: 'Message type unknown', details: 'Message type is currently not supported.' }]);
  });
});

describe('parseWebhook: statuses and other fields', () => {
  it('reads a delivery receipt with its pricing', () => {
    const { events } = parseWebhook(delivery({
      statuses: [{ id: 'wamid.OUT1', status: 'delivered', timestamp: '1793600100', recipient_id: '966500000001', conversation: { id: 'conv1', origin: { type: 'service' } }, pricing: { billable: false, pricing_model: 'PMP', category: 'service' } }],
    }));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'status', messageId: 'wamid.OUT1', status: 'delivered', recipient: '966500000001',
      conversationId: 'conv1', billable: false, pricingModel: 'PMP', pricingCategory: 'service', errors: [],
    } satisfies Partial<CloudStatus>);
  });

  it('keeps the reason a sent message failed', () => {
    const { events } = parseWebhook(delivery({
      statuses: [{ id: 'wamid.OUT3', status: 'failed', timestamp: '1', recipient_id: '966500000001', errors: [{ code: 131047, title: 'Re-engagement message', error_data: { details: 'More than 24 hours have passed.' } }] }],
    }));
    expect((events[0] as CloudStatus).errors[0]).toMatchObject({ code: 131047, details: 'More than 24 hours have passed.' });
  });

  it('passes other fields through and reports account errors', () => {
    const template = parseWebhook(delivery({ event: 'APPROVED', message_template_name: 'visit_reminder' }, 'message_template_status_update'));
    expect(template.events[0]).toMatchObject({ kind: 'change', field: 'message_template_status_update', wabaId: WABA });
    const account = parseWebhook(delivery({ errors: [{ code: 131042, title: 'Business eligibility payment issue' }] }));
    expect(account.events[0]).toMatchObject({ kind: 'error', phoneNumberId: PHONE_ID, errors: [{ code: 131042 }] });
  });

  it('skips what it cannot read and keeps the rest of the delivery', () => {
    const body = delivery({ messages: [{ type: 'text' }, { from: '966500000001', id: 'wamid.C1', timestamp: '1', type: 'text', text: { body: 'ok' } }] });
    const { events, skipped } = parseWebhook(body);
    expect(events).toHaveLength(1);
    expect(skipped).toEqual([`entry ${WABA}: message without id or sender`]);
    expect(parseWebhook(null).skipped).toEqual(['not a WhatsApp Business Account webhook']);
    expect(parseWebhook({ object: 'page', entry: [] }).events).toEqual([]);
    expect(parseWebhook({ object: 'whatsapp_business_account', entry: [{ changes: [] }] }).skipped).toEqual(['entry without an account id']);
  });
});

describe('helpers', () => {
  it('reads Unix seconds and phone digits', () => {
    expect(unixToIso('0')).toBeNull();
    expect(unixToIso('abc')).toBeNull();
    expect(unixToIso(1)).toBe('1970-01-01T00:00:01.000Z');
    expect(phoneDigits('966500000001')).toBe('966500000001');
    expect(phoneDigits('SA.123')).toBeNull();
    expect(phoneDigits('0500000001')).toBeNull();
  });
});

describe('verifySignature', () => {
  const secret = 'test-app-secret';
  const raw = '{"object":"whatsapp_business_account","entry":[{"id":"1","changes":[]}],"note":"\\u0648\\u0635\\u0644"}';
  const bytes = new TextEncoder().encode(raw);
  const header = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;

  it('accepts Meta\'s signature of the raw body', async () => {
    expect(await verifySignature(bytes, header, secret)).toBe(true);
    expect(await verifySignature(bytes, header.toUpperCase().replace('SHA256=', 'sha256='), secret)).toBe(true);
  });

  it('refuses a wrong secret, a changed body or a bad header', async () => {
    expect(await verifySignature(bytes, header, 'other-secret')).toBe(false);
    const reserialized = new TextEncoder().encode(JSON.stringify(JSON.parse(raw)));
    expect(await verifySignature(reserialized, header, secret)).toBe(false);
    expect(await verifySignature(bytes, null, secret)).toBe(false);
    expect(await verifySignature(bytes, 'sha1=abc', secret)).toBe(false);
    expect(await verifySignature(bytes, header, undefined)).toBe(false);
  });
});

describe('subscriptionAnswer', () => {
  const params = (query: string) => new URLSearchParams(query);

  it('echoes the challenge only for our verify token', () => {
    expect(subscriptionAnswer(params('hub.mode=subscribe&hub.verify_token=tok&hub.challenge=123'), 'tok')).toEqual({ status: 200, body: '123' });
    expect(subscriptionAnswer(params('hub.mode=subscribe&hub.verify_token=bad&hub.challenge=123'), 'tok')).toEqual({ status: 403 });
    expect(subscriptionAnswer(params('hub.mode=unsubscribe&hub.verify_token=tok&hub.challenge=123'), 'tok')).toEqual({ status: 403 });
    expect(subscriptionAnswer(params('hub.mode=subscribe&hub.verify_token=tok'), 'tok')).toEqual({ status: 403 });
    expect(subscriptionAnswer(params('hub.mode=subscribe&hub.verify_token=&hub.challenge=1'), undefined)).toEqual({ status: 403 });
  });
});
