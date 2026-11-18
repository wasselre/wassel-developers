import { isConnectPlatform, type ConnectPlatform } from '../../../src/lib/isolation/socialConnect.js';

export const CONNECT_STATE_LIFETIME_SECONDS = 600;

/**
 * A Connect login's platform, or `tiktok_ads`: TikTok's advertiser authorization (API for Business), a separate
 * TikTok app with its own relay callback (docs/marketing/platforms/tiktok.md "Ads writes" A1).
 */
export type ConnectStatePlatform = ConnectPlatform | 'tiktok_ads' | 'x_ads';

function isStatePlatform(value: unknown): value is ConnectStatePlatform {
  return value === 'x_ads' || value === 'tiktok_ads' || isConnectPlatform(value);
}

export interface ConnectStatePayload {
  v: 1;
  origin: string;
  platform: ConnectStatePlatform;
  nonce: string;
  exp: number;
  uid: string;
}

export type ConnectStateErrorCode = 'invalid_state' | 'expired_state' | 'wrong_origin' | 'wrong_platform';

export class ConnectStateError extends Error {
  constructor(public readonly code: ConnectStateErrorCode) {
    super(code);
    this.name = 'ConnectStateError';
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function encodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBytes(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new ConnectStateError('invalid_state');
  try {
    const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    if (encodeBytes(bytes) !== value) throw new ConnectStateError('invalid_state');
    return bytes;
  } catch (error) {
    if (error instanceof ConnectStateError) throw error;
    throw new ConnectStateError('invalid_state');
  }
}

async function hmac(secret: string, value: string): Promise<Uint8Array> {
  if (!secret) throw new ConnectStateError('invalid_state');
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
}

function validPayload(value: unknown): value is ConnectStatePayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const payload = value as Record<string, unknown>;
  return payload.v === 1
    && typeof payload.origin === 'string' && payload.origin.length > 0 && payload.origin.length <= 2048
    && isStatePlatform(payload.platform)
    && typeof payload.nonce === 'string' && /^[A-Za-z0-9_-]{22}$/.test(payload.nonce)
    && typeof payload.exp === 'number' && Number.isSafeInteger(payload.exp) && payload.exp > 0
    && typeof payload.uid === 'string' && payload.uid.length > 0 && payload.uid.length <= 128;
}

export function newConnectNonce(): string {
  return encodeBytes(crypto.getRandomValues(new Uint8Array(16)));
}

export async function signConnectState(payload: ConnectStatePayload, secret: string): Promise<string> {
  if (!validPayload(payload)) throw new ConnectStateError('invalid_state');
  const encoded = encodeBytes(encoder.encode(JSON.stringify(payload)));
  const signature = encodeBytes(await hmac(secret, encoded));
  return `${encoded}.${signature}`;
}

export async function createConnectState(
  input: { origin: string; platform: ConnectStatePlatform; uid: string },
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  nonce = newConnectNonce(),
): Promise<string> {
  return signConnectState({
    v: 1,
    origin: input.origin,
    platform: input.platform,
    nonce,
    exp: nowSeconds + CONNECT_STATE_LIFETIME_SECONDS,
    uid: input.uid,
  }, secret);
}

export async function verifyConnectState(
  serialized: string,
  secret: string,
  expected: { origin?: string; platform?: ConnectStatePlatform } = {},
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<ConnectStatePayload> {
  if (serialized.length > 4096 || serialized.split('.').length !== 2) throw new ConnectStateError('invalid_state');
  const [encoded, suppliedSignature] = serialized.split('.') as [string, string];
  const actual = decodeBytes(suppliedSignature);
  const expectedSignature = await hmac(secret, encoded);
  if (actual.length !== expectedSignature.length) throw new ConnectStateError('invalid_state');
  let difference = 0;
  for (let index = 0; index < actual.length; index += 1) difference |= actual[index]! ^ expectedSignature[index]!;
  if (difference !== 0) throw new ConnectStateError('invalid_state');

  let payload: unknown;
  try {
    payload = JSON.parse(decoder.decode(decodeBytes(encoded))) as unknown;
  } catch {
    throw new ConnectStateError('invalid_state');
  }
  if (!validPayload(payload)) throw new ConnectStateError('invalid_state');
  if (payload.exp <= nowSeconds) throw new ConnectStateError('expired_state');
  if (expected.origin !== undefined && payload.origin !== expected.origin) throw new ConnectStateError('wrong_origin');
  if (expected.platform !== undefined && payload.platform !== expected.platform) throw new ConnectStateError('wrong_platform');
  return payload;
}

/**
 * The PKCE verifier for X and Google. The `x-pkce:` label predates Google and stays, so an X login started before
 * this release still verifies; Google shares it safely because every nonce is unique and used once.
 */
export async function deriveConnectCodeVerifier(secret: string, nonce: string): Promise<string> {
  if (!/^[A-Za-z0-9_-]{22}$/.test(nonce)) throw new ConnectStateError('invalid_state');
  return encodeBytes(await hmac(secret, `x-pkce:${nonce}`));
}

export async function connectCodeChallenge(verifier: string): Promise<string> {
  return encodeBytes(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(verifier))));
}
