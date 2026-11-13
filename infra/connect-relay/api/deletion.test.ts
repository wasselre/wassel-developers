import { createHash, createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { combineAnswers, confirmationCode, deletionStatusPage, groupedCode, metaDeletionCallback, PUBLIC_DELETION_PAGE, resetStatusThrottles, STATUS_STYLE } from './deletion';
import { signDeletionBody, verifyDeletionSignature } from './deletionSignature';
import { parseMetaSignedRequest, SignedRequestError } from './signedRequest';

// Fixtures only: no real app secret, company or Meta user.
const appSecret = 'fixture-meta-app-secret';
const stateSecret = 'fixture-state-secret-with-at-least-32-bytes';
// The payload Meta's Data Deletion Request Callback page shows (meta-data-deletion.md §2).
const documentedPayload = { algorithm: 'HMAC-SHA256', expires: 1291840400, issued_at: 1291836800, user_id: '218471' };

function signedRequest(payload: unknown = documentedPayload, secret = appSecret): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${signature}.${encoded}`;
}

const env = {
  META_DATA_DELETION_ENABLED: 'true',
  META_APP_SECRET: appSecret,
  APP_CONNECT_STATE_SECRET: stateSecret,
  DATA_DELETION_COMPANY_ORIGINS: 'https://alpha.app.wassel.re,https://beta.app.wassel.re',
};

function metaPost(body: string, type = 'application/x-www-form-urlencoded') {
  return new Request('https://connect.wassel.re/data-deletion/meta', { method: 'POST', headers: { 'Content-Type': type }, body });
}

function companies(answer: (origin: string, body: Record<string, unknown>) => Response | Promise<Response>) {
  return vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    expect(url.pathname).toBe('/api/platform-data/deletion');
    const raw = String(init?.body);
    const header = (init?.headers as Record<string, string>)['X-Wassel-Deletion-Signature'] ?? null;
    expect(await verifyDeletionSignature(stateSecret, header, raw)).toBe(true);
    return answer(url.origin, JSON.parse(raw) as Record<string, unknown>);
  });
}

describe('Meta signed_request', () => {
  it('accepts the documented format and returns the app-scoped user id', async () => {
    await expect(parseMetaSignedRequest(signedRequest(), appSecret)).resolves.toEqual({ algorithm: 'HMAC-SHA256', user_id: '218471', issued_at: 1291836800 });
    const padded = signedRequest().replace(/\.(.*)$/, (_match, payload: string) => `.${payload}${'='.repeat((4 - payload.length % 4) % 4)}`);
    await expect(parseMetaSignedRequest(padded, appSecret)).resolves.toMatchObject({ user_id: '218471' });
  });

  it('refuses a signature made with another secret', async () => {
    await expect(parseMetaSignedRequest(signedRequest(documentedPayload, 'other-secret'), appSecret)).rejects.toMatchObject({ reason: 'bad_signature' });
    const [, payload] = signedRequest().split('.');
    const tampered = Buffer.from(JSON.stringify({ ...documentedPayload, user_id: '999' })).toString('base64url');
    await expect(parseMetaSignedRequest(`${signedRequest().split('.')[0]}.${tampered}`, appSecret)).rejects.toMatchObject({ reason: 'bad_signature' });
    expect(payload).toBeTruthy();
  });

  it('refuses a correctly signed payload with another algorithm', async () => {
    await expect(parseMetaSignedRequest(signedRequest({ ...documentedPayload, algorithm: 'HMAC-SHA1' }), appSecret)).rejects.toMatchObject({ reason: 'wrong_algorithm' });
    await expect(parseMetaSignedRequest(signedRequest({ ...documentedPayload, algorithm: undefined }), appSecret)).rejects.toMatchObject({ reason: 'wrong_algorithm' });
  });

  it('refuses malformed requests', async () => {
    for (const value of ['', 'nodot', 'a.b.c', '!!!.abc', `${signedRequest().split('.')[0]}.`, 'x'.repeat(9000)]) {
      await expect(parseMetaSignedRequest(value, appSecret)).rejects.toBeInstanceOf(SignedRequestError);
    }
    const notJson = Buffer.from('not json').toString('base64url');
    const signature = createHmac('sha256', appSecret).update(notJson).digest('base64url');
    await expect(parseMetaSignedRequest(`${signature}.${notJson}`, appSecret)).rejects.toMatchObject({ reason: 'malformed' });
    await expect(parseMetaSignedRequest(signedRequest({ ...documentedPayload, user_id: 218471 }), appSecret)).rejects.toMatchObject({ reason: 'missing_user' });
    await expect(parseMetaSignedRequest(signedRequest({ ...documentedPayload, issued_at: 'yesterday' }), appSecret)).rejects.toMatchObject({ reason: 'malformed' });
  });
});

describe('deletion request signature shared with the companies', () => {
  it('matches the vector the company side also tests', async () => {
    const body = '{"action":"status","confirmation_code":"0123456789abcdef0123"}';
    const header = 't=1763000000,v1=2eb1c55db7fcc0934b6be493ef2382c980a78508e6d2e8453db8e74d07106b6e';
    expect(await signDeletionBody(stateSecret, body, 1763000000)).toBe(header);
    expect(await verifyDeletionSignature(stateSecret, header, body, 1763000100)).toBe(true);
    expect(await verifyDeletionSignature(stateSecret, header, body, 1763000400)).toBe(false);
    expect(await confirmationCode(stateSecret, '218471', 1291836800)).toBe('7a642750c31ffb0d2b7e');
  });
});

describe('POST /data-deletion/meta', () => {
  it('forwards the person to every company and answers Meta with the status url and code', async () => {
    const fetcher = companies((_origin, body) => {
      expect(body).toEqual({
        action: 'delete', platform: 'meta', provider_user_id: '218471',
        confirmation_code: '7a642750c31ffb0d2b7e', requested_at: '2010-12-08T19:33:20.000Z',
      });
      return Response.json({ known: true, status: 'completed', held: true });
    });
    const response = await metaDeletionCallback(metaPost(`signed_request=${encodeURIComponent(signedRequest())}`), env, fetcher as unknown as typeof fetch);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('application/json');
    expect(await response.json()).toEqual({
      url: 'https://connect.wassel.re/data-deletion/status?code=7a642750c31ffb0d2b7e',
      confirmation_code: '7a642750c31ffb0d2b7e',
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('gives a tracking code when a company holds the request for a check by hand, never when one did not record it', async () => {
    const review = companies(origin => Response.json(origin === 'https://beta.app.wassel.re'
      ? { known: true, status: 'unverified', held: false } : { known: true, status: 'completed', held: false }));
    const reviewed = await metaDeletionCallback(metaPost(`signed_request=${encodeURIComponent(signedRequest())}`), env, review as unknown as typeof fetch);
    expect(reviewed.status).toBe(200);
    expect(await reviewed.json()).toMatchObject({ confirmation_code: '7a642750c31ffb0d2b7e' });
    for (const answer of [{ known: false }, { known: true, status: 'failed', held: false }]) {
      const fetcher = companies(() => Response.json(answer));
      expect((await metaDeletionCallback(metaPost(`signed_request=${encodeURIComponent(signedRequest())}`), env, fetcher as unknown as typeof fetch)).status).toBe(502);
    }
  });

  it('never confirms while a company has not finished', async () => {
    const fetcher = companies(origin => origin === 'https://beta.app.wassel.re'
      ? new Response('down', { status: 503 })
      : Response.json({ known: true, status: 'completed', held: true }));
    const response = await metaDeletionCallback(metaPost(`signed_request=${encodeURIComponent(signedRequest())}`), env, fetcher as unknown as typeof fetch);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'deletion_incomplete' });
  });

  it('refuses a bad signature and malformed bodies without calling a company', async () => {
    const fetcher = vi.fn();
    const bad = await metaDeletionCallback(metaPost(`signed_request=${encodeURIComponent(signedRequest(documentedPayload, 'wrong'))}`), env, fetcher as unknown as typeof fetch);
    expect(bad.status).toBe(401);
    expect(await bad.text()).not.toContain('218471');
    expect((await metaDeletionCallback(metaPost('nothing=here'), env, fetcher as unknown as typeof fetch)).status).toBe(400);
    const twice = `signed_request=${encodeURIComponent(signedRequest())}&signed_request=${encodeURIComponent(signedRequest())}`;
    expect((await metaDeletionCallback(metaPost(twice), env, fetcher as unknown as typeof fetch)).status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('stays off without its switch, secret or company list, and refuses unknown company origins', async () => {
    const fetcher = vi.fn();
    const post = () => metaPost(`signed_request=${encodeURIComponent(signedRequest())}`);
    for (const override of [
      { META_DATA_DELETION_ENABLED: 'false' }, { META_APP_SECRET: '' }, { APP_CONNECT_STATE_SECRET: '' },
      { DATA_DELETION_COMPANY_ORIGINS: '' }, { DATA_DELETION_COMPANY_ORIGINS: 'https://evil.example.test' },
      { DATA_DELETION_COMPANY_ORIGINS: 'http://alpha.app.wassel.re' },
    ]) {
      expect((await metaDeletionCallback(post(), { ...env, ...override }, fetcher as unknown as typeof fetch)).status).toBe(503);
    }
    expect((await metaDeletionCallback(new Request('https://connect.wassel.re/data-deletion/meta'), env, fetcher as unknown as typeof fetch)).status).toBe(405);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('GET /data-deletion/status', () => {
  const page = (code: string, address = '203.0.113.7') => new Request(`https://connect.wassel.re/data-deletion/status?code=${code}`, { headers: { 'x-real-ip': address } });
  beforeEach(() => resetStatusThrottles());

  it('shows completed only when every company has the code completed, and links the public page', async () => {
    const fetcher = companies((_origin, body) => {
      expect(body).toEqual({ action: 'status', confirmation_code: '7a642750c31ffb0d2b7e' });
      return Response.json({ known: true, status: 'completed', held: true });
    });
    const response = await deletionStatusPage(page('7a642750c31ffb0d2b7e'), env, fetcher as unknown as typeof fetch);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('اكتمل الحذف');
    expect(html).toContain('Deletion complete');
    expect(html).toContain('7a64 2750 c31f fb0d 2b7e');
    expect(html).toContain(`href="${PUBLIC_DELETION_PAGE}"`);
    expect(html).toContain('role="status"');
    expect(html).toContain('وصل · Wassel');
    const hash = createHash('sha256').update(STATUS_STYLE).digest('base64');
    expect(response.headers.get('Content-Security-Policy')).toContain(`style-src 'sha256-${hash}'`);
    expect(STATUS_STYLE).toContain('max-width:40rem');
  });

  it('says plainly when nothing was held, when Wassel checks by hand, and when it cannot tell', async () => {
    const held = (state: Record<string, unknown>) => companies(() => Response.json(state));
    const none = await deletionStatusPage(page('0123456789abcdef0001'), env, held({ known: true, status: 'completed', held: false }) as unknown as typeof fetch);
    expect(await none.text()).toContain('We hold no data linked to this Meta account');
    const review = await deletionStatusPage(page('0123456789abcdef0002'), env, held({ known: true, status: 'unverified', held: true }) as unknown as typeof fetch);
    expect(await review.text()).toContain('Request under review');
    const down = await deletionStatusPage(page('0123456789abcdef0003'), env, vi.fn(async () => new Response('down', { status: 503 })) as unknown as typeof fetch);
    expect(down.status).toBe(503);
    expect(await down.text()).toContain('Status unavailable right now');
    const off = await deletionStatusPage(page('0123456789abcdef0004'), { ...env, META_DATA_DELETION_ENABLED: 'false' }, vi.fn() as unknown as typeof fetch);
    expect(await off.text()).toContain('Status unavailable right now');
  });

  it('asks the companies once per code within the memo, and limits views per address', async () => {
    const fetcher = companies(() => Response.json({ known: true, status: 'completed', held: true }));
    await deletionStatusPage(page('0123456789abcdef0005'), env, fetcher as unknown as typeof fetch, 1_000);
    await deletionStatusPage(page('0123456789abcdef0005'), env, fetcher as unknown as typeof fetch, 2_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    let last: Response | null = null;
    for (let index = 0; index < 21; index += 1) {
      last = await deletionStatusPage(page(`0123456789abcdef${String(1000 + index)}`, '198.51.100.9'), env, fetcher as unknown as typeof fetch, 5_000);
    }
    expect(last!.status).toBe(429);
    expect(groupedCode('0123456789abcdef0123')).toBe('0123 4567 89ab cdef 0123');
  });

  it('combines company answers', () => {
    const done = { ok: true as const, known: true, status: 'completed', held: true };
    const empty = { ok: true as const, known: true, status: 'completed', held: false };
    const unknown = { ok: true as const, known: false, status: null, held: false };
    expect(combineAnswers([done, empty])).toBe('completed');
    expect(combineAnswers([empty, empty])).toBe('no_data');
    expect(combineAnswers([done, { ok: true, known: true, status: 'unverified', held: false }])).toBe('unverified');
    expect(combineAnswers([done, unknown])).toBe('in_progress');
    expect(combineAnswers([done, { ok: false }])).toBe('unavailable');
    expect(combineAnswers([])).toBe('unavailable');
    expect(combineAnswers([unknown, unknown])).toBe('not_found');
    expect(combineAnswers([done, { ok: true, known: true, status: 'failed', held: false }])).toBe('failed');
  });

  it('refuses a malformed code with its own text, without asking any company', async () => {
    const fetcher = vi.fn();
    for (const code of ['', 'ABC', '<script>', '7a642750c31ffb0d2b7e00']) {
      const response = await deletionStatusPage(page(encodeURIComponent(code)), env, fetcher as unknown as typeof fetch);
      expect(response.status).toBe(400);
      const html = await response.text();
      expect(html).not.toContain('<script>');
      expect(html).toContain('Incomplete link');
    }
    const post = await deletionStatusPage(new Request('https://connect.wassel.re/data-deletion/status?code=0123456789abcdef0123', { method: 'POST' }), env, fetcher as unknown as typeof fetch);
    expect(post.status).toBe(405);
    expect(await post.text()).toContain('Open this page in a browser.');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('answers not found when no company knows the code', async () => {
    const fetcher = companies(() => Response.json({ known: false }));
    const response = await deletionStatusPage(page('0123456789abcdef0123'), env, fetcher as unknown as typeof fetch);
    expect(response.status).toBe(404);
    expect(await response.text()).toContain('Request not found');
  });
});
