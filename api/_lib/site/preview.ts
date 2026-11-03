/**
 * Staff preview links (/site/… on the app's own address). A link carries an expiry and
 * an HMAC of it; opening one sets a cookie limited to /site for the same 30 minutes.
 * The key is derived from the server's own secret and never leaves the server.
 */
const encoder = new TextEncoder();
export const PREVIEW_COOKIE = 'site_preview';
export const PREVIEW_TTL_MS = 30 * 60 * 1000;

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(`site-preview:v1:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

const toBase64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function fromBase64Url(text: string): Uint8Array {
  const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function signPreview(secret: string, nowMs: number, ttlMs = PREVIEW_TTL_MS): Promise<string> {
  const expiry = Math.floor((nowMs + ttlMs) / 1000).toString(36);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(expiry)));
  return `${expiry}.${toBase64Url(signature)}`;
}

/** True for a link this server signed that has not expired (and expires within two hours). */
export async function verifyPreview(secret: string, token: string | null | undefined, nowMs: number): Promise<boolean> {
  const m = /^([0-9a-z]{1,12})\.([A-Za-z0-9_-]{43})$/.exec(token ?? '');
  if (!m) return false;
  const expiresAt = parseInt(m[1]!, 36) * 1000;
  if (!(expiresAt > nowMs) || expiresAt - nowMs > 2 * 60 * 60 * 1000) return false;
  return crypto.subtle.verify('HMAC', await hmacKey(secret), fromBase64Url(m[2]!), encoder.encode(m[1]!));
}

export function previewCookie(token: string, maxAgeSeconds = PREVIEW_TTL_MS / 1000): string {
  return `${PREVIEW_COOKIE}=${token}; Path=/site; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.floor(maxAgeSeconds)}`;
}

export function readCookie(req: Request, name: string): string | null {
  const m = (req.headers.get('cookie') ?? '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? m[1]! : null;
}

/** A visitor's address, kept only as a keyed hash, for the request limits. */
export async function addressHash(secret: string, address: string): Promise<string | null> {
  if (!address) return null;
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`site-address:v1:${secret}:${address}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
