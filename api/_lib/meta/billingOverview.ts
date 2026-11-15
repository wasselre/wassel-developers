// B23, Meta option (b): the overview of the client-owned ad account Wassel runs campaigns on
// (docs/marketing/platforms/meta.md §9). Read-only: one documented GET on the ad account node, then what
// Wassel already imported (app_meta_objects, app_meta_insights_total). Meta bills the client's own card;
// Wassel holds nothing for this account and sends nothing to Meta from here.
import type { SupabaseClient } from '@supabase/supabase-js';
import { MetaApiError, MetaMarketingClient, type MetaAdAccountBilling, type MetaConfig } from '../marketing/metaMarketingApi.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { resolveMetaConnectionConfig, type MetaRegistryClient, type ResolvedMetaConfig } from './managed.js';
import {
  ACCOUNT_BILLING_FIELDS, ACCOUNT_BILLING_FIELDS_WITHOUT_DETAILS, metaBillingCapability, metaBillingOverviewEnabled, metaClientFeeEnabled,
  type MetaBillingCapability,
} from '../../../src/lib/isolation/metaBilling.js';
import {
  accountMoney, paymentStateOf, type MetaBillingCampaign, type MetaBillingOverview,
} from '../../../src/lib/metaBilling/overview.js';

type Database = Pick<SupabaseClient, 'from' | 'rpc'>;

export interface BillingOverviewDependencies {
  env: Record<string, string | undefined>;
  client: Database;
  resolve: (env: NodeJS.ProcessEnv, client: MetaRegistryClient) => Promise<ResolvedMetaConfig>;
  readAccount: (config: MetaConfig, fields: string) => Promise<MetaAdAccountBilling>;
  now: () => Date;
  capability: MetaBillingCapability;
}

/** Meta's permission errors (codes 10 and 200): `funding_source_details` needs the MANAGE task. */
const PERMISSION_CODES = new Set([10, 200]);
/** An invalid or expired token: the client must reconnect. */
const TOKEN_CODES = new Set([102, 190]);
const CAMPAIGN_LIMIT = 50;

const finite = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
};

