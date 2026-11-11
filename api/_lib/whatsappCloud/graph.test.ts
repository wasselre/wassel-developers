import { describe, expect, it } from 'vitest';
import {
  buttonsRequest,
  classifyGraphError,
  createTemplateRequest,
  deleteTemplateRequest,
  listRequest,
  listTemplatesRequest,
  mediaDownloadRequest,
  GraphInputError,
  markReadRequest,
  mediaInfoRequest,
  mediaRequest,
  phoneNumberInfoRequest,
  recipientDigits,
  sentMessageId,
  serviceWindowOpen,
  templateRequest,
  textRequest,
} from './graph';

const auth = { token: 'test-token', version: 'v26.0' };
const PHONE_ID = '1417581324770534';

function body(init: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init.body)) as Record<string, unknown>;
}

describe('message requests', () => {
  it('builds a text message to the number\'s messages endpoint', () => {
    const { url, init } = textRequest(auth, PHONE_ID, '+966 500-000-001', 'Hello', { replyTo: 'wamid.IN1' });
    expect(url).toBe(`https://graph.facebook.com/v26.0/${PHONE_ID}/messages`);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ Authorization: 'Bearer test-token', 'Content-Type': 'application/json' });
    expect(body(init)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '966500000001',
      context: { message_id: 'wamid.IN1' },
      type: 'text',
      text: { body: 'Hello', preview_url: false },
    });
  });

  it('uses the configured Graph version when none is given', () => {
    expect(textRequest({ token: 't' }, PHONE_ID, '966500000001', 'Hi').url).toMatch(/^https:\/\/graph\.facebook\.com\/v\d+\.\d+\//);
  });

  it('refuses a bad phone number id, recipient or empty text', () => {
    expect(() => textRequest(auth, '../me', '966500000001', 'Hi')).toThrow(GraphInputError);
    expect(() => textRequest(auth, PHONE_ID, '0500000001', 'Hi')).toThrow(GraphInputError);
    expect(() => textRequest(auth, PHONE_ID, 'not-a-recipient', 'Hi')).toThrow(GraphInputError);
    expect(body(textRequest(auth, PHONE_ID, 'US.13491208655302741918', 'Hi').init)).toMatchObject({
      recipient_type: 'individual', recipient: 'US.13491208655302741918',
    });
    expect(body(textRequest(auth, PHONE_ID, 'US.13491208655302741918', 'Hi').init)).not.toHaveProperty('to');
    expect(body(textRequest(auth, PHONE_ID, 'US.13491208655302741918', 'Hi').init)).toEqual({
      messaging_product: 'whatsapp', recipient_type: 'individual', recipient: 'US.13491208655302741918',
      type: 'text', text: { body: 'Hi', preview_url: false },
    });
    expect(() => textRequest(auth, PHONE_ID, '966500000001', '  ')).toThrow(GraphInputError);
    expect(recipientDigits('966500000001')).toBe('966500000001');
  });

  it('builds an approved template with its language and variables', () => {
    const components = [{ type: 'body', parameters: [{ type: 'text', text: 'Sara' }] }];
    const { init } = templateRequest(auth, PHONE_ID, '966500000001', { name: 'visit_reminder', language: 'ar', components });
    expect(body(init)).toMatchObject({ type: 'template', template: { name: 'visit_reminder', language: { code: 'ar' }, components } });
    expect(body(templateRequest(auth, PHONE_ID, '966500000001', { name: 'hello_world', language: 'en_US' }).init).template).toEqual({ name: 'hello_world', language: { code: 'en_US' } });
    expect(() => templateRequest(auth, PHONE_ID, '966500000001', { name: 'Bad Name', language: 'ar' })).toThrow(GraphInputError);
  });

  it('keeps captions and file names only where Meta allows them', () => {
    expect(body(mediaRequest(auth, PHONE_ID, '966500000001', 'image', { id: '880011', caption: 'Plan', filename: 'x.jpg' }).init).image).toEqual({ id: '880011', caption: 'Plan' });
    expect(body(mediaRequest(auth, PHONE_ID, '966500000001', 'audio', { id: '880012', caption: 'ignored' }).init).audio).toEqual({ id: '880012' });
    expect(body(mediaRequest(auth, PHONE_ID, '966500000001', 'document', { link: 'https://files.example/brochure.pdf', caption: 'Brochure', filename: 'brochure.pdf' }).init).document)
      .toEqual({ link: 'https://files.example/brochure.pdf', caption: 'Brochure', filename: 'brochure.pdf' });
    expect(() => mediaRequest(auth, PHONE_ID, '966500000001', 'image', {})).toThrow(GraphInputError);
    expect(() => mediaRequest(auth, PHONE_ID, '966500000001', 'image', { link: 'http://insecure/x.jpg' })).toThrow(GraphInputError);
  });

  it('builds the read receipt, media lookup and number check', () => {
    expect(body(markReadRequest(auth, PHONE_ID, 'wamid.IN1').init)).toEqual({ messaging_product: 'whatsapp', status: 'read', message_id: 'wamid.IN1' });
    const media = mediaInfoRequest(auth, '880011');
    expect(media.url).toBe('https://graph.facebook.com/v26.0/880011');
    expect(media.init.method).toBe('GET');
    expect(phoneNumberInfoRequest(auth, PHONE_ID).url).toContain(`${PHONE_ID}?fields=display_phone_number,verified_name,`);
  });

  it('reads the id Meta gives a sent message', () => {
    expect(sentMessageId({ messaging_product: 'whatsapp', contacts: [{ input: '966500000001', wa_id: '966500000001' }], messages: [{ id: 'wamid.OUT9' }] })).toBe('wamid.OUT9');
    expect(sentMessageId({})).toBeNull();
    expect(sentMessageId(null)).toBeNull();
  });
});

