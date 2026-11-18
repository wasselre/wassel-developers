import { xAdsEnabled } from '../../../src/lib/isolation/xAds.js';
import { tiktokActivationEnabled, snapchatActivationEnabled } from '../../../src/lib/isolation/tiktokSnapchatAds.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError } from '../auth.js';
import { assertPreflight, type PreflightSubject } from '../marketingCompliance/assertPreflight.js';
import { adsHoldsEnabled, adsSettlementEnabled } from '../../../src/lib/isolation/adsBilling.js';
import { googleCampaignsEnabled } from '../../../src/lib/isolation/googleAdsWasselPays.js';
import { linkedinWasselBillingEnabled } from '../../../src/lib/isolation/linkedinAdsWasselPays.js';
import { readManagedMetaRegistry } from '../meta/managed.js';
import type { AdsAdapterPlatform, AdsMutationResult } from './adapters/types.js';

export type BillingClient = Pick<SupabaseClient, 'from' | 'rpc'>;
export type ConnectionMode = 'wassel_managed' | 'client_owned';

export class AdsBillingError extends AuthError {
  readonly code: string;
  readonly neededSar?: number;

  constructor(status: number, code: string, message: string, neededSar?: number) {
    super(status, message);
    this.name = 'AdsBillingError';
    this.code = code;
    if (neededSar !== undefined) this.neededSar = neededSar;
  }
}

export interface ActivationBillingInput {
  platform: AdsAdapterPlatform;
  campaignRef: string;
  lifetimeBudgetSar: number;
  subject: PreflightSubject;
  externalCampaignId?: string;
  endsAt?: string;
  connectionMode?: ConnectionMode;
  payer?: 'wassel' | 'client';
}

export interface BudgetIncreaseInput extends ActivationBillingInput {
  previousLifetimeBudgetSar: number;
}

export interface BillingHold {
  ok: true;
  holdId: string;
  amountHeld: number;
  required: boolean;
  mode: string;
}

export interface DailySpendInput {
  day: string;
  spend?: number;
  platformSpend?: number;
  impressions: number;
  clicks: number;
  externalCampaignId?: string;
}

