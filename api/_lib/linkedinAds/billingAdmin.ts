import { wasselLinkedinAccount,wasselPermit } from './wasselAccess.js';
// B24: the client makes Wassel's billing-admin member the billing admin of its LinkedIn ad account in
// LinkedIn's own tools; "Check again" reads it back (adAccountUsers q=accounts). The API has no documented way
// for Wassel to take the role itself, so Wassel never writes adAccountUsers.
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  linkedinBillingAdminGuideEnabled, linkedinWasselBillingAdmin, linkedinWasselBillingEnabled,
} from '../../../src/lib/isolation/linkedinAdsWasselPays.js';
import { chosenAccountPermit, chosenLinkedinAccount, clientToken, requireChosenLinkedinAccount, type ChosenLinkedinAccount } from './account.js';
import { accountUrn, LINKEDIN_API, linkedinSend, linkedinTransport, record, type LinkedinPermit, type LinkedinTransport } from './transport.js';
import { checkLinkedinOutsideSpend, type LinkedinOutsideOptions } from './outsideSpend.js';
import { requestEarlyClose } from '../ads/billing.js';

export type BillingAdminStatus = 'unknown' | 'not_wassel' | 'wassel' | 'unreadable' | 'stop_requested';

export class LinkedinBillingError extends Error {
  constructor(readonly status: number, readonly code: string, readonly extra: Record<string, unknown> = {}) {
    super(code);
    this.name = 'LinkedinBillingError';
  }
}

export interface BillingAdminState {
  ad_account_id: string;
  status: BillingAdminStatus;
  serving_statuses: string[];
  detail: string | null;
  checked_at: string | null;
  wassel_since: string | null;
  stop_requested_at: string | null;
  last_read: BillingAdminStatus | null;
  removed_confirmed_at: string | null;
}

export interface BillingAdminOptions extends LinkedinOutsideOptions {
  guideEnabled?: () => boolean;
  billingEnabled?: () => boolean;
  wasselPerson?: () => string | null;
  transport?: LinkedinTransport;
  permit?: LinkedinPermit;
  chosen?: () => Promise<ChosenLinkedinAccount | null>;
  token?: (chosen: ChosenLinkedinAccount) => Promise<string>;
  pauseCampaign?: (externalId: string) => Promise<{ state: string }>;
  requestEarlyClose?: typeof requestEarlyClose;
}

function state(value: unknown): BillingAdminState | null {
  const row = record(value);
  if (typeof row.ad_account_id !== 'string') return null;
  return {
    ad_account_id: row.ad_account_id,
    status: String(row.status ?? 'unknown') as BillingAdminStatus,
    serving_statuses: Array.isArray(row.serving_statuses) ? row.serving_statuses.filter((item): item is string => typeof item === 'string') : [],
    detail: typeof row.detail === 'string' ? row.detail : null,
    checked_at: typeof row.checked_at === 'string' ? row.checked_at : null,
    wassel_since: typeof row.wassel_since === 'string' ? row.wassel_since : null,
    stop_requested_at: typeof row.stop_requested_at === 'string' ? row.stop_requested_at : null,
    last_read: typeof row.last_read === 'string' ? row.last_read as BillingAdminStatus : null,
    removed_confirmed_at: typeof row.removed_confirmed_at === 'string' ? row.removed_confirmed_at : null,
  };
}

/** What the billing-admin read means. LinkedIn: "There should be ONLY ONE USER with the ACCOUNT_BILLING_ADMIN role." */
export function billingAdminFrom(body: unknown, accountId: string, wasselPerson: string): { status: BillingAdminStatus; detail: string | null } {
  const elements = record(body).elements;
  if (!Array.isArray(elements)) return { status: 'unreadable', detail: 'LinkedIn returned no account users.' };
  const admins = elements.map(record).filter(item => item.role === 'ACCOUNT_BILLING_ADMIN');
  if (admins.some(item => item.account !== accountUrn(accountId))) return { status: 'unreadable', detail: 'LinkedIn returned users of another account.' };
  if (admins.length === 1 && admins[0]!.user === wasselPerson) return { status: 'wassel', detail: null };
  if (admins.length > 1) return { status: 'unreadable', detail: 'LinkedIn listed more than one billing admin.' };
  return { status: 'not_wassel', detail: admins.length ? 'Another member is billing admin.' : 'No billing admin was listed.' };
}

