import type { SupabaseClient } from '@supabase/supabase-js';
import {
  googleAdsManagerId, googleWasselBillingEnabled, permitsGoogleAdsManagerFallback,
  permitsGoogleAdsWasselBilling, permitsGoogleAdsWasselBillingCustomer,
} from '../../../src/lib/isolation/googleAdsWasselPays.js';
import { permitsAdPlatform } from '../../../src/lib/isolation/adPlatforms.js';
import { createSocialConnectionRequest, permitsSocialAccount } from '../socialConnections/index.js';
import { registryGoogleAccount, googleAdsTransport, type GoogleTransport } from '../ads/adapters/google.js';
import { record } from '../ads/adapters/direct.js';
import { managerAccessToken } from './managerToken.js';
import { chosenGoogleCustomer, requireChosenGoogleCustomer, type ChosenGoogleCustomer } from './account.js';
import { activeGoogleManagerLink } from './managerAccess.js';
import { assertNoOtherCampaignsRunning, pauseEnabledOutsideCampaigns, type OutsideSpendEvent } from './outsideSpend.js';
import { pauseGoogleCampaignsWithManager, type ManagerPauseResult } from './managerPause.js';
import { adsMonitorEnabled } from '../../../src/lib/isolation/adsBilling.js';

export const managerLinkQuery = (client: string) => `SELECT customer_client_link.client_customer, customer_client_link.manager_link_id, customer_client_link.status FROM customer_client_link WHERE customer_client_link.client_customer = 'customers/${client}'`;
export const billingSetupQuery = 'SELECT billing_setup.id, billing_setup.status, billing_setup.payments_account, billing_setup.start_date_time, billing_setup.end_date_time, billing_setup.end_time_type FROM billing_setup';

export class GoogleBillingError extends Error {
  constructor(readonly status: number, readonly code: string, readonly extra: Record<string, unknown> = {}) {
    super(code);
    this.name = 'GoogleBillingError';
  }
}

export interface BillingLinkRow {
  customer_id: string;
  manager_id: string;
  manager_link_id: string | null;
  link_status: 'none' | 'pending' | 'active' | 'refused' | 'inactive' | 'failed';
  billing_setup_id: string | null;
  billing_status: 'none' | 'pending' | 'approved_held' | 'approved' | 'cancelled' | 'failed' | 'stop_requested';
  billing_start_date_time: string | null;
  payments_account: string | null;
  detail: string | null;
  checked_at: string | null;
  removal_confirmed_at?: string | null;
  updated_by: string | null;
  updated_at: string | null;
}

export interface BillingLinkState extends BillingLinkRow {
  wassel_payer: boolean;
}

type LinkStatus = BillingLinkRow['link_status'];
type BillingStatus = BillingLinkRow['billing_status'];
const STOP_DETAIL = 'End the active billing setup in Google Ads billing settings or through Google support. Wassel turn-ons stay blocked.';
const blank = (customer: string, manager: string): BillingLinkRow => ({
  customer_id: customer, manager_id: manager, manager_link_id: null, link_status: 'none', billing_setup_id: null,
  billing_status: 'none', billing_start_date_time: null, payments_account: null, detail: null, checked_at: null, updated_by: null, updated_at: null,
});

export function parseManagerLinkId(resource: unknown, manager: string, client: string): string {
  if (typeof resource !== 'string') throw new GoogleBillingError(502, 'google_response_invalid');
  const match = resource.match(/^customers\/(\d+)\/customerClientLinks\/(\d+)~(\d+)$/);
  if (!match || match[1] !== manager || match[2] !== client) throw new GoogleBillingError(502, 'google_response_invalid');
  return match[3]!;
}

export function mapLinkStatus(value: unknown): { status: LinkStatus; detail: string | null } {
  const status = String(value ?? '');
  if (status === 'PENDING') return { status: 'pending', detail: null };
  if (status === 'ACTIVE') return { status: 'active', detail: null };
  if (status === 'REFUSED') return { status: 'refused', detail: null };
  if (status === 'INACTIVE') return { status: 'inactive', detail: null };
  return { status: 'failed', detail: `Unrecognized manager-link status: ${status.slice(0, 100)}` };
}

export function mapBillingStatus(value: unknown): { status: BillingStatus; detail: string | null } {
  const status = String(value ?? '');
  if (status === 'PENDING') return { status: 'pending', detail: null };
  if (status === 'APPROVED_HELD') return { status: 'approved_held', detail: null };
  if (status === 'APPROVED') return { status: 'approved', detail: null };
  if (status === 'CANCELLED') return { status: 'cancelled', detail: null };
  return { status: 'failed', detail: `Unrecognized billing-setup status: ${status.slice(0, 100)}` };
}