export interface DailySettlement {
  holdId: string;
  day: string;
  ok: boolean;
  amountSettled: number;
  totalSettled: number;
  overBudget: boolean;
  mode?: string;
  reason?: string;
  /** Spend the platform revised down after Wassel had already charged it; owed back to the company. */
  revisedDownSar?: number;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const amount = (value: unknown): number => Number(value ?? 0);
const money = (value: number): string => new Intl.NumberFormat('en-SA', { maximumFractionDigits: 2 }).format(value);

function validBudget(value: number): boolean {
  return Number.isFinite(value) && value > 0 && Math.abs(Math.round(value * 100) - value * 100) < 0.00001;
}

function checkedBudget(value: number): void {
  if (!validBudget(value)) throw new AdsBillingError(400, 'invalid_lifetime_budget', 'أدخل ميزانية كاملة موجبة بحد أقصى منزلتين عشريتين.');
}

function validDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

async function call<T>(client: BillingClient, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await client.rpc(name, args);
  if (error) throw new AdsBillingError(503, 'wallet_unavailable', 'تعذر الوصول إلى محفظة الإعلانات الآن. لم يُرسل أي تغيير إلى المنصة؛ أعد المحاولة.');
  return data as T;
}

function holdResult(value: Record<string, unknown>, required = true): BillingHold {
  if (value.ok !== true || typeof value.hold_id !== 'string') {
    const needed = amount(value.needed);
    if (value.reason === 'hold_closed') {
      throw new AdsBillingError(409, 'hold_closed', 'انتهت هذه الحملة وسُوّي إنفاقها. أنشئ حملة جديدة بدلاً من إعادة تشغيلها.');
    }
    if (value.reason === 'wallet_insufficient') {
      throw new AdsBillingError(402, 'wallet_insufficient', `الرصيد لا يكفي: تحتاج ${money(needed)} ر.س في المحفظة لتفعيل هذه الحملة`, needed);
    }
    throw new AdsBillingError(503, 'wallet_unavailable', 'محفظة الإعلانات غير متاحة الآن. لم تُفعّل الحملة؛ أعد المحاولة.', needed);
  }
  return { ok: true, holdId: value.hold_id, amountHeld: amount(value.amount_held), required, mode: String(value.mode ?? 'wallet') };
}

/**
 * Who pays Meta for the account campaigns run on, from the same registry the campaign routes use (BW-4):
 * a Wassel-managed registry account, or the client's own chosen account. With no registry account the
 * environment's account is used, and that is Wassel's own advertising account, so it counts as Wassel-managed
 * (a hold is required; activation fails closed while holds are off). An unreadable or incomplete registry, or a
 * client login with nothing chosen, refuses.
 */
export async function metaConnectionMode(client: BillingClient): Promise<ConnectionMode> {
  let registry;
  try {
    registry = await readManagedMetaRegistry(client);
  } catch {
    throw new AdsBillingError(503, 'connection_mode_unavailable', 'تعذر التحقق من نوع حساب الإعلانات. لم تُفعّل الحملة.');
  }
  return registry?.mode ?? 'wassel_managed';
}

async function bindExternalId(client: BillingClient, holdId: string, externalCampaignId?: string): Promise<void> {
  if (!externalCampaignId) return;
  await call(client, 'app_ad_hold_bind', { p_hold: holdId, p_external_campaign_id: externalCampaignId });
}

async function existingHold(client: BillingClient, platform: AdsAdapterPlatform, campaignRef: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await client.from('app_ad_holds').select('id,status,lifetime_budget,amount_held,wallet_mode')
    .eq('platform', platform).eq('campaign_ref', campaignRef).maybeSingle();
  if (error) throw new AdsBillingError(503, 'wallet_unavailable', 'تعذر قراءة حجز ميزانية الحملة. لم يُرسل أي تغيير إلى المنصة.');
  return data as Record<string, unknown> | null;
}

/** A hold is never opened where this deployment cannot settle the platform's daily spend. */
function settledPlatform(platform: AdsAdapterPlatform): boolean {
  return platform === 'meta' || (platform === 'google_ads' && googleCampaignsEnabled())
    || (platform === 'linkedin' && linkedinWasselBillingEnabled())
    || (platform === 'tiktok' && tiktokActivationEnabled()) || (platform === 'snapchat' && snapchatActivationEnabled()) || (platform === 'x' && xAdsEnabled('activation'));
}

/**
 * A client-owned account normally pays the platform itself. `payer: 'wassel'` is the reviewed Google and LinkedIn
 * exception: Wassel's live approved payments account (Google) or billing-admin member (LinkedIn) pays, so the budget
 * is held even though the account is client-owned.
 */
async function holdNeeded(client: BillingClient, input: ActivationBillingInput): Promise<boolean> {
  const mode = input.connectionMode ?? await metaConnectionMode(client);
  if (input.payer !== 'wassel' && mode === 'client_owned') return false;
  if (!adsHoldsEnabled()) throw new AdsBillingError(503, 'managed_holds_disabled', 'تفعيل الإعلانات المدفوعة من وصل غير مفعّل بعد');
  if (!settledPlatform(input.platform)) {
    throw new AdsBillingError(503, 'platform_billing_unavailable', 'الإعلانات المدفوعة من وصل على هذه المنصة غير متاحة بعد. لم تُفعّل الحملة.');
  }
  return true;
}

export async function beforeActivate(client: BillingClient, input: ActivationBillingInput): Promise<BillingHold | null> {
  // The copy and landing-page check. No REGA licence and no Wassel review (owner, 13 November 2026).
  await assertPreflight(client, { ...input.subject, amountSar: input.lifetimeBudgetSar });
  checkedBudget(input.lifetimeBudgetSar);
  if (input.platform === 'meta' && (!input.endsAt || !Number.isFinite(Date.parse(input.endsAt)))) {
    throw new AdsBillingError(409, 'campaign_end_required', 'حدد تاريخ انتهاء للمجموعة الإعلانية قبل التفعيل. الميزانيات الكاملة تحتاج تاريخ انتهاء.');
  }
  if (!await holdNeeded(client, input)) return null;
  const opened = await call<Record<string, unknown>>(client, 'app_ad_hold_open', {
    p_platform: input.platform, p_campaign_ref: input.campaignRef,
    p_lifetime_budget: input.lifetimeBudgetSar, p_ends_at: input.endsAt ?? null,
  });
  const result = holdResult(opened);
  await bindExternalId(client, result.holdId, input.externalCampaignId);
  return result;
}

export async function beforeBudgetIncrease(client: BillingClient, input: BudgetIncreaseInput): Promise<BillingHold | null> {
  checkedBudget(input.lifetimeBudgetSar);
  checkedBudget(input.previousLifetimeBudgetSar);
  // A larger budget changes neither the copy nor the landing page, and Wassel no longer reviews ads by
  // amount (owner, 13 November 2026), so only the wallet hold below follows the new amount.
  const hold = await existingHold(client, input.platform, input.campaignRef);
  if (hold?.status === 'closed') throw new AdsBillingError(409, 'hold_closed', 'انتهت هذه الحملة وسُوّي إنفاقها. أنشئ حملة جديدة بدلاً من زيادة ميزانيتها.');
  if (!await holdNeeded(client, input)) return null;
  if (hold?.status === 'open' && input.lifetimeBudgetSar <= amount(hold.lifetime_budget)) {
    return { ok: true, holdId: String(hold.id), amountHeld: amount(hold.amount_held), required: true, mode: String(hold.wallet_mode ?? 'wallet') };
  }
  const increased = hold?.status === 'open';
  const result = await call<Record<string, unknown>>(client, increased ? 'app_ad_hold_increase' : 'app_ad_hold_open', increased ? {
    p_hold: hold.id, p_lifetime_budget: input.lifetimeBudgetSar, p_ends_at: input.endsAt ?? null,
  } : {
    p_platform: input.platform, p_campaign_ref: input.campaignRef,
    p_lifetime_budget: input.lifetimeBudgetSar, p_ends_at: input.endsAt ?? null,
  });
  const settled = holdResult(result);
  await bindExternalId(client, settled.holdId, input.externalCampaignId);
  return settled;
}

export interface SettlementDependencies {
  enabled?: boolean;
  pause?: (externalCampaignId: string, platform: AdsAdapterPlatform) => Promise<AdsMutationResult>;
}

export async function recordDailySpend(client: BillingClient, holdId: string, rows: DailySpendInput[], dependencies: SettlementDependencies = {}): Promise<DailySettlement[]> {
  if (!(dependencies.enabled ?? adsSettlementEnabled()) || !rows.length) return [];
  const { data: hold, error } = await client.from('app_ad_holds').select('id,platform,external_campaign_id').eq('id', holdId).maybeSingle();
  if (error || !hold) throw new AdsBillingError(503, 'hold_unavailable', 'تعذر قراءة حجز الحملة لتسوية إنفاقها. سيُعاد استيراد الأرقام.');
  const results: DailySettlement[] = [];
  const ordered = [...rows].sort((a, b) => a.day.localeCompare(b.day));
  const seen = new Set<string>();
  for (const row of ordered) {
    const spend = row.platformSpend ?? row.spend;
    if (!validDay(row.day) || seen.has(row.day) || spend === undefined || !Number.isFinite(spend) || spend < 0
      || !Number.isSafeInteger(row.impressions) || row.impressions < 0 || !Number.isSafeInteger(row.clicks) || row.clicks < 0) {
      throw new AdsBillingError(400, 'invalid_daily_spend', 'أرقام الإنفاق اليومية غير صالحة. لم تُسجّل تسوية جديدة.');
    }
    seen.add(row.day);
    const raw = await call<Record<string, unknown>>(client, 'app_ad_spend_record', {
      p_hold: holdId, p_day: row.day, p_platform_spend: spend, p_impressions: row.impressions, p_clicks: row.clicks,
    });
    const result: DailySettlement = {
      holdId, day: row.day, ok: raw.ok === true, amountSettled: amount(raw.amount_settled),
      totalSettled: amount(raw.total_settled), overBudget: raw.over_budget === true,
      ...(raw.mode ? { mode: String(raw.mode) } : {}), ...(raw.reason ? { reason: String(raw.reason) } : {}),
      ...(amount(raw.revised_down_sar) > 0 ? { revisedDownSar: amount(raw.revised_down_sar) } : {}),
    };
    results.push(result);
    if (!result.ok) throw new AdsBillingError(503, result.reason ?? 'wallet_unavailable', 'لم تكتمل تسوية الإنفاق. ستعيد المزامنة المحاولة دون ازدواج الشحن.', amount(raw.needed));
    if (result.overBudget) {
      const externalCampaignId = row.externalCampaignId ?? (hold.external_campaign_id as string | null);
      if (!externalCampaignId) throw new AdsBillingError(503, 'campaign_binding_required', 'تجاوز الإنفاق الميزانية ولا يمكن إيقاف الحملة قبل ربط معرّفها.');
      const pause = dependencies.pause ?? (async (id: string, platform: AdsAdapterPlatform) => {
        const { getAdsAdapter } = await import('./adapters/registry.js');
        return getAdsAdapter(platform).pause(id, { db: client as SupabaseClient, level: 'campaign' });
      });
      const paused = await pause(externalCampaignId, hold.platform as AdsAdapterPlatform);
      if (paused.state !== 'confirmed') throw new AdsBillingError(503, 'pause_unconfirmed', 'تجاوز الإنفاق الميزانية ولم يتأكد إيقاف الحملة. تحقق من الإيقاف قبل أي تشغيل آخر.');
    }
  }
  return results;
}

export async function closeHold(client: BillingClient, holdId: string): Promise<Record<string, unknown>> {
  return call<Record<string, unknown>>(client, 'app_ad_hold_close', { p_hold: holdId });
}

export async function requestEarlyClose(client: BillingClient, holdId: string): Promise<Record<string, unknown>> {
  return call<Record<string, unknown>>(client, 'app_ad_hold_request_early_close', { p_hold: holdId });
}

/** Releases a hold with no recorded spend (the platform refused the turn-on). Refused by the database once any spend exists. */
export async function cancelHold(client: BillingClient, platform: AdsAdapterPlatform, campaignRef: string): Promise<Record<string, unknown> | null> {
  const hold = await existingHold(client, platform, campaignRef);
  if (!hold || hold.status !== 'open') return null;
  return call<Record<string, unknown>>(client, 'app_ad_hold_cancel', { p_hold: hold.id });
}

const CLOSE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
const EARLY_CLOSE_AFTER_MS = 24 * 60 * 60 * 1000;

interface DueHold {
  id: string;
  platform: AdsAdapterPlatform;
  campaign_ref: string;
  external_campaign_id: string | null;
  opened_at: string;
  status: string;
}

export interface CloseDueDependencies {
  /** Restrict scheduled settlement to the account whose spending was just checked. */
  holdIds?: string[];
  syncLifecycleHold?: (client:BillingClient,hold:DueHold & {external_campaign_id:string},now:number)=>Promise<unknown>;
  syncGoogleHold?: (client: BillingClient, hold: DueHold & { external_campaign_id: string }, now: number) => Promise<unknown>;
  syncLinkedinHold?: (client: BillingClient, hold: DueHold & { external_campaign_id: string }, now: number) => Promise<unknown>;
}

async function markGoogleEnded(client: BillingClient, hold: DueHold): Promise<void> {
  if (!hold.external_campaign_id) throw new AdsBillingError(503, 'campaign_unavailable', 'تعذر تحديد الحملة المنتهية لحفظ حالتها.');
  const { data, error } = await client.from('app_ad_platform_objects').update({ status: 'ENDED' })
    .eq('platform', hold.platform).eq('kind', 'campaign').eq('campaign_ref', hold.campaign_ref)
    .eq('external_id', hold.external_campaign_id).select('request_key').maybeSingle();
  if (error || !data) throw new AdsBillingError(503, 'campaign_unavailable', 'أُغلق الحجز، لكن تعذر حفظ انتهاء الحملة. أعد المزامنة.');
}

/**
 * Final settlement releases normal holds three days after their end and Google or LinkedIn early-close holds after
 * 24 hours. Their cost is synchronized again immediately before closing; one failure never stops the other holds.
 */
export async function closeDueHolds(client: BillingClient, now = Date.now(), enabled = adsSettlementEnabled(), dependencies: CloseDueDependencies = {}): Promise<Array<{ holdId: string; ok: boolean; reason?: string }>> {
  if (!enabled) return [];
  const cutoff = new Date(now - CLOSE_AFTER_MS).toISOString();
  const earlyCutoff = new Date(now - EARLY_CLOSE_AFTER_MS).toISOString();
  if (dependencies.holdIds?.length === 0) return [];
  let query = client.from('app_ad_holds')
    .select('id,platform,campaign_ref,external_campaign_id,opened_at,status').eq('status', 'open')
    .or(`ends_at.lte.${cutoff},early_close_requested_at.lte.${earlyCutoff}`);
  if (dependencies.holdIds) query = query.in('id', dependencies.holdIds);
  const { data, error } = await query.limit(200);
  if (error) throw new AdsBillingError(503, 'hold_unavailable', 'تعذر قراءة الحملات المنتهية لتسويتها. ستُعاد المحاولة.');
  const results: Array<{ holdId: string; ok: boolean; reason?: string }> = [];
  for (const row of data ?? []) {
    const hold = row as DueHold;
    const holdId = String(hold.id);
    try {
      if (hold.platform === 'google_ads') {
        if (!hold.external_campaign_id) throw new AdsBillingError(503, 'campaign_binding_required', 'تعذر تحديد حملة Google قبل التسوية النهائية.');
        const googleHold = { ...hold, external_campaign_id: hold.external_campaign_id };
        const sync = dependencies.syncGoogleHold ?? (async (syncClient: BillingClient, syncHoldRow: DueHold & { external_campaign_id: string }, at: number) => {
          const { syncHold } = await import('../googleAds/spendSync.js');
          return syncHold(syncClient as SupabaseClient, 'server', syncHoldRow, {
            now: () => at, fromHoldStart: true, close: async () => [],
          });
        });
        await sync(client, googleHold, now);
      }
      if (hold.platform === 'linkedin') {
        if (!hold.external_campaign_id) throw new AdsBillingError(503, 'campaign_binding_required', 'تعذر تحديد حملة لينكدإن قبل التسوية النهائية.');
        const linkedinHold = { ...hold, external_campaign_id: hold.external_campaign_id };
        const sync = dependencies.syncLinkedinHold ?? (async (syncClient: BillingClient, syncHoldRow: DueHold & { external_campaign_id: string }, at: number) => {
          const { syncLinkedinHold } = await import('../linkedinAds/spendSync.js');
          return syncLinkedinHold(syncClient as SupabaseClient, 'server', syncHoldRow, {
            now: () => at, fromHoldStart: true, close: async () => [],
          });
        });
        await sync(client, linkedinHold, now);
      }
      if (hold.platform==='tiktok'||hold.platform==='snapchat'||hold.platform==='x') {
        if(!hold.external_campaign_id)throw new AdsBillingError(503,'campaign_binding_required','The campaign must be reconciled before releasing its hold.');
        const bound={...hold,external_campaign_id:hold.external_campaign_id};
        const sync=dependencies.syncLifecycleHold??(async (syncClient:BillingClient,row:DueHold & {external_campaign_id:string})=>{
          const {syncLifecycleCampaign}=await import('../adRoutes/lifecycle.js');
          const db=syncClient as SupabaseClient;
          const options=row.platform==='tiktok'?(await import('../tiktokAds/campaigns.js')).tiktokLifecycleOptions(db)
            :row.platform==='snapchat'?(await import('../snapchatAds/campaigns.js')).snapchatLifecycleOptions(db):(await import('../xAds/campaigns.js')).xLifecycleOptions(db);
          return syncLifecycleCampaign(db,row.platform as 'tiktok'|'snapchat'|'x',row.external_campaign_id,'ads-settlement',options);
        });
        await sync(client,bound,now);
      }
      const closed = await closeHold(client, holdId);
      if (closed.ok === true && (hold.platform === 'google_ads' || hold.platform === 'linkedin' || hold.platform==='tiktok'||hold.platform==='snapchat'||hold.platform==='x')) await markGoogleEnded(client, hold);
      results.push({ holdId, ok: closed.ok === true, ...(closed.reason ? { reason: String(closed.reason) } : {}) });
    } catch (e) {
      results.push({ holdId, ok: false, reason: e instanceof AdsBillingError ? e.code : e instanceof Error && 'code' in e ? String(e.code) : 'close_failed' });
    }
  }
  return results;
}

export async function settleMetaDailyRows(client: BillingClient, rows: Record<string, unknown>[], dependencies: SettlementDependencies = {}): Promise<DailySettlement[]> {
  if (!(dependencies.enabled ?? adsSettlementEnabled()) || !rows.length) return [];
  const ids = [...new Set(rows.map(row => row.meta_id).filter((id): id is string => typeof id === 'string'))];
  if (!ids.length) return [];
  const { data: holds, error } = await client.from('app_ad_holds').select('id,external_campaign_id')
    .eq('platform', 'meta').eq('status', 'open').in('external_campaign_id', ids);
  if (error) throw new AdsBillingError(503, 'hold_unavailable', 'تعذر مطابقة أرقام ميتا مع حجوز الحملات. ستُعاد المزامنة.');
  const results: DailySettlement[] = [];
  for (const hold of holds ?? []) {
    const daily = rows.filter(row => row.meta_id === hold.external_campaign_id).map(row => ({
      day: String(row.day), spend: Number(row.spend), impressions: Number(row.impressions), clicks: Number(row.clicks),
      externalCampaignId: String(hold.external_campaign_id),
    }));
    // One hold's settlement problem never stops the import of the others; it is retried on the next sync.
    try {
      results.push(...await recordDailySpend(client, String(hold.id), daily, dependencies));
    } catch (e) {
      results.push({ holdId: String(hold.id), day: daily[0]?.day ?? '', ok: false, amountSettled: 0, totalSettled: 0, overBudget: false,
        reason: e instanceof AdsBillingError ? e.code : 'settlement_failed' });
    }
  }
  return results;
}
