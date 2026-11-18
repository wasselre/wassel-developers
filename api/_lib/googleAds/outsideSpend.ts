import type { SupabaseClient } from '@supabase/supabase-js';
import { permitsAdPlatform } from '../../../src/lib/isolation/adPlatforms.js';
import { permitsGoogleAdsManagerFallback } from '../../../src/lib/isolation/googleAdsWasselPays.js';
import { createSocialConnectionRequest, permitsSocialAccount } from '../socialConnections/index.js';
import { nonNegativeInteger, record, type AdPlatformPermit } from '../ads/adapters/direct.js';
import { registryGoogleAccount, googleAdsTransport, type GoogleAccount, type GoogleTransport } from '../ads/adapters/google.js';
import type { AdsAdapterContext } from '../ads/adapters/types.js';
import { activeGoogleManagerLink, managerGoogleAccount } from './managerAccess.js';
import { pauseGoogleCampaignsWithManager, type ManagerPauseResult } from './managerPause.js';

export class GoogleOutsideSpendError extends Error {
  constructor(readonly status: number, readonly code: string, readonly extra: Record<string, unknown> = {}) {
    super(code);
    this.name = 'GoogleOutsideSpendError';
  }
}

export interface OutsideSpendOptions {
  transport?: GoogleTransport;
  protectedCampaignIds?: Set<string>;
  permit?: AdPlatformPermit;
  resolveAccount?: (externalId: string, ctx: AdsAdapterContext) => Promise<GoogleAccount>;
  resolveManagerAccount?: (externalId: string, ctx: AdsAdapterContext) => Promise<GoogleAccount>;
  activeLink?: (customerId: string) => Promise<unknown>;
  managerPause?: typeof pauseGoogleCampaignsWithManager;
  now?: () => number;
}

export interface OutsideSpendEvent {
  customer_id: string;
  campaign_id: string;
  campaign_name: string;
  cost_micros: string;
  window_from: string;
  window_to: string;
  clears_on: string;
  paused: boolean;
  detail: string | null;
}

export function riyadhDay(timestamp: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(timestamp);
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function outsideSpendQuery(from: string, to: string): string {
  return `SELECT campaign.id, campaign.name, segments.date, metrics.cost_micros FROM campaign WHERE segments.date BETWEEN '${from}' AND '${to}'`;
}

export const runningCampaignsQuery = "SELECT campaign.id, campaign.name, campaign.status FROM campaign WHERE campaign.status = 'ENABLED'";

function results(body: unknown): Record<string, unknown>[] {
  const value = record(body).results;
  return Array.isArray(value) ? value.map(record) : [];
}

async function ownCampaignIds(db: SupabaseClient, customerId: string): Promise<Set<string>> {
  const { data, error } = await db.from('app_ad_platform_objects').select('external_id')
    .eq('platform', 'google_ads').eq('kind', 'campaign').eq('parent', customerId).not('external_id', 'is', null);
  if (error) throw new GoogleOutsideSpendError(503, 'outside_spend_unavailable');
  return new Set((data ?? []).map(row => String(row.external_id)));
}

async function billingStart(db: SupabaseClient, customerId: string): Promise<string | null> {
  const { data, error } = await db.from('app_google_ads_billing_links').select('billing_start_date_time').eq('customer_id', customerId).maybeSingle();
  if (error) throw new GoogleOutsideSpendError(503, 'outside_spend_unavailable');
  const value = record(data).billing_start_date_time;
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?: |T)/.test(value) ? value.slice(0, 10) : null;
}

export function outsideSpendWindow(now: number, startDateTime: string | null): { from: string; to: string } {
  const to = riyadhDay(now);
  const rolling = addDays(to, -29);
  const start = startDateTime?.slice(0, 10) ?? null;
  return { from: start && /^\d{4}-\d{2}-\d{2}$/.test(start) && start > rolling ? start : rolling, to };
}

async function accountForRead(customerId: string, ctx: AdsAdapterContext, options: OutsideSpendOptions): Promise<GoogleAccount> {
  try { return await (options.resolveAccount ?? registryGoogleAccount)(customerId, ctx); }
  catch { return (options.resolveManagerAccount ?? managerGoogleAccount)(customerId, ctx); }
}

