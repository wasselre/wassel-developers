// Buffer is imported, not taken from the global: the line-orders Edge Function runs this file under Deno.
import { Buffer } from 'node:buffer';
import { createHmac, timingSafeEqual } from 'node:crypto';

const SENSITIVE = /(password|secret|token|authorization|api[-_]?key|^code$|^pin$|coupon_code)/i;

export function redact(value, key = '') {
  if (SENSITIVE.test(key)) return '[redacted]';
  if (Array.isArray(value)) return value.map(item => redact(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redact(item, name)]));
  }
  return value;
}

export function signatureFor(secret, timestamp, rawBody) {
  if (typeof secret !== 'string' || secret.length === 0) throw new Error('A signing key is required');
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

export function signedHeaders(secret, rawBody, now = Date.now()) {
  const timestamp = Math.floor(now / 1000).toString();
  return {
    'content-type': 'application/json',
    'x-wassel-timestamp': timestamp,
    'x-wassel-signature': signatureFor(secret, timestamp, rawBody),
  };
}

export function verifyWasselSignature({ rawBody, timestamp, signature, secret, now = Date.now() }) {
  if (typeof rawBody !== 'string' || typeof secret !== 'string' || secret.length === 0) return false;
  if (typeof timestamp !== 'string' || !/^\d{10}$/.test(timestamp)) return false;
  if (typeof signature !== 'string' || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const at = Number(timestamp) * 1000;
  if (!Number.isFinite(at) || Math.abs(now - at) > 300_000) return false;
  const expected = Buffer.from(signatureFor(secret, timestamp, rawBody), 'hex');
  const presented = Buffer.from(signature, 'hex');
  return expected.length === presented.length && timingSafeEqual(expected, presented);
}

export function httpsUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('A valid HTTPS URL is required'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('A credential-free HTTPS URL is required');
  return url;
}

export function companyCallbackUrl(origin, path) {
  const base = httpsUrl(origin);
  if (base.search || base.pathname !== '/') throw new Error('The company callback origin must be an origin only');
  const url = new URL(path, base);
  if (url.origin !== base.origin) throw new Error('Callback path escapes the company origin');
  return url.toString();
}

export function signedJsonRequest({ url, secret, body, now }) {
  const rawBody = JSON.stringify(body);
  return {
    url: httpsUrl(url).toString(),
    method: 'POST',
    headers: signedHeaders(secret, rawBody, now),
    body: rawBody,
  };
}

export function assertObject(value, label = 'Value') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return value;
}
