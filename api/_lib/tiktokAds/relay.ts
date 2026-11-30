// The TikTok ads relay (src/lib/isolation/tiktokAdsRelay.ts explains why it exists). Edge-safe: Web Crypto only,
// because the Connect callback that swaps TikTok's advertiser code runs on the edge runtime.
//
//   caller (Mumbai)   permits the TikTok request as before, then POSTs one signed envelope to
//                     <APP_ORIGIN>/api/tiktok-ads-relay instead of calling TikTok
//   relay  (sin1)     checks the signature, the time and the host, sends the request through its own
//                     network guard and returns TikTok's status and body unchanged
//
//   key        HMAC-SHA256(APP_CONNECT_STATE_SECRET, "wassel/tiktok-ads-relay/v1")
//   signature  base64url HMAC-SHA256(key, the exact envelope text), header x-wassel-relay-signature
//   envelope   {"v":1,"ts":<ms>,"method":"GET"|"POST","url":"https://business-api.tiktok.com/open_api/…",
//               "headers":{"access-token"?,"content-type"?},"body":<string>|null}
//   window     60 seconds either way
//
// The derived key keeps these signatures apart from the Connect state tokens and the TikTok media links signed
// with the same secret. Only this deployment holds it, so the relay is not an open proxy: it carries nothing
// but this deployment's own TikTok ads requests, to TikTok's two ads hosts, and stores nothing.

import { deploymentOrigin } from '../../../src/lib/isolation/deployment.js';
import {
  isTikTokAdsHost, TIKTOK_ADS_HOSTS, TIKTOK_ADS_RELAY_PATH, tiktokAdsRelayEnabled, tiktokAdsRelayNeeded,
} from '../../../src/lib/isolation/tiktokAdsRelay.js';

export const TIKTOK_ADS_RELAY_KEY_LABEL = 'wassel/tiktok-ads-relay/v1';
export const TIKTOK_ADS_RELAY_SIGNATURE_HEADER = 'x-wassel-relay-signature';
export const TIKTOK_ADS_RELAY_WINDOW_MS = 60_000;
/** A paused create is a few kilobytes; nothing larger has a reason to cross. */
export const TIKTOK_ADS_RELAY_REQUEST_LIMIT = 256 * 1024;
/** A report page is the largest answer TikTok gives these calls; Vercel answers up to 4.5 MB. */
export const TIKTOK_ADS_RELAY_ANSWER_LIMIT = 4 * 1024 * 1024;

type Environment = Record<string, string | undefined>;
type RelayMethod = 'GET' | 'POST';
const FORWARDED_HEADERS = ['access-token', 'content-type'] as const;

interface RelayEnvelope {
  v: 1;
  ts: number;
  method: RelayMethod;
  url: string;
  headers: Partial<Record<(typeof FORWARDED_HEADERS)[number], string>>;
  body: string | null;
}

interface RelayAnswer {
  status: number;
  contentType: string | null;
  body: string;
}

/** A relayed call that did not come back with TikTok's answer. Callers treat it like a network failure. */
export class TikTokAdsRelayError extends Error {
  constructor(readonly code: string) {
    super(`TikTok ads relay: ${code}`);
    this.name = 'TikTokAdsRelayError';
  }
}

const encoder = new TextEncoder();

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function hmac(key: Uint8Array, message: string): Promise<Uint8Array> {
  const imported = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', imported, encoder.encode(message)));
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return difference === 0;
}

/** The key for relay envelopes only, derived from the Connect secret. */
export function tiktokAdsRelayKey(secret: string): Promise<Uint8Array> {
  return hmac(encoder.encode(secret), TIKTOK_ADS_RELAY_KEY_LABEL);
}

export async function signTikTokAdsRelay(secret: string, envelope: string): Promise<string> {
  return base64url(await hmac(await tiktokAdsRelayKey(secret), envelope));
}

/** Only a clean https URL on one of TikTok's two ads hosts, under its open API. */
function relayableUrl(url: URL): boolean {
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash
    && isTikTokAdsHost(url) && url.pathname.startsWith('/open_api/');
}

function plainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The headers a TikTok ads call carries: its token and a JSON content type, nothing else. */
function forwardedHeaders(init: RequestInit | undefined): RelayEnvelope['headers'] {
  const headers = new Headers(init?.headers);
  const kept: RelayEnvelope['headers'] = {};
  for (const [name, value] of headers) {
    if (!(FORWARDED_HEADERS as readonly string[]).includes(name)) throw new TikTokAdsRelayError('header_refused');
    kept[name as (typeof FORWARDED_HEADERS)[number]] = value;
  }
  return kept;
}