export function paymentsAccountResource(client: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const id = env.APP_GOOGLE_ADS_PAYMENTS_ACCOUNT_ID;
  return id && /^\d{4}-\d{4}-\d{4}-\d{4}$/.test(id) ? `customers/${client}/paymentsAccounts/${id}` : null;
}

export function selectPaymentsAccount(body: unknown, client: string, manager: string, env: NodeJS.ProcessEnv = process.env): string {
  const expected = paymentsAccountResource(client, env);
  if (!expected) throw new GoogleBillingError(409, 'payments_account_missing');
  const listed = record(body).paymentsAccounts;
  const matches = (Array.isArray(listed) ? listed : []).map(record).filter(account => account.resourceName === expected
    && account.paymentsAccountId === env.APP_GOOGLE_ADS_PAYMENTS_ACCOUNT_ID
    && account.payingManagerCustomer === `customers/${manager}` && account.currencyCode === 'SAR');
  if (matches.length !== 1) throw new GoogleBillingError(409, 'payments_account_missing');
  return expected;
}

function results(body: unknown): Record<string, unknown>[] {
  const value = record(body).results;
  return Array.isArray(value) ? value.map(record) : [];
}

function billingSetups(body: unknown): Record<string, unknown>[] {
  return results(body).map(row => record(row.billingSetup)).filter(setup => /^\d+$/.test(String(setup.id ?? '')));
}

function validWallTime(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return false;
  const [day, time] = value.split(' ');
  const timestamp = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === day
    && Number(time!.slice(0, 2)) <= 23 && Number(time!.slice(3, 5)) <= 59 && Number(time!.slice(6, 8)) <= 59;
}

