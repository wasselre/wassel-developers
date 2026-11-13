import { describe, expect, it, vi } from 'vitest';
import { handlePlatformDataDeletion, parseDeletionRequest } from './deletion';
import { DELETION_SIGNATURE_HEADER, signDeletionBody, verifyDeletionSignature } from './signature';

// Fixtures only: no real secret, company or Meta user.
const secret = 'fixture-state-secret-with-at-least-32-bytes';
const env = { APP_PLATFORM_DATA_DELETION_ENABLED: 'true', APP_CONNECT_STATE_SECRET: secret };
const code = '7a642750c31ffb0d2b7e';
const deleteBody = { action: 'delete', platform: 'meta', provider_user_id: '218471', confirmation_code: code, requested_at: '2010-12-08T19:33:20.000Z' };

async function post(body: unknown, options: { header?: string | null; at?: number } = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const header = options.header === undefined ? await signDeletionBody(secret, raw, options.at) : options.header;
  return new Request('https://example.app.wassel.re/api/platform-data/deletion', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(header ? { [DELETION_SIGNATURE_HEADER]: header } : {}) },
    body: raw,
  });
}

function db(result: { data: unknown; error: unknown } = { data: { status: 'completed', held: true }, error: null }) {
  const rpc = vi.fn(async () => result);
  return { rpc, service: () => ({ rpc }) as never };
}

describe('deletion request signature', () => {
  it('matches the vector the relay also tests', async () => {
    const body = '{"action":"status","confirmation_code":"0123456789abcdef0123"}';
    const header = 't=1763000000,v1=2eb1c55db7fcc0934b6be493ef2382c980a78508e6d2e8453db8e74d07106b6e';
    expect(await signDeletionBody(secret, body, 1763000000)).toBe(header);
    expect(await verifyDeletionSignature(secret, header, body, 1763000000)).toBe(true);
    expect(await verifyDeletionSignature(secret, header, `${body} `, 1763000000)).toBe(false);
    expect(await verifyDeletionSignature('another-secret', header, body, 1763000000)).toBe(false);
    expect(await verifyDeletionSignature(secret, header, body, 1763000301)).toBe(false);
    expect(await verifyDeletionSignature(secret, 'v1=abc', body, 1763000000)).toBe(false);
  });
});

describe('parseDeletionRequest', () => {
  it('accepts exactly the two documented shapes', () => {
    expect(parseDeletionRequest(deleteBody)).toEqual(deleteBody);
    expect(parseDeletionRequest({ action: 'status', confirmation_code: code })).toEqual({ action: 'status', confirmation_code: code });
    for (const bad of [
      null, [], { ...deleteBody, platform: 'tiktok' }, { ...deleteBody, provider_user_id: 'abc' },
      { ...deleteBody, confirmation_code: 'ABC' }, { ...deleteBody, extra: 1 }, { ...deleteBody, requested_at: 'later' },
      { action: 'status', confirmation_code: code, provider_user_id: '1' }, { action: 'erase', confirmation_code: code },
    ]) expect(parseDeletionRequest(bad)).toBeNull();
  });
});

describe('POST /api/platform-data/deletion', () => {
  it('deletes the person through the service function and answers only known and status', async () => {
    const fake = db();
    const response = await handlePlatformDataDeletion(await post(deleteBody), { service: fake.service, env });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ known: true, status: 'completed', held: true });
    expect(fake.rpc).toHaveBeenCalledWith('app_platform_data_delete_person', {
      p_platform: 'meta', p_provider_user_id: '218471', p_code: code, p_requested_at: '2010-12-08T19:33:20.000Z',
    });
  });

  it('reports a status by code, known or not', async () => {
    const known = db({ data: { status: 'unverified', held: false }, error: null });
    const response = await handlePlatformDataDeletion(await post({ action: 'status', confirmation_code: code }), { service: known.service, env });
    expect(await response.json()).toEqual({ known: true, status: 'unverified', held: false });
    expect(known.rpc).toHaveBeenCalledWith('app_platform_data_deletion_status', { p_code: code });
    const unknown = db({ data: null, error: null });
    const missing = await handlePlatformDataDeletion(await post({ action: 'status', confirmation_code: code }), { service: unknown.service, env });
    expect(await missing.json()).toEqual({ known: false });
  });

  it('refuses unsigned, wrongly signed, stale and malformed requests before the database', async () => {
    const fake = db();
    const now = Math.floor(Date.now() / 1000);
    expect((await handlePlatformDataDeletion(await post(deleteBody, { header: null }), { service: fake.service, env })).status).toBe(401);
    expect((await handlePlatformDataDeletion(await post(deleteBody, { header: `t=${now},v1=${'0'.repeat(64)}` }), { service: fake.service, env })).status).toBe(401);
    expect((await handlePlatformDataDeletion(await post(deleteBody, { at: now - 600 }), { service: fake.service, env })).status).toBe(401);
    expect((await handlePlatformDataDeletion(await post('not json'), { service: fake.service, env })).status).toBe(400);
    expect((await handlePlatformDataDeletion(await post({ ...deleteBody, platform: 'x' }), { service: fake.service, env })).status).toBe(400);
    expect(fake.rpc).not.toHaveBeenCalled();
  });

  it('stays off without its runtime switch or secret, and reports a failed deletion as unavailable', async () => {
    const fake = db();
    expect((await handlePlatformDataDeletion(await post(deleteBody), { service: fake.service, env: { ...env, APP_PLATFORM_DATA_DELETION_ENABLED: 'false' } })).status).toBe(503);
    expect((await handlePlatformDataDeletion(await post(deleteBody), { service: fake.service, env: { ...env, APP_CONNECT_STATE_SECRET: '' } })).status).toBe(503);
    expect((await handlePlatformDataDeletion(new Request('https://example.app.wassel.re/api/platform-data/deletion'), { service: fake.service, env })).status).toBe(405);
    expect(fake.rpc).not.toHaveBeenCalled();
    const failing = db({ data: null, error: { message: 'boom' } });
    const response = await handlePlatformDataDeletion(await post(deleteBody), { service: failing.service, env });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'deletion_failed' });
    const odd = db({ data: 'completed', error: null });
    expect((await handlePlatformDataDeletion(await post(deleteBody), { service: odd.service, env })).status).toBe(503);
  });
});
