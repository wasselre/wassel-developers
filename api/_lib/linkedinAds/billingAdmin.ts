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

  async function view() {
    if (!guide()) return { enabled: false as const };
    const account = await chosen();
    return {
      enabled: true as const,
      billing_enabled: billing(),
      account: account ? {
        ad_account_id: account.adAccountId, name: account.name, currency: account.currency, status: account.status,
        connected: account.connected, ads_scopes: account.adsScopes,
      } : null,
      billing_admin: account ? await current(account.adAccountId) : null,
      wassel_member_name: process.env.APP_LINKEDIN_ADS_BILLING_ADMIN_NAME?.trim() || null,
    };
  }

  /** "Check again": reads the account's users and serving state with the client's own token. */
  async function check(): Promise<BillingAdminState> {
    if (!guide()) throw new LinkedinBillingError(503, 'billing_admin_guide_disabled');
    const wasselPerson = person();
    if (!wasselPerson) throw new LinkedinBillingError(503, 'billing_admin_not_configured');
    const account = requireChosenLinkedinAccount(await chosen(), false);
    const accessToken = await token(account);
    const permit = options.permit ?? chosenAccountPermit(db);
    let users, details;
    try {
      users = await linkedinSend(transport, permit, {
        method: 'GET', url: `${LINKEDIN_API}/adAccountUsers?q=accounts&accounts=${encodeURIComponent(accountUrn(account.adAccountId))}`, token: accessToken,
      }, account.adAccountId);
      details = await linkedinSend(transport, permit, { method: 'GET', url: `${LINKEDIN_API}/adAccounts/${account.adAccountId}`, token: accessToken }, account.adAccountId);
    } catch {
      return save(account.adAccountId, 'unreadable', [], 'LinkedIn could not be read.');
    }
    const result = billingAdminFrom(users.body, account.adAccountId, wasselPerson);
    const serving = Array.isArray(record(details.body).servingStatuses)
      ? (record(details.body).servingStatuses as unknown[]).filter((item): item is string => typeof item === 'string') : [];
    return save(account.adAccountId, result.status, serving, result.detail);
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
   * Stop Wassel paying: pause every registered Wassel campaign and every outside campaign with spend, then record
   * a sticky stop. Removing Wassel as billing admin happens in Campaign Manager (no documented API).
   */
  async function stop() {
    if (!guide()) throw new LinkedinBillingError(503, 'billing_admin_guide_disabled');
    const account = await chosen();
    if (!account) throw new LinkedinBillingError(409, 'account_not_connected');
    const { data, error } = await db.from('app_ad_platform_objects').select('external_id,status')
      .eq('platform', 'linkedin').eq('kind', 'campaign').eq('parent', account.adAccountId).not('external_id', 'is', null);
    if (error) throw new LinkedinBillingError(503, 'campaign_unavailable');
    const pause = options.pauseCampaign ?? (async (externalId: string) => {
      const { linkedinAdsAdapter } = await import('../ads/adapters/linkedin.js');
      return linkedinAdsAdapter.pause(externalId, { db, actorId, level: 'campaign' });
    });
    const unconfirmed: string[] = [];
    for (const row of data ?? []) {
      if (['ENDED', 'refused', 'uncertain', 'creating'].includes(String(row.status))) continue;
      try { if ((await pause(String(row.external_id))).state !== 'confirmed') unconfirmed.push(String(row.external_id)); }
      catch { unconfirmed.push(String(row.external_id)); }
    }
    let outside: { campaign_name: string; paused: boolean }[] = [];
    try { outside = await checkLinkedinOutsideSpend(db, account.adAccountId, 'pause', options); }
    catch { unconfirmed.push('outside'); }
    const saved = await save(account.adAccountId, 'stop_requested', (await current(account.adAccountId))?.serving_statuses ?? [],
      'Wassel stopped paying. Remove Wassel as billing admin in Campaign Manager.');
    const notPaused = outside.filter(event => !event.paused).map(event => event.campaign_name);
    if (unconfirmed.length || notPaused.length) {
      throw new LinkedinBillingError(409, 'pause_unconfirmed', { campaigns: [...unconfirmed.filter(id => id !== 'outside').map(id => ({ name: id, external_id: id })), ...notPaused.map(name => ({ name }))] });
    }
    return saved;
  }

  return { view, check, requireWassel, stop, current };
}
