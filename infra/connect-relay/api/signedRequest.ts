// Meta's signed_request, as the Data Deletion Request Callback documentation parses it
// (docs/marketing/providers/meta-data-deletion.md §2):
//   <base64url signature>.<base64url JSON payload>
//   signature = HMAC-SHA256(app secret, the encoded payload string), raw bytes
//   payload   = { algorithm: "HMAC-SHA256", expires, issued_at, user_id }

export interface MetaSignedRequest {
  algorithm: 'HMAC-SHA256';
  user_id: string;
  issued_at: number;
}

export class SignedRequestError extends Error {
  constructor(public readonly reason: 'malformed' | 'bad_signature' | 'wrong_algorithm' | 'missing_user') {
    super(reason);
    this.name = 'SignedRequestError';
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const MAX_LENGTH = 8192;

function decodeBase64Url(value: string): Uint8Array {
  if (!value || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) throw new SignedRequestError('malformed');
  try {
    const binary = atob(value.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(binary, character => character.charCodeAt(0));
  } catch {
    throw new SignedRequestError('malformed');
  }
}

async function hmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a[index]! ^ b[index]!;
  return difference === 0;
}

/** Verifies the signature before reading anything from the payload. Never logs the request or the secret. */
export async function parseMetaSignedRequest(signedRequest: string, appSecret: string): Promise<MetaSignedRequest> {
  if (!appSecret) throw new Error('META_APP_SECRET is required.');
  if (typeof signedRequest !== 'string' || signedRequest.length > MAX_LENGTH) throw new SignedRequestError('malformed');
  const parts = signedRequest.split('.');
  if (parts.length !== 2) throw new SignedRequestError('malformed');
  const [encodedSignature, encodedPayload] = parts as [string, string];
  const signature = decodeBase64Url(encodedSignature);
  decodeBase64Url(encodedPayload);
  if (!sameBytes(signature, await hmacSha256(appSecret, encodedPayload))) throw new SignedRequestError('bad_signature');

  let payload: unknown;
  try {
    payload = JSON.parse(decoder.decode(decodeBase64Url(encodedPayload)));
  } catch {
    throw new SignedRequestError('malformed');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new SignedRequestError('malformed');
  const fields = payload as Record<string, unknown>;
  if (typeof fields.algorithm !== 'string' || fields.algorithm.toUpperCase() !== 'HMAC-SHA256') throw new SignedRequestError('wrong_algorithm');
  if (typeof fields.user_id !== 'string' || !/^[0-9]{1,32}$/.test(fields.user_id)) throw new SignedRequestError('missing_user');
  const issuedAt = typeof fields.issued_at === 'number' && Number.isSafeInteger(fields.issued_at) && fields.issued_at > 0 ? fields.issued_at : null;
  if (issuedAt === null) throw new SignedRequestError('malformed');
  return { algorithm: 'HMAC-SHA256', user_id: fields.user_id, issued_at: issuedAt };
}