export function riyadhWallTime(timestamp: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(timestamp);
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day} ${value.hour}:${value.minute}:${value.second}`;
}

export function billingSetupIsCurrent(setup: Record<string, unknown>, now: string): boolean {
  if (setup.status !== 'APPROVED' || !validWallTime(now) || !validWallTime(setup.startDateTime) || setup.startDateTime > now) return false;
  if (setup.endTimeType === 'FOREVER') return true;
  return validWallTime(setup.endDateTime) && setup.endDateTime > now;
}

export function selectBillingSetup(body: unknown, client: string, env: NodeJS.ProcessEnv = process.env, now = riyadhWallTime(Date.now())): Record<string, unknown> | undefined {
  const expected = paymentsAccountResource(client, env);
  const setups = billingSetups(body).filter(setup => expected !== null && setup.paymentsAccount === expected);
  return setups.find(setup => billingSetupIsCurrent(setup, now))
    ?? setups.find(setup => setup.status === 'APPROVED')
    ?? setups[0];
}

function dashed(id: string): string {
  return id.length === 10 ? `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6)}` : id;
}

interface BillingOptions {
  /** Financial operations for a previously linked payer account after its client connection is erased. */
  targetCustomer?: string;
  enabled?: () => boolean;
  transport?: GoogleTransport;
  token?: () => Promise<string>;
  permit?: (url: URL, method: string, chosenCustomer: string) => Promise<boolean>;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  runningCheck?: typeof assertNoOtherCampaignsRunning;
  /** The account-wide spend watcher (docs/marketing/wassel-pays.md, precondition 1). */
  protectionEnabled?: () => boolean;
  pauseCampaigns?: (customerId: string, externalIds: string[]) => Promise<ManagerPauseResult[] | void>;
  pauseOutsideCampaigns?: (customerId: string) => Promise<OutsideSpendEvent[]>;
}

export function googleBillingService(db: SupabaseClient, actorId: string, options: BillingOptions = {}) {
  const enabled = options.enabled ?? googleWasselBillingEnabled;
  const transport = options.transport ?? googleAdsTransport;
  const env = options.env ?? process.env;
  const token = options.token ?? (() => managerAccessToken(env));
  const now = options.now ?? Date.now;
  const ctx = { db, actorId };

  async function configuration(allowDisconnected = false): Promise<{ manager: string; chosen: ChosenGoogleCustomer }> {
    if (!enabled()) throw new GoogleBillingError(503, 'google_billing_disabled');
    const manager = googleAdsManagerId(env);
    if (!manager) throw new GoogleBillingError(503, 'manager_not_configured');
    if (options.targetCustomer) {
      if(!allowDisconnected || !/^\d{1,20}$/.test(options.targetCustomer)) throw new GoogleBillingError(409,'customer_not_connected');
      const old=await stored(options.targetCustomer);
      if(!old || old.manager_id!==manager) throw new GoogleBillingError(409,'customer_not_connected');
      return {manager,chosen:{connectionId:'',customerId:options.targetCustomer,displayName:options.targetCustomer,currency:null,connected:false,manager:false,readable:true,mode:'client_owned'}};
    }
    const selected = await chosenGoogleCustomer(db);
    const chosen = allowDisconnected && selected && !selected.manager && selected.readable && selected.mode === 'client_owned'
      ? selected : requireChosenGoogleCustomer(selected);
    return { manager, chosen };
  }

  async function stored(customer: string): Promise<BillingLinkRow | null> {
    if(options.targetCustomer){
      const read=await db.from('app_google_ads_billing_links').select('*').eq('customer_id',customer).maybeSingle();
      if(read.error)throw new GoogleBillingError(503,'billing_link_unavailable');
      return read.data as BillingLinkRow|null;
    }
    const { data, error } = await db.rpc('app_google_ads_billing_link_state').maybeSingle();
    if (error) throw new GoogleBillingError(503, 'billing_link_unavailable');
    if (!data) return null;
    const row = data as Record<string, unknown>;
    if (row.customer_id !== customer) throw new GoogleBillingError(503, 'billing_link_unavailable');
    return { ...blank(customer, String(row.manager_id ?? '')), ...row } as unknown as BillingLinkRow;
  }

  async function state(customer: string): Promise<BillingLinkState | null> {
    const row = await stored(customer);
    if (!row) return null;
    const expected = paymentsAccountResource(customer, env);
    return { ...row, wassel_payer: row.link_status === 'active' && row.billing_status === 'approved' && expected !== null && row.payments_account === expected };
  }

  async function save(customer: string, manager: string, patch: Partial<BillingLinkRow>): Promise<BillingLinkState> {
    const previous = await stored(customer) ?? blank(customer, manager);
    const row = {
      ...previous, ...patch, customer_id: customer, manager_id: manager,
      updated_by: actorId, updated_at: new Date(now()).toISOString(),
    };
    const { error } = await db.from('app_google_ads_billing_links').upsert(row, { onConflict: 'customer_id' });
    if (error) throw new GoogleBillingError(503, 'billing_link_unavailable');
    return (await state(customer))!;
  }

  async function send(config: { manager: string; chosen: ChosenGoogleCustomer }, input: {
    path: string;
    method: 'GET' | 'POST';
    loginCustomerId: string;
    body?: Record<string, unknown>;
    clientToken?: boolean;
  }): Promise<unknown> {
    const pathCustomer = input.path.match(/^\/v26\/customers\/(\d{1,20})\//)?.[1];
    if (!pathCustomer || (pathCustomer !== config.manager && pathCustomer !== config.chosen.customerId)) {
      throw new GoogleBillingError(503, 'customer_not_connected');
    }
    const url = new URL(`https://googleads.googleapis.com${input.path}`);
    const permit = options.permit ?? (async (candidate: URL, method: string, customer: string) => {
      if (pathCustomer === customer && input.path.endsWith('/googleAds:search')) {
        const connected = await permitsAdPlatform(candidate, method, { operation: 'ads', accountExternalId: customer,
          permitAccount: (platform, id) => permitsSocialAccount(platform, id, createSocialConnectionRequest(db)) });
        if (connected) return true;
        return permitsGoogleAdsManagerFallback(candidate, method, customer, async id => { await activeGoogleManagerLink(db, id, env); return true; }, env);
      }
      if (pathCustomer === customer) {
        return permitsGoogleAdsWasselBillingCustomer(candidate, method, customer, async id => {
          if(options.targetCustomer===id)return (await stored(id))?.manager_id===config.manager;
          const fresh = requireChosenGoogleCustomer(await chosenGoogleCustomer(db), true);
          return fresh.customerId === id;
        }, env);
      }
      return permitsGoogleAdsWasselBilling(candidate, method, env);
    });
    if (!await permit(url, input.method, config.chosen.customerId)) throw new GoogleBillingError(503, 'egress_refused');
    const accessToken = input.clientToken ? (await registryGoogleAccount(config.chosen.customerId, ctx)).token : await token();
    let response;
    try {
      response = await transport({ url: url.href, method: input.method, token: accessToken, loginCustomerId: input.loginCustomerId,
        ...(input.body !== undefined ? { body: input.body } : {}) });
    } catch {
      throw new GoogleBillingError(503, 'google_unavailable');
    }
    if (response.status < 200 || response.status >= 300 || response.body === null || record(response.body).error) {
      throw new GoogleBillingError(502, 'google_request_refused');
    }
    return response.body;
  }

  async function recheck(allowDisconnected = false): Promise<BillingLinkState> {
    const config = await configuration(allowDisconnected);
    const { manager, chosen } = config;
    const previous = await stored(chosen.customerId);
    const linkBody = await send(config, { path: `/v26/customers/${manager}/googleAds:search`, method: 'POST', loginCustomerId: manager,
      body: { query: managerLinkQuery(chosen.customerId) } });
    const link = results(linkBody).map(row => record(row.customerClientLink)).find(row => row.clientCustomer === `customers/${chosen.customerId}` && /^\d+$/.test(String(row.managerLinkId ?? '')));
    const linkStatus = link ? mapLinkStatus(link.status) : { status: 'none' as const, detail: null };
    const billingBody = await send(config, { path: `/v26/customers/${chosen.customerId}/googleAds:search`, method: 'POST', loginCustomerId: manager,
      body: { query: billingSetupQuery } });
    const at = riyadhWallTime(now());
    const setup = selectBillingSetup(billingBody, chosen.customerId, env, at);
    let billingStatus: { status: BillingStatus; detail: string | null } = setup
      ? mapBillingStatus(setup.status)
      : { status: 'none', detail: billingSetups(billingBody).length ? 'The account is billed to another payments account.' : null };
    if (setup?.status === 'APPROVED' && !billingSetupIsCurrent(setup, at)) {
      billingStatus = { status: 'none', detail: "Wassel's approved billing setup is not currently effective." };
    }
    const removed=(!!previous?.billing_start_date_time || previous?.billing_status==='stop_requested' || previous?.billing_status==='approved') && (!setup || setup.status==='CANCELLED' || (validWallTime(setup.endDateTime)&&setup.endDateTime<=at));
    if (previous?.billing_status === 'stop_requested') billingStatus = { status: 'stop_requested', detail: STOP_DETAIL };
    return save(chosen.customerId, manager, {
      removal_confirmed_at:removed?new Date(now()).toISOString():null,
      manager_link_id: link ? String(link.managerLinkId) : null,
      link_status: linkStatus.status,
      billing_setup_id: setup ? String(setup.id) : null,
      billing_status: billingStatus.status,
      billing_start_date_time: validWallTime(setup?.startDateTime) ? setup.startDateTime : null,
      payments_account: typeof setup?.paymentsAccount === 'string' ? setup.paymentsAccount : null,
      detail: [linkStatus.detail, billingStatus.detail].filter(Boolean).join('; ') || null,
      checked_at: new Date(now()).toISOString(),
    });
  }

  async function link(): Promise<BillingLinkState> {
    const config = await configuration();
    const { manager, chosen } = config;
    let current = await recheck();
    if (current.link_status === 'active') return current;
    if (current.link_status !== 'none' && current.link_status !== 'pending') throw new GoogleBillingError(409, 'manager_link_not_pending');
    let linkId = current.manager_link_id;
    if (!linkId) {
      try {
        const body = await send(config, { path: `/v26/customers/${manager}/customerClientLinks:mutate`, method: 'POST', loginCustomerId: manager,
          body: { operation: { create: { clientCustomer: `customers/${chosen.customerId}`, status: 'PENDING' } } } });
        linkId = parseManagerLinkId(record(record(body).result).resourceName, manager, chosen.customerId);
        current = await save(chosen.customerId, manager, { manager_link_id: linkId, link_status: 'pending', detail: null });
      } catch (error) {
        if (!(error instanceof GoogleBillingError) || error.code !== 'google_request_refused') throw error;
        current = await recheck();
        linkId = current.manager_link_id;
        if (!linkId || !['pending', 'active'].includes(current.link_status)) throw new GoogleBillingError(502, 'manager_link_unconfirmed');
      }
    }
    if (current.link_status !== 'active') {
      const resourceName = `customers/${chosen.customerId}/customerManagerLinks/${manager}~${linkId}`;
      const body = await send(config, { path: `/v26/customers/${chosen.customerId}/customerManagerLinks:mutate`, method: 'POST', loginCustomerId: chosen.customerId, clientToken: true,
        body: { operations: [{ updateMask: 'status', update: { resourceName, status: 'ACTIVE' } }] } });
      if (!results(body).some(result => result.resourceName === resourceName)) throw new GoogleBillingError(502, 'manager_link_unconfirmed');
    }
    return recheck();
  }

  async function setup(): Promise<BillingLinkState> {
    // Precondition 1: Wassel never becomes the payer of an account the spend watcher cannot cover. Once the
    // setup is approved the account joins the watcher's list, and turn-on still needs its own check within
    // five minutes (requireFreshProtection). Refused before any Google call.
    if (!(options.protectionEnabled ?? adsMonitorEnabled)()) throw new GoogleBillingError(409, 'spending_protection_unavailable');
    const config = await configuration();
    const { manager, chosen } = config;
    const current = await recheck();
    if (current.link_status !== 'active') throw new GoogleBillingError(409, 'manager_link_required');
    if (current.billing_status === 'stop_requested') throw new GoogleBillingError(409, 'billing_stop_requested');
    if (current.wassel_payer) return current;
    const runningCheck = options.runningCheck ?? assertNoOtherCampaignsRunning;
    await runningCheck(db, actorId, chosen.customerId, { transport, ...(options.permit ? { permit: options.permit } : {}), now });
    const accounts = await send(config, { path: `/v26/customers/${chosen.customerId}/paymentsAccounts`, method: 'GET', loginCustomerId: manager });
    const paymentsAccount = selectPaymentsAccount(accounts, chosen.customerId, manager, env);
    const body = await send(config, { path: `/v26/customers/${chosen.customerId}/billingSetups:mutate`, method: 'POST', loginCustomerId: manager,
      body: { operation: { create: { paymentsAccount, startTimeType: 'NOW' } } } });
    const resource = record(record(body).result).resourceName;
    const match = typeof resource === 'string' && resource.match(/^customers\/(\d+)\/billingSetups\/(\d+)$/);
    if (!match || match[1] !== chosen.customerId) throw new GoogleBillingError(502, 'billing_setup_unconfirmed');
    await save(chosen.customerId, manager, { billing_setup_id: match[2], billing_status: 'pending', payments_account: paymentsAccount, detail: null });
    return recheck();
  }

  async function stop(): Promise<BillingLinkState> {
    const config = await configuration(true);
    const { manager, chosen } = config;
    const previous = await stored(chosen.customerId);
    if (previous?.removal_confirmed_at) return (await state(chosen.customerId))!;
    // Persist the stop before any provider call can fail or time out.
    await save(chosen.customerId, manager, { billing_status: 'stop_requested', detail: STOP_DETAIL });
    const unconfirmed: { external_id: string; name: string; source: 'wassel' | 'outside' }[] = [];
    let campaignError: unknown = null;
    try { await recheck(true); } catch (error) { campaignError = error; }
    let ids: string[] = [];
    try {
      const { data: objects, error } = await db.from('app_ad_platform_objects').select('external_id,status')
        .eq('platform', 'google_ads').eq('kind', 'campaign').eq('parent', chosen.customerId).not('external_id', 'is', null);
      if (error) throw new GoogleBillingError(503, 'campaign_unavailable');
      ids = (objects ?? []).map(row => String(row.external_id))
        .filter((id, index) => /^\d+$/.test(id) && !['ENDED', 'REMOVED', 'ending'].includes(String(objects![index]!.status)));
      if (ids.length) {
        const pauseCampaigns = options.pauseCampaigns ?? ((customerId: string, externalIds: string[]) =>
          pauseGoogleCampaignsWithManager(db, actorId, customerId, externalIds, {
            transport, ...(options.permit ? { permit: options.permit } : {}),
          }));
        try {
          const outcomes = await pauseCampaigns(chosen.customerId, ids);
          const confirmed: string[] = [];
          for (const externalId of ids) {
            if (outcomes && outcomes.find(result => result.externalId === externalId)?.state !== 'confirmed') {
              unconfirmed.push({ external_id: externalId, name: externalId, source: 'wassel' });
            } else if (outcomes) confirmed.push(externalId);
          }
          // A confirmed manager pause is saved, so the screen and turn-on read PAUSED. Only rows saved as ENABLED
          // move; an unconfirmed enable keeps its state so recheck's hold rules still apply.
          if (confirmed.length) {
            const { error: saveError } = await db.from('app_ad_platform_objects').update({ status: 'PAUSED' })
              .eq('platform', 'google_ads').eq('kind', 'campaign').eq('parent', chosen.customerId)
              .eq('status', 'ENABLED').in('external_id', confirmed);
            if (saveError) throw new GoogleBillingError(503, 'campaign_unavailable');
          }
        } catch {
          unconfirmed.push(...ids.map(externalId => ({ external_id: externalId, name: externalId, source: 'wassel' as const })));
        }
      }
    } catch (error) {
      campaignError = error;
    }
    try {
      const pauseOutside = options.pauseOutsideCampaigns ?? ((customerId: string) => pauseEnabledOutsideCampaigns(db, actorId, customerId, {
        transport, ...(options.permit ? { permit: options.permit } : {}), now,
      }));
      const events = await pauseOutside(chosen.customerId);
      for (const event of events) {
        if (!event.paused) unconfirmed.push({ external_id: event.campaign_id, name: event.campaign_name, source: 'outside' });
      }
    } catch (error) {
      campaignError ??= error;
    }
    if (campaignError || unconfirmed.length) {
      await save(chosen.customerId, manager, { billing_status: 'stop_requested', detail: STOP_DETAIL });
      if (unconfirmed.length) throw new GoogleBillingError(409, 'pause_unconfirmed', { hold_kept: true, campaigns: unconfirmed });
      throw campaignError;
    }
    const billingBody = await send(config, { path: `/v26/customers/${chosen.customerId}/googleAds:search`, method: 'POST', loginCustomerId: manager,
      body: { query: billingSetupQuery } });
    const setup = selectBillingSetup(billingBody, chosen.customerId, env, riyadhWallTime(now()));
    const status = setup ? mapBillingStatus(setup.status).status : 'none';
    const setupId = setup ? String(setup.id) : null;
    const futureApproved = status === 'approved' && validWallTime(setup?.startDateTime)
      && setup.startDateTime > riyadhWallTime(now());
    const removable = status === 'pending' || futureApproved;
    if (removable && setupId) {
      const resourceName = `customers/${chosen.customerId}/billingSetups/${setupId}`;
      // Wassel's manager owns this setup: manager token and login-customer-id = manager, never the client's token.
      const body = await send(config, { path: `/v26/customers/${chosen.customerId}/billingSetups:mutate`, method: 'POST', loginCustomerId: manager,
        clientToken: false, body: { operation: { remove: resourceName } } });
      if (record(record(body).result).resourceName !== resourceName) throw new GoogleBillingError(502, 'billing_stop_unconfirmed');
      return save(chosen.customerId, manager, { billing_status: 'cancelled', removal_confirmed_at: new Date(now()).toISOString(), detail: 'The removable Wassel billing setup was removed. Past spend cannot be undone.' });
    }
    if (['approved', 'approved_held'].includes(status)) {
      return save(chosen.customerId, manager, { billing_status: 'stop_requested', detail: STOP_DETAIL });
    }
    return save(chosen.customerId, manager, { billing_status: 'cancelled', removal_confirmed_at: new Date(now()).toISOString(), detail: 'No active Wassel billing setup remains. Past spend cannot be undone.' });
  }

  async function current(): Promise<BillingLinkState | null> {
    if (!enabled()) return null;
    const manager = googleAdsManagerId(env);
    if (!manager) throw new GoogleBillingError(503, 'manager_not_configured');
    const chosen = await chosenGoogleCustomer(db);
    if (!chosen) return null;
    return await state(chosen.customerId) ?? { ...blank(chosen.customerId, manager), wassel_payer: false };
  }

  async function view(): Promise<Record<string, unknown>> {
    if (!enabled()) return { enabled: false };
    const manager = googleAdsManagerId(env);
    if (!manager) throw new GoogleBillingError(503, 'manager_not_configured');
    const chosen = await chosenGoogleCustomer(db);
    return {
      enabled: true, manager_id: manager, manager_id_dashed: dashed(manager),
      customer: chosen ? { id: chosen.customerId, customer_id_dashed: dashed(chosen.customerId), display_name: chosen.displayName, currency: chosen.currency, connected: chosen.connected } : null,
      billing: chosen ? await state(chosen.customerId) : null,
    };
  }

  async function requirePayer(): Promise<BillingLinkState> {
    const current = await recheck();
    if (current.billing_status === 'stop_requested') throw new GoogleBillingError(409, 'billing_stop_requested');
    if (!current.wassel_payer) throw new GoogleBillingError(409, 'wassel_not_payer');
    return current;
  }

  return { view, current, link, setup, stop, recheck, requirePayer };
}

export type GoogleBillingService = ReturnType<typeof googleBillingService>;
