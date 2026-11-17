import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SupabaseClient } from '@supabase/supabase-js';

/** Shared request plumbing for the B14 TikTok and Snapchat routes (the Google route's pattern). */
export class AdRouteError extends Error {
  constructor(readonly status: number, readonly code: string, readonly extra: Record<string, unknown> = {}) {
    super(code);
    this.name = 'AdRouteError';
  }
}

export const NO_STORE = { 'Cache-Control': 'no-store' };
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const EXTERNAL_ID = /^[A-Za-z0-9_-]{1,100}$/;
const BODY_LIMIT = 8192;

export function invalid(code = 'invalid_request'): never {
  throw new AdRouteError(400, code);
}

export function exact(body: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(body).length !== keys.length || Object.keys(body).some(key => !keys.includes(key))) invalid();
}

export function text(value: unknown, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) invalid();
  return value.trim();
}

export function externalId(value: unknown): string {
  if (typeof value !== 'string' || !EXTERNAL_ID.test(value)) invalid();
  return value;
}

/** A positive amount in the account's major unit with at most two decimals. */
export function amount(value: unknown, minimum: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value >= 10_000_000
    || Math.abs(Math.round(value * 100) - value * 100) > 0.000001) invalid('invalid_lifetime_budget');
  return value;
}

/** Riyadh wall time "YYYY-MM-DD HH:MM:SS" (UTC+3, no daylight saving) as a UTC ISO timestamp. */
export function riyadhWallTime(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) invalid();
  const [day, time] = value.split(' ') as [string, string];
  const midnight = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== day
    || Number(time.slice(0, 2)) > 23 || Number(time.slice(3, 5)) > 59 || Number(time.slice(6, 8)) > 59) invalid();
  return new Date(Date.parse(`${day}T${time}+03:00`)).toISOString();
}

export function schedule(start: unknown, end: unknown, now: number): { start: string; end: string } {
  const from = riyadhWallTime(start);
  const to = riyadhWallTime(end);
  if (Date.parse(from) >= Date.parse(to) || Date.parse(to) <= now) invalid('invalid_schedule');
  return { start: from, end: to };
}

export function httpsLink(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048) invalid();
  let url: URL;
  try { url = new URL(value); } catch { invalid(); }
  if (url!.protocol !== 'https:' || url!.username || url!.password || url!.hash) invalid();
  return url!.href;
}

export async function jsonBody(req: Request): Promise<Record<string, unknown>> {
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) invalid();
  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > BODY_LIMIT) throw new AdRouteError(413, 'body_too_large');
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { invalid('invalid_json'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) invalid();
  return parsed as Record<string, unknown>;
}

/** The Wassel campaign the caller can read (row security decides), by name. */
export async function readableCampaign(caller: SupabaseClient, campaignId: string): Promise<string> {
  if (!UUID.test(campaignId)) throw new AdRouteError(403, 'campaign_not_readable');
  const readable = await caller.from('mos_campaigns').select('id,name,archived_at').eq('id', campaignId).is('archived_at', null).maybeSingle();
  if (readable.error) throw new AdRouteError(503, 'campaign_unavailable');
  const name = (readable.data as { name?: unknown } | null)?.name;
  if (typeof name !== 'string') throw new AdRouteError(403, 'campaign_not_readable');
  return name;
}

/** Riyadh's calendar day for a timestamp. */
export function riyadhDay(timestamp: number): string {
  return new Date(timestamp + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function nodeHandler(handler: (req: Request) => Promise<Response>, path: string) {
  return async (req: IncomingMessage & { body?: unknown }, res: ServerResponse): Promise<void> => {
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) if (value) headers.set(key, Array.isArray(value) ? value.join(',') : value);
    let raw: string | undefined;
    if (req.method === 'POST') {
      if (req.body !== undefined) raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
      else {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > BODY_LIMIT) { res.statusCode = 413; res.end(); return; }
          chunks.push(chunk);
        }
        raw = Buffer.concat(chunks).toString('utf8');
      }
      if (Buffer.byteLength(raw ?? '') > BODY_LIMIT) { res.statusCode = 413; res.end(); return; }
    }
    const response = await handler(new Request(new URL(req.url ?? path, 'https://app.invalid'), { method: req.method, headers, body: raw }));
    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.end(await response.text());
  };
}