async function send(db: SupabaseClient, account: GoogleAccount, path: string, body: Record<string, unknown>, options: OutsideSpendOptions, pageToken = ''): Promise<unknown> {
  const url = new URL(`https://googleads.googleapis.com/v26${path}`);
  const permit = options.permit ?? (account.managerFallback
    ? (candidate: URL, method: string, customerId: string) => permitsGoogleAdsManagerFallback(candidate, method, customerId,
      async id => { await (options.activeLink ?? (customer => activeGoogleManagerLink(db, customer)))(id); return true; })
    : (candidate: URL, method: string, customerId: string) => permitsAdPlatform(candidate, method, {
      operation: 'ads', accountExternalId: customerId,
      permitAccount: (platform, id) => permitsSocialAccount(platform, id, createSocialConnectionRequest(db)),
    }));
  if (!await permit(url, 'POST', account.externalId)) throw new GoogleOutsideSpendError(503, 'egress_refused');
  let response;
  try {
    response = await (options.transport ?? googleAdsTransport)({ url: url.href, token: account.token,
      ...(account.managerId ? { loginCustomerId: account.managerId } : {}), body: { ...body, ...(pageToken ? { pageToken } : {}) } });
  } catch { throw new GoogleOutsideSpendError(503, 'outside_spend_unavailable'); }
  if (response.status < 200 || response.status >= 300 || response.body === null || record(response.body).error) {
    throw new GoogleOutsideSpendError(503, 'outside_spend_unavailable');
  }
  return response.body;
}

async function search(db: SupabaseClient, account: GoogleAccount, customerId: string, query: string, options: OutsideSpendOptions): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  let pageToken = '';
  let pages = 0;
  do {
    const body = await send(db, account, `/customers/${customerId}/googleAds:search`, { query }, options, pageToken);
    rows.push(...results(body));
    pageToken = typeof record(body).nextPageToken === 'string' ? record(body).nextPageToken as string : '';
    if (++pages > 10_000) throw new GoogleOutsideSpendError(503, 'outside_spend_unavailable');
  } while (pageToken);
  return rows;
}

export async function assertNoOtherCampaignsRunning(db: SupabaseClient, actorId: string, customerId: string, options: OutsideSpendOptions = {}): Promise<void> {
  if (!/^\d{1,20}$/.test(customerId)) throw new GoogleOutsideSpendError(409, 'customer_not_connected');
  const [own, account] = await Promise.all([ownCampaignIds(db, customerId), accountForRead(customerId, { db, actorId }, options)]);
  const rows = await search(db, account, customerId, runningCampaignsQuery, options);
  const names = new Set<string>();
  for (const row of rows) {
    const campaign = record(row.campaign);
    if (campaign.status !== 'ENABLED' || own.has(String(campaign.id ?? ''))) continue;
    if (!/^\d+$/.test(String(campaign.id ?? '')) || typeof campaign.name !== 'string') throw new GoogleOutsideSpendError(503, 'outside_spend_unavailable');
    names.add(campaign.name);
  }
  if (names.size) throw new GoogleOutsideSpendError(409, 'other_campaigns_running', { campaigns: [...names] });
}

function outsideCostEvents(rows: Record<string, unknown>[], own: Set<string>, customerId: string, window: { from: string; to: string }): OutsideSpendEvent[] {
  const campaigns = new Map<string, { name: string; cost: number; latest: string }>();
  for (const row of rows) {
    const campaign = record(row.campaign);
    const id = String(campaign.id ?? '');
    const day = String(record(row.segments).date ?? '');
    let cost: number;
    try { cost = nonNegativeInteger(record(row.metrics).costMicros ?? 0, 'Google cost micros'); }
    catch { throw new GoogleOutsideSpendError(503, 'outside_spend_unavailable'); }
    if (!/^\d+$/.test(id) || typeof campaign.name !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < window.from || day > window.to) {
      throw new GoogleOutsideSpendError(503, 'outside_spend_unavailable');
    }
    if (own.has(id) || cost === 0) continue;
    const current = campaigns.get(id) ?? { name: campaign.name, cost: 0, latest: day };
    current.cost += cost;
    if (!Number.isSafeInteger(current.cost)) throw new GoogleOutsideSpendError(503, 'outside_spend_unavailable');
    if (day > current.latest) current.latest = day;
    campaigns.set(id, current);
  }
  return [...campaigns].map(([id, value]) => ({
    customer_id: customerId, campaign_id: id, campaign_name: value.name, cost_micros: String(value.cost),
    window_from: window.from, window_to: window.to, clears_on: addDays(value.latest, 30), paused: false,
    detail: 'Past spend cannot be undone.',
  }));
}

