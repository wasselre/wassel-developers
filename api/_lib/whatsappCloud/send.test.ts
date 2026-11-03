import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const observed: Array<[string, string, string]> = [];
vi.mock('../whatsappLine.js', () => ({
  observeLine: vi.fn(async (_svc: unknown, session: string, status: string, source: string) => { observed.push([session, status, source]); return true; }),
}));
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({}) }));

const { refusalFor, sendOnCloudLine } = await import('./send');
const { classifyGraphError } = await import('./graph');

const line = { session: 'app_official', phoneNumberId: '1417581324770534', wabaId: '1444133197851144', purpose: 'sales' as const, expectedPhone: '+15551945085', open: true, active: true };
const calls: Array<{ url: string; body: Record<string, unknown> }> = [];

function answer(status: number, body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }));
}

beforeEach(() => { calls.length = 0; observed.length = 0; });
afterEach(() => { vi.unstubAllGlobals(); });

describe('sendOnCloudLine', () => {
  it('sends text to the customer and answers like the gateway', async () => {
    answer(200, { messaging_product: 'whatsapp', contacts: [{ input: '966500000001', wa_id: '966500000001' }], messages: [{ id: 'wamid.OUT1' }] });
    const result = await sendOnCloudLine(line, { phone: '+966500000001', body: 'Hello', quotedWid: 'wamid.IN1', reference: 'ref-1' }, 'test-token');
    expect(result).toEqual({ wid: 'wamid.OUT1', status: 'sent', reference: 'ref-1' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toMatch(/\/1417581324770534\/messages$/);
    expect(calls[0].body).toMatchObject({ to: '966500000001', type: 'text', text: { body: 'Hello' }, context: { message_id: 'wamid.IN1' } });
    expect(observed).toEqual([['app_official', 'WORKING', 'meta']]);
  });

  it('drops a reply-to that Meta cannot know', async () => {
    answer(200, { messages: [{ id: 'wamid.OUT2' }] });
    await sendOnCloudLine(line, { phone: '+966500000001', body: 'Hi', quotedWid: 'true_966500000001@c.us_ABC' }, 'test-token');
    expect(calls[0].body.context).toBeUndefined();
  });

  it('says plainly when the 24-hour window has closed, and leaves the line alone', async () => {
    answer(400, { error: { message: '(#131047) Re-engagement message', code: 131047, error_data: { details: 'More than 24 hours have passed.' } } });
    await expect(sendOnCloudLine({ ...line, session: 'app_window' }, { phone: '+966500000001', body: 'Hi' }, 'test-token'))
      .rejects.toMatchObject({ status: 409, body: { code: 'WINDOW_CLOSED', meta_code: 131047 } });
    expect(observed).toEqual([]);
  });

  it('marks the line down when Meta refuses the line itself', async () => {
    answer(401, { error: { message: 'Error validating access token', code: 190 } });
    await expect(sendOnCloudLine({ ...line, session: 'app_token' }, { phone: '+966500000001', body: 'Hi' }, 'test-token'))
      .rejects.toMatchObject({ status: 503, body: { code: 'LINE_REFUSED' } });
    expect(observed).toEqual([['app_token', 'FAILED', 'meta']]);
  });

  it('refuses before calling Meta when the line or message is not ready', async () => {
    answer(200, {});
    await expect(sendOnCloudLine({ ...line, active: false }, { phone: '+966500000001', body: 'Hi' }, 'test-token')).rejects.toMatchObject({ status: 409 });
    // A file reaches Meta only as the signed link whatsappGateway.ts makes; a bare id is refused.
    await expect(sendOnCloudLine(line, { phone: '+966500000001', body: 'Hi', mediaFileId: 'wt_x' }, 'test-token')).rejects.toMatchObject({ status: 500 });
    await expect(sendOnCloudLine(line, { phone: '+966500000001', body: '  ' }, 'test-token')).rejects.toMatchObject({ status: 400 });
    await expect(sendOnCloudLine(line, { phone: '0500000001', body: 'Hi' }, 'test-token')).rejects.toMatchObject({ status: 400 });
    await expect(sendOnCloudLine(line, { phone: '+966500000001', body: 'Hi' }, undefined)).rejects.toMatchObject({ status: 503 });
    expect(calls).toEqual([]);
  });

  it('refuses a success it cannot track', async () => {
    answer(200, { messaging_product: 'whatsapp' });
    await expect(sendOnCloudLine({ ...line, session: 'app_noid' }, { phone: '+966500000001', body: 'Hi' }, 'test-token')).rejects.toMatchObject({ status: 502 });
  });
});

describe('refusalFor', () => {
  it('gives each kind of refusal a status the inbox understands', () => {
    const of = (status: number, code: number) => refusalFor(classifyGraphError(status, { error: { code, message: 'm' } }));
    expect(of(400, 131026)).toMatchObject({ status: 422, code: 'RECIPIENT_UNAVAILABLE' });
    expect(of(400, 132001)).toMatchObject({ status: 422, code: 'TEMPLATE_REFUSED' });
    expect(of(429, 130429)).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    expect(of(500, 131000)).toMatchObject({ status: 503, code: 'META_UNAVAILABLE' });
    expect(of(400, 100)).toMatchObject({ status: 400, code: 'REQUEST_REFUSED' });
    expect(of(418, 999999)).toMatchObject({ status: 502, code: 'META_ERROR' });
  });
});

describe('cloudMediaKind', () => {
  it('sends only what Meta plays as media, everything else as a file', async () => {
    const { cloudMediaKind } = await import('./send');
    expect(cloudMediaKind('image/jpeg', 'a.jpg')).toBe('image');
    expect(cloudMediaKind(undefined, 'plan.PNG')).toBe('image');
    expect(cloudMediaKind('image/webp', 'sticker.webp')).toBe('document');
    expect(cloudMediaKind('video/mp4', undefined)).toBe('video');
    expect(cloudMediaKind(undefined, 'note.ogg')).toBe('audio');
    expect(cloudMediaKind('application/pdf', 'brochure.pdf')).toBe('document');
  });
});

describe('sendCloudButtons', () => {
  it('sends reply buttons through the same refusal handling', async () => {
    const { sendCloudButtons } = await import('./send');
    answer(400, { error: { code: 131047, message: 'Re-engagement message' } });
    await expect(sendCloudButtons(line, '+966500000001', { body: 'Pick', header: null, footer: null }, [{ id: 'a', title: 'A' }], 'ref-b', 'test-token'))
      .rejects.toMatchObject({ status: 409, body: { code: 'WINDOW_CLOSED', retryable: false } });
    expect(calls[0].body).toMatchObject({ type: 'interactive', interactive: { type: 'button' } });
  });
});
