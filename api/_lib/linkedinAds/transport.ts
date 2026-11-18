// LinkedIn Marketing API transport (docs/marketing/platforms/linkedin.md, "Ads writes"). Built to the published
// 202610 spec, not observed live. URLs are passed as built, so Rest.li parentheses stay unencoded.
import { LINKEDIN_API_VERSION } from '../../../src/lib/isolation/linkedinAdsWasselPays.js';

export interface LinkedinRequest {
  signal?: AbortSignal;
  method: 'GET' | 'POST';
  url: string;
  token: string;
  restliMethod?: 'PARTIAL_UPDATE' | 'BATCH_CREATE';
  body?: Record<string, unknown>;
}

export interface LinkedinResponse {
  status: number;
  body: unknown;
  /** The `x-restli-id` response header: where LinkedIn returns a created campaign's id. */
  restliId: string | null;
}

export type LinkedinTransport = (request: LinkedinRequest) => Promise<LinkedinResponse>;
export type LinkedinPermit = (url: URL, method: string, accountId: string, body?: Record<string, unknown>) => Promise<boolean>;

export class LinkedinProviderError extends Error {
  /** unclear: LinkedIn may have acted; nothing is retried blindly. */
  constructor(readonly unclear: boolean, message: string, readonly status = 0) {
    super(message);
    this.name = 'LinkedinProviderError';
  }
}

export async function linkedinTransport(request: LinkedinRequest): Promise<LinkedinResponse> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${request.token}`,
    'Linkedin-Version': LINKEDIN_API_VERSION,
    'X-Restli-Protocol-Version': '2.0.0',
  };
  if (request.restliMethod) headers['X-RestLi-Method'] = request.restliMethod;
  if (request.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(request.url, {
    method: request.method,
    headers,
    ...(request.body !== undefined ? { body: JSON.stringify(request.body) } : {}),
    redirect: 'manual',
    signal: request.signal ? AbortSignal.any([request.signal, AbortSignal.timeout(request.method === 'GET' ? 15_000 : 45_000)]) : AbortSignal.timeout(request.method === 'GET' ? 15_000 : 45_000),
  });
  const text = await response.text().catch(() => '');
  let body: unknown = null;
  if (text) { try { body = JSON.parse(text); } catch { body = null; } }
  return { status: response.status, body, restliId: response.headers.get('x-restli-id') };
}

export const LINKEDIN_API = 'https://api.linkedin.com/rest';

export function accountUrn(accountId: string): string {
  return `urn:li:sponsoredAccount:${accountId}`;
}

/** A Rest.li `List(...)` of one URN, its colons encoded as in the docs' samples. */
export function encodedList(urn: string): string {
  return `List(${encodeURIComponent(urn)})`;
}

/** LinkedIn dateRange in UTC days, inclusive (ads-reporting). */
export function dateRange(from: string, to: string): string {
  const part = (day: string) => {
    const [year, month, date] = day.split('-').map(Number);
    return `(year:${year},month:${month},day:${date})`;
  };
  return `(start:${part(from)},end:${part(to)})`;
}

export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/**
 * Sends one permitted request and classifies the answer. A refused permit or a definite 4xx is `unclear: false`;
 * a network failure, 429 or 5xx is `unclear: true`.
 */
export async function linkedinSend(
  transport: LinkedinTransport,
  permit: LinkedinPermit,
  request: LinkedinRequest,
  accountId: string,
): Promise<LinkedinResponse> {
  let permitted = false;
  try { permitted = await permit(new URL(request.url), request.method, accountId, request.body); }
  catch { throw new LinkedinProviderError(false, 'LinkedIn egress could not be checked; nothing was sent.'); }
  if (!permitted) throw new LinkedinProviderError(false, 'LinkedIn egress was refused for this ad account and reviewed path.');
  let response: LinkedinResponse;
  try { response = await transport(request); }
  catch { throw new LinkedinProviderError(true, 'LinkedIn did not give a clear answer. Reconcile before any retry.'); }
  if (response.status >= 500 || response.status === 429) {
    throw new LinkedinProviderError(true, 'LinkedIn did not confirm the outcome. Nothing will be sent again blindly.', response.status);
  }
  if (response.status < 200 || response.status >= 300) {
    throw new LinkedinProviderError(false, 'LinkedIn refused this request. Review access, budget, schedule and the post.', response.status);
  }
  return response;
}

/** UTC calendar day of a timestamp. LinkedIn reporting days are UTC. */
export function utcDay(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Parses an adAnalytics element's UTC day from `dateRange.start`. */
export function analyticsDay(element: Record<string, unknown>): string | null {
  const start = record(record(element.dateRange).start);
  const year = Number(start.year), month = Number(start.month), day = Number(start.day);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  const value = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value ? value : null;
}

/** `costInLocalCurrency` is a BigDecimal string (ads-reporting-schema). */
export function localCost(value: unknown): number | null {
  if (value === undefined || value === null) return 0;
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export function count(value: unknown): number | null {
  if (value === undefined || value === null) return 0;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** The campaign id in an analytics pivot value `urn:li:sponsoredCampaign:{id}`. */
export function pivotCampaign(element: Record<string, unknown>): string | null {
  const values = element.pivotValues;
  if (!Array.isArray(values) || values.length !== 1 || typeof values[0] !== 'string') return null;
  return values[0].match(/^urn:li:sponsoredCampaign:(\d{1,20})$/)?.[1] ?? null;
}