/** Active campaigns on that account with Wassel's last imported lifetime spend. Budgets are stored in major units. */
export async function activeCampaigns(client: Database, adAccount: string): Promise<{ campaigns: MetaBillingCampaign[]; spendReadAt: string | null }> {
  const { data, error } = await client.from('app_meta_objects')
    .select('meta_id,name,daily_budget,lifetime_budget,effective_status')
    .eq('level', 'campaign').eq('ad_account_id', adAccount).eq('effective_status', 'ACTIVE')
    .order('name', { ascending: true }).limit(CAMPAIGN_LIMIT);
  if (error) throw new Error('Meta campaigns are unavailable.');
  const rows = (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>;
  const ids = rows.map(row => row.meta_id).filter((id): id is string => typeof id === 'string');
  const spend = new Map<string, number | null>();
  let spendReadAt: string | null = null;
  if (ids.length) {
    const totals = await client.from('app_meta_insights_total').select('meta_id,spend,fetched_at').eq('level', 'campaign').in('meta_id', ids);
    if (totals.error) throw new Error('Meta spend is unavailable.');
    for (const row of (Array.isArray(totals.data) ? totals.data : []) as Array<Record<string, unknown>>) {
      if (typeof row.meta_id === 'string') spend.set(row.meta_id, finite(row.spend));
      if (typeof row.fetched_at === 'string' && Number.isFinite(Date.parse(row.fetched_at))
        && (!spendReadAt || Date.parse(row.fetched_at) > Date.parse(spendReadAt))) spendReadAt = new Date(row.fetched_at).toISOString();
    }
  }
  const campaigns = rows.filter(row => typeof row.meta_id === 'string').map(row => ({
    metaId: String(row.meta_id),
    name: typeof row.name === 'string' && row.name.trim() ? row.name : String(row.meta_id),
    dailyBudget: finite(row.daily_budget),
    lifetimeBudget: finite(row.lifetime_budget),
    spend: spend.get(String(row.meta_id)) ?? null,
  }));
  return { campaigns, spendReadAt };
}

/** The client's Meta login this account came through and who connected it; best effort, never fails the overview. */
export async function connectionOwner(client: Database): Promise<{ name: string; connectedBy?: { ar: string; en: string } } | undefined> {
  try {
    const { data, error } = await client.from('app_social_connections').select('display_name,connected_by,health')
      .eq('platform', 'meta').eq('mode', 'client_owned').eq('account_kind', 'business');
    if (error || !Array.isArray(data)) return undefined;
    const login = (data as Array<Record<string, unknown>>).find(row => row.health !== 'revoked');
    if (!login || typeof login.display_name !== 'string') return undefined;
    const by = typeof login.connected_by === 'string' ? login.connected_by : '';
    if (!/^[0-9a-f-]{36}$/i.test(by)) return { name: login.display_name };
    const people = await client.from('users').select('name_ar,name_en').or(`id.eq.${by},auth_uid.eq.${by}`).limit(1);
    const person = !people.error && Array.isArray(people.data) ? people.data[0] as Record<string, unknown> | undefined : undefined;
    return person && typeof person.name_ar === 'string' && typeof person.name_en === 'string'
      ? { name: login.display_name, connectedBy: { ar: person.name_ar, en: person.name_en } }
      : { name: login.display_name };
  } catch {
    return undefined;
  }
}

export async function metaBillingOverview(dependencies: Partial<BillingOverviewDependencies> = {}): Promise<MetaBillingOverview> {
  const env = dependencies.env ?? process.env;
  // Off: no registry read, no Graph call.
  if (!metaBillingOverviewEnabled(env, dependencies.capability ?? metaBillingCapability)) return { state: 'off' };
  const deps: BillingOverviewDependencies = {
    env,
    client: dependencies.client ?? getServiceSupabase(),
    resolve: dependencies.resolve ?? resolveMetaConnectionConfig,
    readAccount: dependencies.readAccount ?? ((config, fields) => new MetaMarketingClient(config).getAdAccountBilling(fields)),
    now: dependencies.now ?? (() => new Date()),
    capability: dependencies.capability ?? metaBillingCapability,
  };
  let resolved: ResolvedMetaConfig;
  try {
    resolved = await deps.resolve(env as NodeJS.ProcessEnv, deps.client);
  } catch {
    return { state: 'unavailable', reason: 'reconnect' };
  }
  if (resolved.kind === 'choice_required') return { state: 'choice_required', need: resolved.need };
  if (resolved.kind === 'managed_unavailable' || resolved.kind === 'legacy_invalid') return { state: 'unavailable', reason: 'reconnect' };
  // Wassel's own account (environment or Wassel-managed): not the client's card, so no client overview.
  if (resolved.kind !== 'managed' || resolved.mode !== 'client_owned') return { state: 'not_client_owned' };
  const config = resolved.config;

  let account: MetaAdAccountBilling;
  let detailsRead = true;
  try {
    account = await deps.readAccount(config, ACCOUNT_BILLING_FIELDS);
  } catch (error) {
    if (error instanceof MetaApiError && TOKEN_CODES.has(error.code ?? -1)) return { state: 'unavailable', reason: 'reconnect' };
    if (!(error instanceof MetaApiError) || !PERMISSION_CODES.has(error.code ?? -1)) return { state: 'unavailable', reason: 'meta' };
    detailsRead = false;
    try {
      account = await deps.readAccount(config, ACCOUNT_BILLING_FIELDS_WITHOUT_DETAILS);
    } catch (again) {
      if (again instanceof MetaApiError && TOKEN_CODES.has(again.code ?? -1)) return { state: 'unavailable', reason: 'reconnect' };
      return { state: 'unavailable', reason: 'meta' };
    }
  }
  const currency = typeof account?.currency === 'string' && /^[A-Z]{3}$/.test(account.currency) ? account.currency : '';
  if (!currency) return { state: 'unavailable', reason: 'meta' };
  const adAccount = `act_${config.adAccountId}`;
  const { payment, note } = paymentStateOf(account, detailsRead);
  let imported: { campaigns: MetaBillingCampaign[]; spendReadAt: string | null };
  try { imported = await activeCampaigns(deps.client, adAccount); } catch { return { state: 'unavailable', reason: 'meta' }; }
  const connection = note === 'manage_task_missing' ? await connectionOwner(deps.client) : undefined;
  const spendCap = accountMoney(account.spend_cap, currency);
  const label = account.funding_source_details && typeof account.funding_source_details.display_string === 'string'
    ? account.funding_source_details.display_string.slice(0, 60) : '';
  return {
    state: 'ok',
    account: {
      id: adAccount, currency,
      amountSpent: accountMoney(account.amount_spent, currency),
      spendCap: spendCap === 0 ? null : spendCap,
      balance: accountMoney(account.balance, currency),
      accountStatus: typeof account.account_status === 'number' ? account.account_status : null,
      disableReason: typeof account.disable_reason === 'number' ? account.disable_reason : null,
    },
    payment,
    ...(note ? { paymentNote: note } : {}),
    ...(payment === 'has_payment_method' && label ? { paymentLabel: label } : {}),
    campaigns: imported.campaigns,
    readAt: deps.now().toISOString(),
    spendReadAt: imported.spendReadAt,
    feeOnSpend: metaClientFeeEnabled(env, deps.capability),
    ...(connection ? { connection } : {}),
  };
}