function answerResponse(answer: RelayAnswer): Response {
  const empty = answer.status === 204 || answer.status === 205 || answer.status === 304;
  return new Response(empty ? null : answer.body, {
    status: answer.status,
    headers: answer.contentType ? { 'content-type': answer.contentType } : {},
  });
}

export interface TikTokAdsRelayClientOptions {
  env?: Environment;
  origin?: () => string | null;
  now?: () => number;
}

/**
 * Wraps the deployment's fetch (api/_lib/networkIsolation.ts, beneath the network guard, so the TikTok request is
 * permitted on its real address first). A request to TikTok's ads hosts from a function outside sin1 goes to the
 * relay; every other request, and every request off Vercel, goes to `original` unchanged.
 */
export function relayTikTokAds(original: typeof fetch, options: TikTokAdsRelayClientOptions = {}): typeof fetch {
  return async (input, init) => {
    if (input instanceof Request) {
      if (isTikTokAdsHost(new URL(input.url)) && tiktokAdsRelayNeeded(options.env ?? process.env)) throw new TikTokAdsRelayError('request_object_refused');
      return original(input, init);
    }
    let url: URL;
    try { url = new URL(String(input)); } catch { return original(input, init); }
    const env = options.env ?? process.env;
    if (!isTikTokAdsHost(url) || !tiktokAdsRelayNeeded(env)) return original(input, init);
    if (!relayableUrl(url)) throw new TikTokAdsRelayError('address_refused');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'POST') throw new TikTokAdsRelayError('method_refused');
    const body = init?.body ?? null;
    if (body !== null && typeof body !== 'string') throw new TikTokAdsRelayError('body_refused');
    if (method === 'GET' && body !== null) throw new TikTokAdsRelayError('body_refused');
    const secret = env.APP_CONNECT_STATE_SECRET;
    const origin = (options.origin ?? deploymentOrigin)();
    if (!secret || !origin) throw new TikTokAdsRelayError('not_configured');
    const envelope: RelayEnvelope = {
      v: 1, ts: (options.now ?? Date.now)(), method, url: url.toString(), headers: forwardedHeaders(init), body,
    };
    const text = JSON.stringify(envelope);
    if (encoder.encode(text).length > TIKTOK_ADS_RELAY_REQUEST_LIMIT) throw new TikTokAdsRelayError('request_too_large');
    const response = await original(new URL(TIKTOK_ADS_RELAY_PATH, origin), {
      method: 'POST',
      // text/plain: Vercel's Node runtime hands a JSON body over parsed, and the signature is over the exact text.
      headers: { 'content-type': 'text/plain; charset=utf-8', [TIKTOK_ADS_RELAY_SIGNATURE_HEADER]: await signTikTokAdsRelay(secret, text) },
      body: text,
      redirect: 'manual',
      ...(init?.signal ? { signal: init.signal } : {}),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new TikTokAdsRelayError(`relay_status_${response.status}`);
    }
    const answer = await response.json().catch(() => null) as unknown;
    if (!plainRecord(answer) || !Number.isInteger(answer.status) || (answer.status as number) < 200 || (answer.status as number) > 599
      || typeof answer.body !== 'string' || !(answer.contentType === null || typeof answer.contentType === 'string')) {
      throw new TikTokAdsRelayError('relay_answer_invalid');
    }
    return answerResponse(answer as unknown as RelayAnswer);
  };
}

export interface TikTokAdsRelayHandlerOptions {
  env?: Environment;
  /** TikTok ads on for this deployment (tests pass their own). */
  enabled?: () => boolean;
  /** The deployment's guarded fetch; the TikTok permits run again here, on the real address. */
  fetch?: typeof fetch;
  now?: () => number;
}

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const refuse = (status: number, code: string) => reply(status, { error: code, code });

function parseEnvelope(text: string): RelayEnvelope | null {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  if (!plainRecord(value)) return null;
  const keys = Object.keys(value).sort().join(',');
  if (keys !== 'body,headers,method,ts,url,v' || value.v !== 1 || !Number.isSafeInteger(value.ts)) return null;
  if (value.method !== 'GET' && value.method !== 'POST') return null;
  if (typeof value.url !== 'string' || !(value.body === null || typeof value.body === 'string')) return null;
  if (value.method === 'GET' && value.body !== null) return null;
  if (!plainRecord(value.headers)) return null;
  for (const [name, header] of Object.entries(value.headers)) {
    if (!(FORWARDED_HEADERS as readonly string[]).includes(name) || typeof header !== 'string') return null;
    if (name === 'content-type' && header !== 'application/json') return null;
    if (name === 'access-token' && (!header || header.length > 1024 || /[\r\n]/.test(header))) return null;
  }
  return value as unknown as RelayEnvelope;
}

