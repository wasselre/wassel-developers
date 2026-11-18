// Spend on campaigns Wassel did not create, in a LinkedIn ad account Wassel pays for. Mirrors the Google check:
// it refuses turn-on, and during sync it pauses those campaigns with Wassel's token and records an audit row.
import type { SupabaseClient } from '@supabase/supabase-js';
import { LINKEDIN_ANALYTICS_FIELDS } from '../../../src/lib/isolation/linkedinAdsWasselPays.js';
import { chosenAccountPermit, chosenLinkedinAccount, clientToken, requireChosenLinkedinAccount } from './account.js';
import {
  accountUrn, addDays, analyticsDay, dateRange, encodedList, LINKEDIN_API, linkedinSend, linkedinTransport, localCost,
  pivotCampaign, record, utcDay, type LinkedinPermit, type LinkedinTransport,
} from './transport.js';
import { wasselLinkedinAccount, wasselPermit, type LinkedinAccount } from './wasselAccess.js';
import { pauseLinkedinCampaignsWithWassel, type WasselPauseResult } from './wasselPause.js';

export class LinkedinOutsideSpendError extends Error {
  constructor(readonly status: number, readonly code: string, readonly extra: Record<string, unknown> = {}) {
    super(code);
    this.name = 'LinkedinOutsideSpendError';
  }
}

export interface LinkedinOutsideOptions {
  transport?: LinkedinTransport;
  protectedCampaignIds?: Set<string>;
  permit?: LinkedinPermit;
  wasselPermit?: LinkedinPermit;
  resolveAccount?: (accountId: string) => Promise<LinkedinAccount>;
  resolveWasselAccount?: (accountId: string) => Promise<LinkedinAccount>;
  wasselPause?: typeof pauseLinkedinCampaignsWithWassel;
  now?: () => number;
}

export interface LinkedinOutsideEvent {
  ad_account_id: string;
  campaign_id: string;
  campaign_name: string;
  cost: number;
  window_from: string;
  window_to: string;
  clears_on: string;
  paused: boolean;
  detail: string | null;
}

async function ownCampaignIds(db: SupabaseClient, accountId: string): Promise<Set<string>> {
  const { data, error } = await db.from('app_ad_platform_objects').select('external_id')
    .eq('platform', 'linkedin').eq('kind', 'campaign').eq('parent', accountId).not('external_id', 'is', null);
  if (error) throw new LinkedinOutsideSpendError(503, 'outside_spend_unavailable');
  return new Set((data ?? []).map(row => String(row.external_id)));
}

async function wasselSince(db: SupabaseClient, accountId: string): Promise<string | null> {
  const { data, error } = await db.from('app_linkedin_ads_billing_admin').select('wassel_since').eq('ad_account_id', accountId).maybeSingle();
  if (error) throw new LinkedinOutsideSpendError(503, 'outside_spend_unavailable');
  const value = record(data).wassel_since;
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
}

/** Today (UTC, LinkedIn's reporting day) back 29 days, starting no earlier than when Wassel became billing admin. */
export function outsideWindow(now: number, since: string | null): { from: string; to: string } {
  const to = utcDay(now);
  const rolling = addDays(to, -29);
  const start = since ? utcDay(Date.parse(since)) : null;
  return { from: start && start > rolling ? start : rolling, to };
}

async function account(db: SupabaseClient, accountId: string, options: LinkedinOutsideOptions): Promise<LinkedinAccount> {
  try {
    if (options.resolveAccount) return await options.resolveAccount(accountId);
    const chosen = requireChosenLinkedinAccount(await chosenLinkedinAccount(db));
    if (chosen.adAccountId !== accountId) throw new Error('not chosen');
    return { externalId: accountId, token: await clientToken(db, chosen), mode: 'client_owned' };
  } catch {
    return (options.resolveWasselAccount ?? (id => wasselLinkedinAccount(db, id)))(accountId);
  }
}

async function get(db: SupabaseClient, reader: LinkedinAccount, url: string, options: LinkedinOutsideOptions): Promise<Record<string, unknown>> {
  const permit = reader.wassel ? options.wasselPermit ?? wasselPermit(db) : options.permit ?? chosenAccountPermit(db);
  try {
    const response = await linkedinSend(options.transport ?? linkedinTransport, permit, { method: 'GET', url, token: reader.token }, reader.externalId);
    return record(response.body);
  } catch { throw new LinkedinOutsideSpendError(503, 'outside_spend_unavailable'); }
}

