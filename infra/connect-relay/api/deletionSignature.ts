// The connect relay's signed deletion requests (docs/marketing/providers/meta-data-deletion.md §4).
// A copy of api/_lib/platformData/signature.ts (this package deploys alone); both test the same vector.
//
//   key       = HMAC-SHA256(APP_CONNECT_STATE_SECRET, "wassel/platform-data-deletion/v1")
//   header    X-Wassel-Deletion-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(key, "<t>.<raw body>")>
//   tolerance 300 seconds either way
//
// The derived key keeps these signatures apart from the Connect state tokens signed with the same secret.

export const DELETION_SIGNATURE_HEADER = 'X-Wassel-Deletion-Signature';
export const DELETION_KEY_LABEL = 'wassel/platform-data-deletion/v1';
export const DELETION_SIGNATURE_TOLERANCE_SECONDS = 300;

const encoder = new TextEncoder();

async function hmac(key: Uint8Array | string, message: string): Promise<Uint8Array> {
  const raw = typeof key === 'string' ? encoder.encode(key) : key;
  const imported = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', imported, encoder.encode(message)));
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return difference === 0;
}

export function deletionKey(secret: string): Promise<Uint8Array> {
  if (!secret) throw new Error('deletion_key_missing');
  return hmac(secret, DELETION_KEY_LABEL);
}

export async function signDeletionBody(secret: string, body: string, nowSeconds = Math.floor(Date.now() / 1000)): Promise<string> {
  const signature = hex(await hmac(await deletionKey(secret), `${nowSeconds}.${body}`));
  return `t=${nowSeconds},v1=${signature}`;
}

export async function verifyDeletionSignature(
  secret: string,
  header: string | null,
  body: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!secret || !header || header.length > 200) return false;
  const match = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header);
  if (!match) return false;
  const timestamp = Number(match[1]);
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowSeconds - timestamp) > DELETION_SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = hex(await hmac(await deletionKey(secret), `${timestamp}.${body}`));
  return sameText(expected, match[2]!);
}

function hexText(bytes: ArrayBuffer): string {
  return hex(new Uint8Array(bytes));
}

/**
 * The confirmation code for one platform request: the first 20 hex characters of HMAC-SHA256(key,
 * "<platform>:<user id>:<issued_at>"). The same request always gets the same code, so a retry or a replay
 * (scripts/fleet/meta-data-deletion-replay.mjs) finds the first result. No company or id can be read from it.
 */
export async function deletionConfirmationCode(secret: string, platform: 'meta', userId: string, issuedAt: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', await deletionKey(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hexText(await crypto.subtle.sign('HMAC', key, encoder.encode(`${platform}:${userId}:${issuedAt}`))).slice(0, 20);
}