/**
 * POST /api/tiktok-ads-relay (api/tiktok-ads-relay.ts, sin1 only). Answers 200 with TikTok's status, content type
 * and body, or an error of its own: 405 not a POST, 503 off or misplaced or not configured, 413 too large,
 * 401 unsigned or stale, 400 not a TikTok ads request, 502 TikTok did not answer.
 */
export async function handleTikTokAdsRelay(req: Request, options: TikTokAdsRelayHandlerOptions = {}): Promise<Response> {
  const env = options.env ?? process.env;
  if (req.method !== 'POST') return refuse(405, 'method_not_allowed');
  if (!(options.enabled ?? (() => tiktokAdsRelayEnabled(env)))()) return refuse(503, 'tiktok_ads_relay_disabled');
  // Outside sin1 the request would be relayed again: refuse instead of looping.
  if (tiktokAdsRelayNeeded(env)) return refuse(503, 'tiktok_ads_relay_wrong_region');
  const secret = env.APP_CONNECT_STATE_SECRET;
  if (!secret) return refuse(503, 'tiktok_ads_relay_not_configured');
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > TIKTOK_ADS_RELAY_REQUEST_LIMIT) return refuse(413, 'request_too_large');
  const text = await req.text();
  if (encoder.encode(text).length > TIKTOK_ADS_RELAY_REQUEST_LIMIT) return refuse(413, 'request_too_large');
  const signature = req.headers.get(TIKTOK_ADS_RELAY_SIGNATURE_HEADER) ?? '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(signature) || !sameText(signature, await signTikTokAdsRelay(secret, text))) {
    return refuse(401, 'bad_signature');
  }
  const envelope = parseEnvelope(text);
  if (!envelope) return refuse(400, 'bad_envelope');
  if (Math.abs((options.now ?? Date.now)() - envelope.ts) > TIKTOK_ADS_RELAY_WINDOW_MS) return refuse(401, 'stale_envelope');
  let url: URL;
  try { url = new URL(envelope.url); } catch { return refuse(400, 'bad_envelope'); }
  if (!relayableUrl(url) || !TIKTOK_ADS_HOSTS.includes(url.hostname)) return refuse(400, 'address_refused');
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(url, {
      method: envelope.method,
      headers: envelope.headers,
      ...(envelope.body !== null ? { body: envelope.body } : {}),
      redirect: 'manual',
      // Just inside the caller's own 15 s / 45 s limits, so the caller hears TikTok's answer or this one.
      signal: AbortSignal.timeout(envelope.method === 'GET' ? 14_000 : 44_000),
    });
  } catch (error) {
    const refused = error instanceof Error && error.message.startsWith('External network actions are disabled');
    return refuse(refused ? 503 : 502, refused ? 'egress_refused' : 'tiktok_unreachable');
  }
  const body = await response.text().catch(() => null);
  if (body === null) return refuse(502, 'tiktok_unreachable');
  if (encoder.encode(body).length > TIKTOK_ADS_RELAY_ANSWER_LIMIT) return refuse(502, 'tiktok_answer_too_large');
  return reply(200, { status: response.status, contentType: response.headers.get('content-type'), body } satisfies RelayAnswer);
}

interface NodeRequest extends AsyncIterable<Uint8Array> {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface NodeResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/** The relay's Node adapter: the exact body text (up to the request limit) reaches the handler unchanged. */
export function relayNodeRoute(handler: (req: Request) => Promise<Response>) {
  return async (req: NodeRequest, res: NodeResponse): Promise<void> => {
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) if (value) headers.set(key, Array.isArray(value) ? value.join(',') : value);
    let raw: string | undefined;
    if (req.method === 'POST') {
      if (typeof req.body === 'string') raw = req.body;
      else if (req.body instanceof Uint8Array) raw = new TextDecoder().decode(req.body);
      else if (req.body !== undefined && req.body !== null) raw = JSON.stringify(req.body);
      else {
        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > TIKTOK_ADS_RELAY_REQUEST_LIMIT) { res.statusCode = 413; res.end(); return; }
          chunks.push(chunk);
        }
        const joined = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.length; }
        raw = new TextDecoder().decode(joined);
      }
      if (encoder.encode(raw).length > TIKTOK_ADS_RELAY_REQUEST_LIMIT) { res.statusCode = 413; res.end(); return; }
    }
    headers.delete('content-length');
    const response = await handler(new Request(new URL(req.url ?? TIKTOK_ADS_RELAY_PATH, 'https://app.invalid'), { method: req.method, headers, body: raw }));
    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.end(await response.text());
  };
}