export function linkedinBillingService(db: SupabaseClient, actorId: string, options: BillingAdminOptions = {}) {
  const guide = options.guideEnabled ?? linkedinBillingAdminGuideEnabled;
  const billing = options.billingEnabled ?? linkedinWasselBillingEnabled;
  const person = options.wasselPerson ?? linkedinWasselBillingAdmin;
  const transport = options.transport ?? linkedinTransport;
  const chosen = options.chosen ?? (() => chosenLinkedinAccount(db));
  const token = options.token ?? ((account: ChosenLinkedinAccount) => clientToken(db, account));

  async function current(accountId: string): Promise<BillingAdminState | null> {
    const { data, error } = await db.from('app_linkedin_ads_billing_admin').select('*').eq('ad_account_id', accountId).maybeSingle();
    if (error) throw new LinkedinBillingError(503, 'billing_admin_unavailable');
    return state(data);
  }

  async function save(accountId: string, status: BillingAdminStatus, serving: string[], detail: string | null): Promise<BillingAdminState> {
    const { data, error } = await db.rpc('app_linkedin_ads_billing_admin_record', {
      p_ad_account: accountId, p_status: status, p_serving: serving, p_detail: detail, p_by: actorId,
    });
    const saved = state(Array.isArray(data) ? data[0] : data);
    if (error || !saved) throw new LinkedinBillingError(503, 'billing_admin_unavailable');
    return saved;
  }

  /**
   * The row "Stop Wassel paying" acts on: the chosen account's, or, once the client's LinkedIn sign-in is gone
   * (the purge deletes the choice), the latest account Wassel was read back on and has not stopped.
   */
  async function stopTarget(account: ChosenLinkedinAccount | null): Promise<BillingAdminState | null> {
    if (account) return current(account.adAccountId);
    const { data, error } = await db.from('app_linkedin_ads_billing_admin').select('*')
      .not('wassel_since', 'is', null).is('stop_requested_at', null).order('updated_at', { ascending: false }).limit(1);
    if (error) throw new LinkedinBillingError(503, 'billing_admin_unavailable');
    return state((data ?? [])[0]);
  }

  async function view() {
    if (!guide()) return { enabled: false as const };
    const account = await chosen();
    const row = await stopTarget(account);
    return {
      enabled: true as const,
      billing_enabled: billing(),
      account: account ? {
        ad_account_id: account.adAccountId, name: account.name, currency: account.currency, status: account.status,
        connected: account.connected, ads_scopes: account.adsScopes,
      } : null,
      billing_admin: row,
      // Shown whenever Wassel was billing admin and has not stopped, whatever the latest read or switch says.
      can_stop: Boolean(row?.wassel_since && !row.stop_requested_at),
      wassel_member_name: process.env.APP_LINKEDIN_ADS_BILLING_ADMIN_NAME?.trim() || null,
    };
  }

  /** "Check again": reads the account's users and serving state with the client's own token (also after a stop). */
  async function check(targetAccount?:string): Promise<BillingAdminState> {
    if (!guide()) throw new LinkedinBillingError(503, 'billing_admin_guide_disabled');
    const wasselPerson = person();
    if (!wasselPerson) throw new LinkedinBillingError(503, 'billing_admin_not_configured');
    if(targetAccount&&!/^\d{1,20}$/.test(targetAccount))throw new LinkedinBillingError(409,'account_not_connected');
    const selected=targetAccount?null:requireChosenLinkedinAccount(await chosen(),false);
    const accountId=targetAccount??selected!.adAccountId;
    const accessToken=targetAccount?(await (options.resolveWasselAccount??(id=>wasselLinkedinAccount(db,id)))(accountId)).token:await token(selected!);
    const permit=targetAccount?options.wasselPermit??wasselPermit(db):options.permit??chosenAccountPermit(db);
    let users, details;
    try {
      users = await linkedinSend(transport, permit, {
        method: 'GET', url: `${LINKEDIN_API}/adAccountUsers?q=accounts&accounts=${encodeURIComponent(accountUrn(accountId))}`, token: accessToken,
      }, accountId);
      details = await linkedinSend(transport, permit, { method: 'GET', url: `${LINKEDIN_API}/adAccounts/${accountId}`, token: accessToken }, accountId);
    } catch {
      return save(accountId, 'unreadable', [], 'LinkedIn could not be read.');
    }
    const result = billingAdminFrom(users.body, accountId, wasselPerson);
    const serving = Array.isArray(record(details.body).servingStatuses)
      ? (record(details.body).servingStatuses as unknown[]).filter((item): item is string => typeof item === 'string') : [];
    return save(accountId, result.status, serving, result.detail);
  }

  /** Turn-on precondition: a fresh read says Wassel is billing admin, nothing is stopped and no billing hold. */
  async function requireWassel(): Promise<BillingAdminState> {
    if (!billing()) throw new LinkedinBillingError(409, 'wassel_not_billing_admin');
    const before = await current(requireChosenLinkedinAccount(await chosen()).adAccountId);
    if (before?.status === 'stop_requested') throw new LinkedinBillingError(409, 'billing_stop_requested');
    const checked = await check();
    if (checked.status === 'stop_requested') throw new LinkedinBillingError(409, 'billing_stop_requested');
    if (checked.status !== 'wassel') throw new LinkedinBillingError(409, 'wassel_not_billing_admin');
    if (checked.serving_statuses.includes('BILLING_HOLD')) throw new LinkedinBillingError(409, 'billing_hold');
    return checked;
  }

  /**
   * Stop Wassel paying, keyed on the billing-admin row so it works after the client disconnects: pause every
   * registered Wassel campaign (the adapter falls back to Wassel's status-only pause), pause outside campaigns
   * with spend, request early close on every open hold so unused money comes back after the 24-hour late-cost
   * window, then record a sticky stop. Removing Wassel as billing admin happens in Campaign Manager.
   */
  async function stop(targetAccount?:string) {
    if (!guide()) throw new LinkedinBillingError(503, 'billing_admin_guide_disabled');
    const row = targetAccount ? await current(targetAccount) : await stopTarget(await chosen());
    if (!row?.wassel_since) throw new LinkedinBillingError(409, 'account_not_connected');
    if (row.removed_confirmed_at) return row;
    const accountId = row.ad_account_id;
    // Retain the stop even when reading campaigns or reaching LinkedIn fails.
    const saved = await save(accountId, 'stop_requested', row.serving_statuses,
      'Stop requested. Remove Wassel as billing admin in Campaign Manager.');
    const { data, error } = await db.from('app_ad_platform_objects').select('external_id,status,campaign_ref,request_key')
      .eq('platform', 'linkedin').eq('kind', 'campaign').eq('parent', accountId).not('external_id', 'is', null);
    if (error) throw new LinkedinBillingError(503, 'campaign_unavailable');
    const rows = (data ?? []).filter(item => !['ENDED', 'refused', 'uncertain', 'creating', 'superseded'].includes(String(item.status)));
    const refs = [...new Set(rows.map(item => String(item.campaign_ref)))];
    const names = refs.length ? await db.from('mos_campaigns').select('id,name').in('id', refs) : { data: [], error: null };
    const nameOf = (item: Record<string, unknown>) => (names.data ?? []).find(named => named.id === item.campaign_ref)?.name as string | undefined
      ?? `LinkedIn ${String(item.external_id)}`;
    const pause = options.pauseCampaign ?? (async (externalId: string) => {
      const { linkedinAdsAdapter } = await import('../ads/adapters/linkedin.js');
      return linkedinAdsAdapter.pause(externalId, { db, actorId, level: 'campaign' });
    });
    const early = options.requestEarlyClose ?? requestEarlyClose;
    const unconfirmed: { name: string; external_id?: string }[] = [];
    for (const item of rows) {
      const externalId = String(item.external_id);
      let paused = false;
      try { paused = (await pause(externalId)).state === 'confirmed'; } catch { paused = false; }
      if (!paused) { unconfirmed.push({ name: nameOf(item), external_id: externalId }); continue; }
      // Unused money returns once LinkedIn's late costs are settled (app_ad_hold_close, 24 hours).
      const { data: hold } = await db.from('app_ad_holds').select('id,status')
        .eq('platform', 'linkedin').eq('external_campaign_id', externalId).maybeSingle();
      if (hold?.status === 'open') {
        try {
          if ((await early(db, String(hold.id))).ok === true) {
            const { error: endingError } = await db.from('app_ad_platform_objects').update({ status: 'ending' }).eq('request_key', String(item.request_key));
            if (endingError) unconfirmed.push({ name: nameOf(item), external_id: externalId });
          } else unconfirmed.push({ name: nameOf(item), external_id: externalId });
        } catch { unconfirmed.push({ name: nameOf(item), external_id: externalId }); }
      }
    }
    let outside: { campaign_name: string; paused: boolean }[] = [];
    let outsideFailed = false;
    try { outside = await checkLinkedinOutsideSpend(db, accountId, 'pause', options); }
    catch { outsideFailed = true; }

    const notPaused = outside.filter(event => !event.paused).map(event => ({ name: event.campaign_name }));
    if (unconfirmed.length || notPaused.length || outsideFailed) {
      throw new LinkedinBillingError(409, unconfirmed.length || notPaused.length ? 'pause_unconfirmed' : 'outside_spend_unavailable', {
        campaigns: [...unconfirmed, ...notPaused],
      });
    }
    return saved;
  }

  return { view, check, requireWassel, stop, current };
}