describe('classifyGraphError', () => {
  const meta = (code: number, details?: string) => ({ error: { message: `(#${code}) message`, type: 'OAuthException', code, ...(details ? { error_data: { details } } : {}) } });

  it('tells a closed 24-hour window from a broken line', () => {
    expect(classifyGraphError(400, meta(131047, 'More than 24 hours have passed.'))).toEqual({
      kind: 'window_closed', code: 131047, subcode: null, message: 'More than 24 hours have passed.', retryable: false, pauseLine: false,
    });
    expect(classifyGraphError(401, meta(190))).toMatchObject({ kind: 'line', pauseLine: true, retryable: false });
    expect(classifyGraphError(403, meta(200))).toMatchObject({ kind: 'line', pauseLine: true });
    expect(classifyGraphError(400, meta(131042))).toMatchObject({ kind: 'line', pauseLine: true });
    expect(classifyGraphError(400, meta(368))).toMatchObject({ kind: 'line', pauseLine: true });
  });

  it('retries only what can succeed later', () => {
    expect(classifyGraphError(429, meta(130429))).toMatchObject({ kind: 'rate_limited', retryable: true, pauseLine: false });
    expect(classifyGraphError(400, meta(131056))).toMatchObject({ kind: 'rate_limited', retryable: true });
    expect(classifyGraphError(500, meta(131000))).toMatchObject({ kind: 'temporary', retryable: true });
    expect(classifyGraphError(503, null)).toMatchObject({ kind: 'temporary', retryable: true, message: 'Meta answered HTTP 503.' });
    expect(classifyGraphError(400, meta(131026))).toMatchObject({ kind: 'recipient', retryable: false });
    expect(classifyGraphError(400, meta(131050))).toMatchObject({ kind: 'recipient', retryable: false });
    expect(classifyGraphError(400, meta(132001))).toMatchObject({ kind: 'template', retryable: false });
    expect(classifyGraphError(400, meta(100))).toMatchObject({ kind: 'invalid', retryable: false });
    expect(classifyGraphError(418, {})).toMatchObject({ kind: 'unknown', retryable: false, pauseLine: false });
  });
});

describe('serviceWindowOpen', () => {
  const now = Date.parse('2026-11-02T12:00:00Z');
  it('is open for 24 hours after the customer\'s last message', () => {
    expect(serviceWindowOpen('2026-11-01T12:00:01Z', now)).toBe(true);
    expect(serviceWindowOpen('2026-11-01T12:00:00Z', now)).toBe(false);
    expect(serviceWindowOpen(null, now)).toBe(false);
    expect(serviceWindowOpen('not a date', now)).toBe(false);
  });
});

