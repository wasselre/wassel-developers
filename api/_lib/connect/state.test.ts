import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  connectCodeChallenge,
  createConnectState,
  deriveConnectCodeVerifier,
  newConnectNonce,
  signConnectState,
  verifyConnectState,
} from './state';

const secret = 'fixture-state-secret-with-at-least-32-bytes';
const origin = 'https://example.app.wassel.re';
const uid = '00000000-0000-4000-8000-000000000010';
const nonce = 'AAAAAAAAAAAAAAAAAAAAAA';
const now = 1_800_000_000;

describe('Connect signed state', () => {
  it('round-trips a signed ten-minute state with a 128-bit nonce', async () => {
    const state = await createConnectState({ origin, platform: 'meta', uid }, secret, now, nonce);
    await expect(verifyConnectState(state, secret, { origin, platform: 'meta' }, now + 599)).resolves.toMatchObject({
      v: 1,
      origin,
      platform: 'meta',
      nonce,
      exp: now + 600,
      uid,
    });
    expect(newConnectNonce()).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(newConnectNonce()).not.toBe(newConnectNonce());
  });

  it('refuses a forged signature and a tampered payload', async () => {
    const state = await createConnectState({ origin, platform: 'meta', uid }, secret, now, nonce);
    const [payload, signature] = state.split('.') as [string, string];
    const replacement = signature.endsWith('A') ? 'B' : 'A';
    await expect(verifyConnectState(`${payload}.${signature.slice(0, -1)}${replacement}`, secret, {}, now)).rejects.toMatchObject({ code: 'invalid_state' });
    const other = await signConnectState({ v: 1, origin, platform: 'meta', nonce, exp: now + 600, uid }, 'another-secret');
    await expect(verifyConnectState(other, secret, {}, now)).rejects.toMatchObject({ code: 'invalid_state' });
  });

  it('refuses expired state', async () => {
    const state = await createConnectState({ origin, platform: 'meta', uid }, secret, now, nonce);
    await expect(verifyConnectState(state, secret, {}, now + 600)).rejects.toMatchObject({ code: 'expired_state' });
  });

  it('distinguishes the wrong company origin and wrong platform', async () => {
    const state = await createConnectState({ origin, platform: 'meta', uid }, secret, now, nonce);
    await expect(verifyConnectState(state, secret, { origin: 'https://other.app.wassel.re' }, now)).rejects.toMatchObject({ code: 'wrong_origin' });
    await expect(verifyConnectState(state, secret, { platform: 'tiktok' }, now)).rejects.toMatchObject({ code: 'wrong_platform' });
  });

  it('derives the PKCE verifier from the secret and nonce and never puts it in state', async () => {
    const verifier = await deriveConnectCodeVerifier(secret, nonce);
    const expectedVerifier = createHmac('sha256', secret).update(`connect-pkce:${nonce}`).digest('base64url');
    expect(verifier).toBe(expectedVerifier);
    await expect(connectCodeChallenge(verifier)).resolves.toBe(createHash('sha256').update(verifier).digest('base64url'));
    const state = await createConnectState({ origin, platform: 'x', uid }, secret, now, nonce);
    expect(state).not.toContain(verifier);
    await expect(deriveConnectCodeVerifier(secret, nonce)).resolves.toBe(verifier);
  });

  it('rejects malformed encodings instead of parsing partial state', async () => {
    await expect(verifyConnectState('not-a-state', secret, {}, now)).rejects.toMatchObject({ code: 'invalid_state' });
    await expect(verifyConnectState('!!!!.AAAA', secret, {}, now)).rejects.toMatchObject({ code: 'invalid_state' });
  });
});
