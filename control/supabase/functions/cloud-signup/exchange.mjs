/**
 * wd-control's official WhatsApp sign-up exchange (docs/whatsapp/official-platform.md, "Step 8").
 *
 * A company deployment posts the one-time Embedded Signup code it received from Meta's pop-up.
 * This service alone holds the Wassel Messaging app secret, so it alone can swap that code for the
 * client's business token (Meta's documented `GET /<version>/oauth/access_token` with `client_id`,
 * `client_secret` and `code`, docs/whatsapp/providers/meta-whatsapp.md section 2). The token goes
 * back once, server to server, to the deployment that asked; that deployment writes it into its own
 * Vault at once (`app_whatsapp_cloud_token_store`). The browser only ever sees the line's ids.
 *
 * wd-control stores nothing here: no code, no token, no company database credential. A company is
 * known by its registered origin in `fleet_companies`, and every request is signed with that company's
 * own key (hex HMAC-SHA256 over `<x-wassel-timestamp>.<raw body>`, five-minute window), the same
 * scheme as the line service (control/whatsapp/lib/security.mjs). One company's key cannot speak for
 * another, because the key is looked up from the origin the request names.
 *
 * Plain Web Crypto and fetch only, so the same file runs in the Deno Edge Function and in node:test.
 * Built to Meta's published spec, not observed live.
 */

export const GRAPH_VERSION = 'v27.0';
export const GRAPH_TOKEN_URL = `https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`;
export const EXCHANGE_PATH = '/v1/cloud-signup/exchange';
export const HEALTH_PATH = '/v1/cloud-signup/health';
/** The Vault name of a company's signing key; the line service uses the same value. */
export const companyKeyName = (slug) => `line_service/${slug}`;

const MAX_BODY = 4096;
const WINDOW_MS = 300_000;
const META_ID = /^[0-9]{5,30}$/;
// Meta does not document the code's alphabet or length; refuse only what cannot be a token code.
const CODE = /^[A-Za-z0-9._~+/=-]{8,2048}$/;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const encoder = new TextEncoder();

function reply(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

/** The request path as Supabase serves it (`/cloud-signup/...` or `/functions/v1/cloud-signup/...`). */
export function routeOf(pathname) {
  // Supabase hands the function its path without `/functions/v1`; a custom domain may keep it.
  if (pathname === '/cloud-signup/exchange' || pathname.endsWith(EXCHANGE_PATH)) return 'exchange';
  if (pathname === '/cloud-signup/health' || pathname.endsWith(HEALTH_PATH)) return 'health';
  return null;
}

/** An https origin with nothing else, or null. */
export function originOnly(value) {
  if (typeof value !== 'string' || value.length > 300) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
    return url.origin;
  } catch {
    return null;
  }
}

function hexBytes(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/i.test(value)) return null;
  const bytes = new Uint8Array(32);
  for (let index = 0; index < 32; index += 1) bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

/** Constant-time check of the company's signature (crypto.subtle.verify compares internally). */
export async function verifySignature({ secret, timestamp, signature, rawBody, now }) {
  if (typeof secret !== 'string' || secret.length === 0 || typeof rawBody !== 'string') return false;
  if (typeof timestamp !== 'string' || !/^\d{10}$/.test(timestamp)) return false;
  if (Math.abs(now - Number(timestamp) * 1000) > WINDOW_MS) return false;
  const presented = hexBytes(signature);
  if (!presented) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, presented, encoder.encode(`${timestamp}.${rawBody}`));
}

