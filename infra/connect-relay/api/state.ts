// tiktok_ads: TikTok's advertiser authorization (API for Business), whose redirect carries `auth_code`.
export const RELAY_PLATFORMS = ['meta', 'tiktok', 'snapchat', 'google_ads', 'linkedin', 'x', 'tiktok_ads', 'x_ads'] as const;
export type RelayPlatform = (typeof RELAY_PLATFORMS)[number];

export interface RelayState {
  v: 1;
  origin: string;
  platform: RelayPlatform;
  nonce: string;
  exp: number;
  uid: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function isRelayPlatform(value: unknown): value is RelayPlatform {
  return typeof value === 'string' && (RELAY_PLATFORMS as readonly string[]).includes(value);
}

function encodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBytes(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('invalid_state');
  try {
    const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    if (encodeBytes(bytes) !== value) throw new Error('invalid_state');
    return bytes;
  } catch {
    throw new Error('invalid_state');
  }
}

async function signature(secret: string, value: string): Promise<Uint8Array> {
  if (!secret) throw new Error('invalid_state');
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
}

function validPayload(value: unknown): value is RelayState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const payload = value as Record<string, unknown>;
  return payload.v === 1
    && typeof payload.origin === 'string' && payload.origin.length > 0 && payload.origin.length <= 2048
    && isRelayPlatform(payload.platform)
    && typeof payload.nonce === 'string' && /^[A-Za-z0-9_-]{22}$/.test(payload.nonce)
    && typeof payload.exp === 'number' && Number.isSafeInteger(payload.exp) && payload.exp > 0
    && typeof payload.uid === 'string' && payload.uid.length > 0 && payload.uid.length <= 128;
}

export async function verifyRelayState(
  serialized: string,
  secret: string,
  platform: RelayPlatform,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<RelayState> {
  if (serialized.length > 4096 || serialized.split('.').length !== 2) throw new Error('invalid_state');
  const [encoded, supplied] = serialized.split('.') as [string, string];
  const actual = decodeBytes(supplied);
  const expected = await signature(secret, encoded);
  if (actual.length !== expected.length) throw new Error('invalid_state');
  let difference = 0;
  for (let index = 0; index < actual.length; index += 1) difference |= actual[index]! ^ expected[index]!;
  if (difference !== 0) throw new Error('invalid_state');
  const payload = JSON.parse(decoder.decode(decodeBytes(encoded))) as unknown;
  if (!validPayload(payload) || payload.exp <= nowSeconds || payload.platform !== platform) throw new Error('invalid_state');
  return payload;
}
