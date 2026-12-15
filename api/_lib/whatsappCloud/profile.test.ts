import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ line: vi.fn(), token: vi.fn(), fetch: vi.fn() }));
vi.mock('./lines.js', () => ({ cloudLineBySession: f.line }));
vi.mock('./token.js', () => ({ tokenForLine: f.token }));

import { checkedProfile, GraphInputError, profileUpdateRequest, uploadStartRequest } from './graph';
import { profileFrom, readProfile, saveProfile } from './profile';

const PHONE = '106540352242922';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  vi.stubGlobal('fetch', f.fetch);
  f.fetch.mockReset();
  f.line.mockResolvedValue({ id: 'l1', phoneNumberId: PHONE, open: true, tokenSecretName: 's' });
  f.token.mockResolvedValue('token-1');
  vi.stubEnv('VITE_WA_CLOUD_APP_ID', '123456789012345');
});

describe("Meta's limits", () => {
  it('needs an about line and keeps every field within its length', () => {
    expect(() => checkedProfile({ about: ' ' })).toThrow(GraphInputError);
    expect(() => checkedProfile({ about: 'x'.repeat(140) })).toThrow(/139/);
    expect(() => checkedProfile({ about: 'ok', description: 'x'.repeat(513) })).toThrow(/512/);
    expect(() => checkedProfile({ about: 'ok', websites: ['https://a.sa', 'https://b.sa', 'https://c.sa'] })).toThrow(/two/);
    expect(() => checkedProfile({ about: 'ok', websites: ['a.sa'] })).toThrow(/https/);
    expect(() => checkedProfile({ about: 'ok', email: 'not-an-email' })).toThrow(/Email/);
    expect(() => checkedProfile({ about: 'ok', vertical: 'CASINO' })).toThrow(/category/);
    expect(checkedProfile({ about: ' نبيع ونؤجر ', websites: ['https://a.sa', ''], vertical: 'PROF_SERVICES' }))
      .toEqual({ about: 'نبيع ونؤجر', address: '', description: '', email: '', websites: ['https://a.sa'], vertical: 'PROF_SERVICES' });
  });

  it('sends messaging_product and the picture handle only when there is one', () => {
    const body = (h: string | null) => JSON.parse(String(profileUpdateRequest({ token: 't' }, PHONE, checkedProfile({ about: 'ok' }), h).init.body));
    expect(body(null)).toEqual({ messaging_product: 'whatsapp', about: 'ok', address: '', description: '', email: '', websites: [], vertical: '' });
    expect(body('4::aW1hZ2U=').profile_picture_handle).toBe('4::aW1hZ2U=');
  });

  it('starts an upload only for a JPEG or PNG within 3 MB', () => {
    expect(() => uploadStartRequest({ token: 't' }, '123456789012345', 10, 'image/gif')).toThrow(GraphInputError);
    expect(() => uploadStartRequest({ token: 't' }, '123456789012345', 3 * 1024 * 1024 + 1, 'image/png')).toThrow(/3 MB/);
    expect(uploadStartRequest({ token: 't' }, '123456789012345', 10, 'image/png').url).toContain('file_name=profile.png&file_length=10&file_type=image%2Fpng');
  });
});

describe('reading and saving the profile', () => {
  it("reads Meta's answer and drops a picture address that is not https", () => {
    expect(profileFrom({ data: [{ about: 'a', websites: ['https://a.sa', 3], profile_picture_url: 'http://x' }] }))
      .toEqual({ about: 'a', address: '', description: '', email: '', websites: ['https://a.sa'], vertical: '', profile_picture_url: null });
  });

  it('refuses a closed line and a line without a token, before calling Meta', async () => {
    f.line.mockResolvedValueOnce({ id: 'l1', phoneNumberId: PHONE, open: false });
    await expect(readProfile('app_official')).rejects.toMatchObject({ status: 409 });
    f.token.mockResolvedValueOnce(null);
    await expect(readProfile('app_official')).rejects.toMatchObject({ status: 503 });
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it('refuses invalid fields before reading the line', async () => {
    await expect(saveProfile('app_official', { about: '' })).rejects.toMatchObject({ status: 400 });
    expect(f.line).not.toHaveBeenCalled();
  });

  it('uploads the picture, saves with its handle, then reads the profile back', async () => {
    f.fetch
      .mockResolvedValueOnce(json({ id: 'upload:MTphdHRhY2htZW50' }))
      .mockResolvedValueOnce(json({ h: '4::aW1hZ2U=' }))
      .mockResolvedValueOnce(json({ success: true }))
      .mockResolvedValueOnce(json({ data: [{ about: 'new', profile_picture_url: 'https://pps.whatsapp.net/p.jpg' }] }));
    const saved = await saveProfile('app_official', { about: 'new' }, { type: 'image/jpeg', bytes: new Uint8Array([1, 2, 3]) });
    expect(saved.about).toBe('new');
    expect(saved.profile_picture_url).toBe('https://pps.whatsapp.net/p.jpg');
    const urls = f.fetch.mock.calls.map(([u]) => String(u));
    expect(urls[0]).toContain('/123456789012345/uploads?');
    expect(urls[1]).toMatch(/\/upload:MTphdHRhY2htZW50$/);
    expect(JSON.parse(String(f.fetch.mock.calls[2][1].body)).profile_picture_handle).toBe('4::aW1hZ2U=');
    expect(urls[3]).toContain(`/${PHONE}/whatsapp_business_profile?fields=`);
  });

  it("passes Meta's refusal on with its code", async () => {
    f.fetch.mockResolvedValueOnce(json({ error: { code: 190, message: 'expired' } }, 401));
    await expect(readProfile('app_official')).rejects.toMatchObject({ status: expect.any(Number) });
  });
});