/** The same scheme from the company's side; used by tests and by the company's readiness check. */
export async function signFor(secret, timestamp, rawBody) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestamp}.${rawBody}`)));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function readBody(request) {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_BODY) return null;
  const text = await request.text();
  return encoder.encode(text).length > MAX_BODY ? null : text;
}

/**
 * Which company is asking, and is it really that company? Returns the company's slug or an error
 * response. Unknown companies, inactive ones, missing keys and bad signatures all answer 401 with
 * no detail, so the answer never tells a stranger which companies exist.
 */
async function authenticate(request, rawBody, deps) {
  const origin = originOnly(request.headers.get('x-wassel-company'));
  const refused = reply(401, { error: 'unauthorized' });
  if (!origin) return { refused };
  let company;
  try { company = await deps.resolveCompany(origin); } catch { return { refused: reply(503, { error: 'unavailable' }) }; }
  if (!company || company.status !== 'active' || !SLUG.test(company.slug ?? '')) return { refused };
  let secret;
  try { secret = await deps.resolveSecret(companyKeyName(company.slug)); } catch { return { refused: reply(503, { error: 'unavailable' }) }; }
  const valid = await verifySignature({
    secret,
    timestamp: request.headers.get('x-wassel-timestamp'),
    signature: request.headers.get('x-wassel-signature'),
    rawBody,
    now: deps.now(),
  });
  return valid ? { slug: company.slug } : { refused };
}

function metaCode(body) {
  const code = body && typeof body === 'object' && body.error && typeof body.error === 'object' ? body.error.code : null;
  return typeof code === 'number' && Number.isInteger(code) ? code : null;
}

/** Meta's documented code exchange. The secret travels only in this one server-to-server GET. */
export async function exchangeCode({ code, appId, appSecret, fetch: send }) {
  const url = new URL(GRAPH_TOKEN_URL);
  url.searchParams.set('client_id', appId);
  url.searchParams.set('client_secret', appSecret);
  url.searchParams.set('code', code);
  let response;
  try {
    response = await send(url.toString(), { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { Accept: 'application/json' } });
  } catch {
    return { ok: false, status: 504, meta_code: null };
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) return { ok: false, status: 502, meta_code: metaCode(body) };
  const token = body && typeof body === 'object' ? body.access_token : null;
  if (typeof token !== 'string' || token.length < 8) return { ok: false, status: 502, meta_code: null };
  return { ok: true, access_token: token, token_type: typeof body.token_type === 'string' ? body.token_type : 'bearer' };
}

/**
 * The whole service. `deps`: env (a get(name) function), resolveCompany(origin) -> {slug, status} | null,
 * resolveSecret(name) -> string | null, fetch, now() -> ms, log(message, detail) for redacted events.
 */
export async function handleCloudSignup(request, deps) {
  const env = (name) => deps.env(name) ?? '';
  const log = deps.log ?? (() => undefined);
  const route = routeOf(new URL(request.url).pathname);
  if (!route) return reply(404, { error: 'not found' });
  const enabled = env('CLOUD_SIGNUP_EXCHANGE_ENABLED') === 'true';

  if (route === 'health') {
    if (request.method !== 'GET') return reply(405, { error: 'method not allowed' });
    // The company signs an empty body; a verified answer proves the two keys match without showing either.
    const auth = await authenticate(request, '', deps);
    if (auth.refused) return auth.refused;
    return reply(200, {
      ok: true,
      service: 'cloud-signup',
      graph_version: GRAPH_VERSION,
      exchange_enabled: enabled,
      meta_app_id: META_ID.test(env('META_APP_ID')),
      meta_app_secret: env('META_APP_SECRET').length > 0,
      company_key: 'verified',
    });
  }

  if (request.method !== 'POST') return reply(405, { error: 'method not allowed' });
  if (!enabled) return reply(503, { error: 'exchange off' });
  const rawBody = await readBody(request);
  if (rawBody === null) return reply(413, { error: 'body too large' });
  const auth = await authenticate(request, rawBody, deps);
  if (auth.refused) return auth.refused;

  let input;
  try { input = JSON.parse(rawBody); } catch { return reply(400, { error: 'invalid body' }); }
  const keys = input && typeof input === 'object' && !Array.isArray(input) ? Object.keys(input).sort().join(',') : '';
  if (keys !== 'code,phone_number_id,waba_id' || !CODE.test(input.code) || !META_ID.test(input.waba_id) || !META_ID.test(input.phone_number_id)) {
    return reply(400, { error: 'invalid body' });
  }
  const appId = env('META_APP_ID');
  const appSecret = env('META_APP_SECRET');
  if (!META_ID.test(appId) || !appSecret) return reply(503, { error: 'not configured' });

  const result = await exchangeCode({ code: input.code, appId, appSecret, fetch: deps.fetch });
  // Ids only: never the code, the token or the secret.
  log('cloud-signup exchange', { company: auth.slug, waba_id: input.waba_id, phone_number_id: input.phone_number_id, ok: result.ok, meta_code: result.ok ? null : result.meta_code });
  if (!result.ok) return reply(result.status, { error: 'exchange failed', meta_code: result.meta_code });
  return reply(200, {
    access_token: result.access_token,
    token_type: result.token_type,
    waba_id: input.waba_id,
    phone_number_id: input.phone_number_id,
  });
}