async function outsideCosts(db: SupabaseClient, accountId: string, window: { from: string; to: string }, options: LinkedinOutsideOptions) {
  const [own, reader] = await Promise.all([ownCampaignIds(db, accountId), account(db, accountId, options)]);
  const url = `${LINKEDIN_API}/adAnalytics?q=analytics&pivot=CAMPAIGN&timeGranularity=DAILY&dateRange=${dateRange(window.from, window.to)}`
    + `&accounts=${encodedList(accountUrn(accountId))}&fields=${LINKEDIN_ANALYTICS_FIELDS}`;
  const body = await get(db, reader, url, options);
  if (!Array.isArray(body.elements)) throw new LinkedinOutsideSpendError(503, 'outside_spend_unavailable');
  const campaigns = new Map<string, { cost: number; latest: string }>();
  for (const value of body.elements) {
    const element = record(value);
    const id = pivotCampaign(element), day = analyticsDay(element), cost = localCost(element.costInLocalCurrency);
    if (!id || !day || day < window.from || day > window.to || cost === null) throw new LinkedinOutsideSpendError(503, 'outside_spend_unavailable');
    if (own.has(id) || cost === 0) continue;
    const current = campaigns.get(id) ?? { cost: 0, latest: day };
    current.cost = Math.round((current.cost + cost) * 100) / 100;
    if (day > current.latest) current.latest = day;
    campaigns.set(id, current);
  }
  const events: LinkedinOutsideEvent[] = [];
  for (const [id, value] of campaigns) {
    // Analytics returns only the campaign URN; its name is read from the campaign itself.
    const campaign = await get(db, reader, `${LINKEDIN_API}/adAccounts/${accountId}/adCampaigns/${id}`, options);
    if (String(campaign.id ?? '') !== id || typeof campaign.name !== 'string') throw new LinkedinOutsideSpendError(503, 'outside_spend_unavailable');
    events.push({
      ad_account_id: accountId, campaign_id: id, campaign_name: campaign.name.slice(0, 200), cost: value.cost,
      window_from: window.from, window_to: window.to, clears_on: addDays(value.latest, 30), paused: false,
      detail: 'Past spend cannot be undone.',
    });
  }
  return events;
}

async function pauseAndLog(db: SupabaseClient, accountId: string, events: LinkedinOutsideEvent[], options: LinkedinOutsideOptions) {
  if (!events.length) return events;
  let outcomes: WasselPauseResult[];
  try {
    outcomes = await (options.wasselPause ?? pauseLinkedinCampaignsWithWassel)(db, accountId, events.map(event => event.campaign_id), {
      ...(options.transport ? { transport: options.transport } : {}),
      ...(options.wasselPermit ? { permit: options.wasselPermit } : {}),
      ...(options.resolveWasselAccount ? { resolveWasselAccount: options.resolveWasselAccount } : {}),
    });
  } catch {
    outcomes = events.map(event => ({ externalId: event.campaign_id, state: 'unknown' }));
  }
  for (const event of events) {
    event.paused = outcomes.find(result => result.externalId === event.campaign_id)?.state === 'confirmed';
    event.detail = event.paused
      ? 'Paused with Wassel’s billing-admin access. Past spend cannot be undone.'
      : 'The pause was not confirmed. Past spend cannot be undone.';
    const { error } = await db.from('app_linkedin_ads_outside_spend_events').upsert({ ...event }, { onConflict: 'ad_account_id,campaign_id,window_to' });
    if (error) throw new LinkedinOutsideSpendError(503, 'outside_spend_log_unavailable');
  }
  return events;
}

export async function checkLinkedinOutsideSpend(db: SupabaseClient, accountId: string, behavior: 'refuse' | 'pause', options: LinkedinOutsideOptions = {}) {
  if (!/^\d{1,20}$/.test(accountId)) throw new LinkedinOutsideSpendError(409, 'account_not_connected');
  const window = outsideWindow((options.now ?? Date.now)(), await wasselSince(db, accountId));
  if (window.from > window.to) return [];
  const events = await outsideCosts(db, accountId, window, options);
  if (!events.length) return [];
  if (behavior === 'refuse') {
    throw new LinkedinOutsideSpendError(409, 'outside_spend', {
      campaigns: events.map(event => ({ name: event.campaign_name, cost: event.cost, clears_on: event.clears_on })),
      window_from: window.from, window_to: window.to,
    });
  }
  return pauseAndLog(db, accountId, events, options);
}

/** Account-wide active search includes campaigns with no reported spend yet. Cursor pagination is required in 202610. */
export async function pauseEnabledLinkedinOutsideCampaigns(db:SupabaseClient,accountId:string,options:LinkedinOutsideOptions={},stopAll=false):Promise<LinkedinOutsideEvent[]> {
  const [own,reader]=await Promise.all([options.protectedCampaignIds??ownCampaignIds(db,accountId),account(db,accountId,options)]);
  const now=(options.now??Date.now)(),window=outsideWindow(now,await wasselSince(db,accountId));
  const events:LinkedinOutsideEvent[]=[];const seen=new Set<string>();let token:string|null=null;
  do {
    const url=`${LINKEDIN_API}/adAccounts/${accountId}/adCampaigns?q=search&search=(status:(values:List(ACTIVE)))&pageSize=100${token?`&pageToken=${encodeURIComponent(token)}`:''}`;
    const body=await get(db,reader,url,options);
    if(!Array.isArray(body.elements))throw new LinkedinOutsideSpendError(503,'outside_spend_unavailable');
    for(const value of body.elements){const row=record(value),id=String(row.id??'');
      if(!/^\d+$/.test(id)||row.status!=='ACTIVE'||typeof row.name!=='string')throw new LinkedinOutsideSpendError(503,'outside_spend_unavailable');
      if(!stopAll&&own.has(id))continue;
      events.push({ad_account_id:accountId,campaign_id:id,campaign_name:row.name.slice(0,200),cost:0,window_from:window.from,window_to:window.to,clears_on:window.to,paused:false,detail:'Outside active campaign.'});
    }
    const next=record(body.metadata).nextPageToken;
    if(next===null||next===undefined||next==='')token=null;
    else{if(typeof next!=='string'||seen.has(next)||seen.size>=10000)throw new LinkedinOutsideSpendError(503,'outside_spend_unavailable');seen.add(next);token=next;}
  }while(token);
  return pauseAndLog(db,accountId,events,options);
}
