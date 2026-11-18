import { connectionToken, createSocialConnectionRequest, permitsSocialAccount } from '../../socialConnections/index.js';
import type { ConnectionMode } from '../billing.js';
import type { AdsAdapterContext } from './types.js';

export interface DirectAdAccount {
  externalId: string;
  token: string;
  timezone?: string;
  mode: ConnectionMode;
}

export interface DirectTransportRequest {
  signal?: AbortSignal;
  method: 'GET' | 'POST' | 'PUT';
  url: string;
  token: string;
  auth: 'bearer' | 'access-token';
  query?: Record<string, string>;
  body?: Record<string, unknown>;
}

export interface DirectTransportResponse {
  status: number;
  body: unknown;
}

export type DirectTransport = (request: DirectTransportRequest) => Promise<DirectTransportResponse>;
export type AdAccountResolver = (externalId: string, ctx: AdsAdapterContext) => Promise<DirectAdAccount>;
export type AdPlatformPermit = (url: URL, method: string, accountExternalId: string, body?: Record<string, unknown>) => Promise<boolean>;

export async function defaultDirectTransport(request: DirectTransportRequest): Promise<DirectTransportResponse> {
  const url = new URL(request.url);
  for (const [key, value] of Object.entries(request.query ?? {})) url.searchParams.set(key, value);
  const response = await fetch(url, {
    method: request.method,
    headers: {
      ...(request.auth === 'bearer' ? { Authorization: `Bearer ${request.token}` } : { 'Access-Token': request.token }),
      ...(request.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(request.body ? { body: JSON.stringify(request.body) } : {}),
    redirect: 'manual',
    signal: request.signal ? AbortSignal.any([request.signal, AbortSignal.timeout(request.method === 'GET' ? 15_000 : 45_000)]) : AbortSignal.timeout(request.method === 'GET' ? 15_000 : 45_000),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function requiredText(value: unknown, label: string, maximum = 375): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) throw new Error(`${label} is required and must be at most ${maximum} characters.`);
  return value.trim();
}

export function optionalText(value: unknown, label: string, maximum = 2048): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return requiredText(value, label, maximum);
}

export function stringArray(value: unknown, label: string, required = true): string[] {
  if (!Array.isArray(value) || (required && value.length === 0) || value.some(item => typeof item !== 'string' || !item.trim())) {
    throw new Error(`${label} must be an array of non-empty strings.`);
  }
  return value.map(item => item.trim());
}

export function safeExternalId(value: string, label = 'External object id'): string {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error(`${label} is invalid.`);
  return value;
}

export function sarNumber(value: unknown, label = 'Lifetime budget'): number {
  const amount = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(amount) || amount <= 0) throw new Error(`${label} must be a positive SAR amount.`);
  return amount;
}

export function validDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

export function checkedRange(range: { from: string; to: string }, maximumDays = 365): void {
  if (!validDay(range.from) || !validDay(range.to) || range.from > range.to) throw new Error('A valid inclusive date range is required.');
  const days = (Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 86_400_000 + 1;
  if (days > maximumDays) throw new Error(`The reporting range cannot exceed ${maximumDays} days.`);
}

export function isoTimestamp(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new Error(`${label} is required.`);
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00.000Z` : value;
  const parsed = Date.parse(normalized);
  if (!Number.isFinite(parsed)) throw new Error(`${label} must be a valid ISO timestamp.`);
  return new Date(parsed).toISOString();
}

export function tiktokTimestamp(value: unknown, label: string): string {
  return isoTimestamp(value, label).replace('T', ' ').replace('.000Z', 'Z').replace(/(?:\.\d{3})?Z$/, '');
}

export function httpsUrl(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new Error(`${label} is required.`);
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error(`${label} must be a public HTTPS URL.`);
  return url.href;
}

export function nonNegativeNumber(value: unknown, label: string): number {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isFinite(number) || number < 0) throw new Error(`${label} is invalid.`);
  return number;
}

export function nonNegativeInteger(value: unknown, label: string): number {
  const number = nonNegativeNumber(value, label);
  if (!Number.isSafeInteger(number)) throw new Error(`${label} must be an integer.`);
  return number;
}

export async function registryAdAccount(platform: 'tiktok' | 'snapchat', externalId: string, ctx: AdsAdapterContext): Promise<DirectAdAccount> {
  safeExternalId(externalId, 'Ad account id');
  const { data, error } = await ctx.db.from('app_social_connections')
    .select('id,external_id,health,token_expires_at,mode')
    .eq('platform', platform).eq('account_kind', 'ad_account').eq('external_id', externalId).single();
  const account = record(data);
  const expires = account.token_expires_at;
  const fresh = expires === null || (typeof expires === 'string' && Number.isFinite(Date.parse(expires)) && Date.parse(expires) > Date.now());
  if (error || typeof account.id !== 'string' || account.external_id !== externalId || account.health !== 'connected' || !fresh) {
    throw new Error('The selected ad account needs reconnection.');
  }
  const permitted = await permitsSocialAccount(platform, externalId, createSocialConnectionRequest(ctx.db));
  if (!permitted) throw new Error('The selected ad account is not registered.');
  const token = await connectionToken(ctx.db, account.id);
  if (!token) throw new Error('The selected ad account needs reconnection.');
  return { externalId, token, mode: account.mode === 'client_owned' ? 'client_owned' : 'wassel_managed' };
}

export function responseRecord(response: DirectTransportResponse): Record<string, unknown> {
  return record(response.body);
}