async function pauseAndLog(db: SupabaseClient, actorId: string, customerId: string, events: OutsideSpendEvent[], options: OutsideSpendOptions): Promise<OutsideSpendEvent[]> {
  if (!events.length) return events;
  let outcomes: ManagerPauseResult[];
  try {
    outcomes = await (options.managerPause ?? pauseGoogleCampaignsWithManager)(db, actorId, customerId, events.map(event => event.campaign_id), options);
  } catch {
    outcomes = events.map(event => ({ externalId: event.campaign_id, state: 'unknown', detail: 'Manager pause was not confirmed.' }));
  }
  for (const event of events) {
    const outcome = outcomes.find(result => result.externalId === event.campaign_id);
    event.paused = outcome?.state === 'confirmed';
    event.detail = event.paused
      ? 'Paused through the active Wassel manager link. Past spend cannot be undone.'
      : 'Manager pause was not confirmed. Past spend cannot be undone.';
    const { error } = await db.from('app_google_ads_outside_spend_events').upsert({
      customer_id: event.customer_id, campaign_id: event.campaign_id, campaign_name: event.campaign_name,
      cost_micros: event.cost_micros, window_from: event.window_from, window_to: event.window_to, clears_on: event.clears_on,
      paused: event.paused, detail: event.detail,
    }, { onConflict: 'customer_id,campaign_id,window_to' });
    if (error) throw new GoogleOutsideSpendError(503, 'outside_spend_log_unavailable');
  }
  return events;
}

export async function checkGoogleOutsideSpend(db: SupabaseClient, actorId: string, customerId: string, behavior: 'refuse' | 'pause', options: OutsideSpendOptions = {}): Promise<OutsideSpendEvent[]> {
  if (!/^\d{1,20}$/.test(customerId)) throw new GoogleOutsideSpendError(409, 'customer_not_connected');
  const start = await billingStart(db, customerId);
  const window = outsideSpendWindow((options.now ?? Date.now)(), start);
  if (window.from > window.to) return [];
  const [own, account] = await Promise.all([ownCampaignIds(db, customerId), accountForRead(customerId, { db, actorId }, options)]);
  const rows = await search(db, account, customerId, outsideSpendQuery(window.from, window.to), options);
  const events = outsideCostEvents(rows, own, customerId, window);
  if (!events.length) return [];
  if (behavior === 'refuse') {
    throw new GoogleOutsideSpendError(409, 'outside_spend', {
      campaigns: events.map(event => ({ name: event.campaign_name, cost_micros: event.cost_micros, clears_on: event.clears_on })),
      window_from: window.from, window_to: window.to,
    });
  }
  return pauseAndLog(db, actorId, customerId, events, options);
}

export async function pauseEnabledOutsideCampaigns(db: SupabaseClient, actorId: string, customerId: string, options: OutsideSpendOptions = {}): Promise<OutsideSpendEvent[]> {
  if (!/^\d{1,20}$/.test(customerId)) throw new GoogleOutsideSpendError(409, 'customer_not_connected');
  const start = await billingStart(db, customerId);
  const now = (options.now ?? Date.now)();
  const window = outsideSpendWindow(now, start);
  const logWindow = window.from > window.to ? outsideSpendWindow(now, null) : window;
  const [own, account] = await Promise.all([options.protectedCampaignIds ?? ownCampaignIds(db, customerId), accountForRead(customerId, { db, actorId }, options)]);
  const runningRows = await search(db, account, customerId, runningCampaignsQuery, options);
  const spendRows = window.from <= window.to ? await search(db, account, customerId, outsideSpendQuery(window.from, window.to), options) : [];
  const costs = new Map(outsideCostEvents(spendRows, own, customerId, logWindow).map(event => [event.campaign_id, event]));
  const events: OutsideSpendEvent[] = [];
  for (const row of runningRows) {
    const campaign = record(row.campaign);
    if (campaign.status !== 'ENABLED' || own.has(String(campaign.id ?? ''))) continue;
    const id = String(campaign.id ?? '');
    if (!/^\d+$/.test(id) || typeof campaign.name !== 'string') throw new GoogleOutsideSpendError(503, 'outside_spend_unavailable');
    const cost = costs.get(id);
    events.push(cost ?? {
      customer_id: customerId, campaign_id: id, campaign_name: campaign.name, cost_micros: '0',
      window_from: logWindow.from, window_to: logWindow.to, clears_on: logWindow.to, paused: false,
      detail: 'Past spend cannot be undone.',
    });
  }
  return pauseAndLog(db, actorId, customerId, events, options);
}