describe('interactive requests', () => {
  it('builds reply buttons with an optional header and footer', () => {
    const req = buttonsRequest(auth, PHONE_ID, '+966500000000', { body: 'Pick one', header: 'Hi', footer: null }, [{ id: 'yes', title: 'Yes' }, { id: 'no', title: 'No' }]);
    expect(req.url).toBe(`https://graph.facebook.com/v26.0/${PHONE_ID}/messages`);
    expect(body(req.init)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '966500000000',
      type: 'interactive',
      interactive: {
        type: 'button',
        header: { type: 'text', text: 'Hi' },
        body: { text: 'Pick one' },
        action: { buttons: [{ type: 'reply', reply: { id: 'yes', title: 'Yes' } }, { type: 'reply', reply: { id: 'no', title: 'No' } }] },
      },
    });
  });

  it('refuses what Meta would refuse', () => {
    const four = [1, 2, 3, 4].map((n) => ({ id: `b${n}`, title: 'x' }));
    expect(() => buttonsRequest(auth, PHONE_ID, '966500000000', { body: 'x' }, four)).toThrow(GraphInputError);
    expect(() => buttonsRequest(auth, PHONE_ID, '966500000000', { body: 'x' }, [{ id: 'a', title: 'A title that is far too long' }])).toThrow(GraphInputError);
    expect(() => buttonsRequest(auth, PHONE_ID, '966500000000', { body: ' ' }, [{ id: 'a', title: 'A' }])).toThrow(GraphInputError);
    expect(() => listRequest(auth, PHONE_ID, '966500000000', { body: 'x' }, 'Open the menu now please', [{ id: 'a', title: 'A' }])).toThrow(GraphInputError);
  });

  it('builds a one-section list', () => {
    const req = listRequest(auth, PHONE_ID, '966500000000', { body: 'Choose a project' }, 'Projects', [{ id: 'p1', title: 'North', description: '3 bedrooms' }, { id: 'p2', title: 'South' }]);
    expect((body(req.init).interactive as Record<string, unknown>).action).toEqual({
      button: 'Projects',
      sections: [{ rows: [{ id: 'p1', title: 'North', description: '3 bedrooms' }, { id: 'p2', title: 'South' }] }],
    });
  });
});

describe('template management and file requests', () => {
  const WABA = '1444133197851144';

  it("lists, creates and deletes an account's templates", () => {
    expect(listTemplatesRequest(auth, WABA).url).toBe(`https://graph.facebook.com/v26.0/${WABA}/message_templates?fields=id,name,language,status,category,components,quality_score,rejected_reason&limit=100`);
    expect(listTemplatesRequest(auth, WABA, 'QVFIUm').url).toContain('&after=QVFIUm');
    expect(() => listTemplatesRequest(auth, WABA, 'a&b=c')).toThrow(GraphInputError);
    const create = createTemplateRequest(auth, WABA, { name: 'visit_reminder', language: 'ar', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hi {{1}}' }] });
    expect(create.init.method).toBe('POST');
    expect(body(create.init)).toEqual({ name: 'visit_reminder', language: 'ar', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hi {{1}}' }] });
    expect(() => createTemplateRequest(auth, WABA, { name: 'Visit Reminder', language: 'ar', category: 'UTILITY', components: [{}] })).toThrow(GraphInputError);
    const del = deleteTemplateRequest(auth, WABA, 'visit_reminder', '123456789');
    expect(del.url).toBe(`https://graph.facebook.com/v26.0/${WABA}/message_templates?name=visit_reminder&hsm_id=123456789`);
    expect(del.init.method).toBe('DELETE');
  });

  it("downloads only from Meta's file host", () => {
    const ok = mediaDownloadRequest(auth, 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1&ext=2&hash=x');
    expect(ok.init.headers).toEqual({ Authorization: 'Bearer test-token' });
    expect(() => mediaDownloadRequest(auth, 'https://evil.example/whatsapp_business/attachments/')).toThrow(GraphInputError);
    expect(() => mediaDownloadRequest(auth, null)).toThrow(GraphInputError);
  });
});
