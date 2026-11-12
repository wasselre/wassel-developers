import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError } from '../auth.js';
import { assertPreflight, type PreflightSubject } from '../marketingCompliance/assertPreflight.js';
import { adsHoldsEnabled, adsSettlementEnabled } from '../../../src/lib/isolation/adsBilling.js';
import { metaAds } from '../../../src/lib/isolation/deployment.js';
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
    if (value.reason === 'wallet_insufficient') {
      throw new AdsBillingError(402, 'wallet_insufficient', `الرصيد لا يكفي: تحتاج ${money(needed)} ر.س في المحفظة لتفعيل هذه الحملة`, needed);
    }
    throw new AdsBillingError(503, 'wallet_unavailable', 'محفظة الإعلانات غير متاحة الآن. لم تُفعّل الحملة؛ أعد المحاولة.', needed);
  }
  return { ok: true, holdId: value.hold_id, amountHeld: amount(value.amount_held), required, mode: String(value.mode ?? 'wallet') };
}

export async function metaConnectionMode(client: BillingClient): Promise<ConnectionMode> {
  const { data, error } = await client.from('app_social_connections').select('mode')
    .eq('platform', 'meta').eq('account_kind', 'ad_account').eq('external_id', metaAds.adAccountId).limit(2);
  if (error) throw new AdsBillingError(503, 'connection_mode_unavailable', 'تعذر التحقق من نوع حساب الإعلانات. لم تُفعّل الحملة.');
  if ((data ?? []).length > 1) return 'wassel_managed';
  if (!data?.length) return 'client_owned';
  const mode = (data[0] as { mode?: unknown }).mode;
  if (mode === 'client_owned') return mode;
  return 'wassel_managed';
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

export async function beforeActivate(client: BillingClient, input: ActivationBillingInput): Promise<BillingHold | null> {
  await assertPreflight(client, { ...input.subject, amountSar: input.lifetimeBudgetSar });
  checkedBudget(input.lifetimeBudgetSar);
  if (input.platform === 'meta' && (!input.endsAt || !Number.isFinite(Date.parse(input.endsAt)))) {
    throw new AdsBillingError(409, 'campaign_end_required', 'حدد تاريخ انتهاء للمجموعة الإعلانية قبل التفعيل. الميزانيات الكاملة تحتاج تاريخ انتهاء.');
  }
  const mode = input.connectionMode ?? await metaConnectionMode(client);
  if (!adsHoldsEnabled()) {
    if (mode === 'wassel_managed') throw new AdsBillingError(503, 'managed_holds_disabled', 'تفعيل الإعلانات المدفوعة من وصل غير مفعّل بعد');
    return null;
  }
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
  const mode = input.connectionMode ?? await metaConnectionMode(client);
  const hold = await existingHold(client, input.platform, input.campaignRef);
  if (hold?.status === 'closed') throw new AdsBillingError(409, 'hold_closed', 'حجز هذه الحملة مغلق ولا يمكن زيادة ميزانيتها.');
  if (hold?.status === 'open' && input.lifetimeBudgetSar <= amount(hold.lifetime_budget)) {
    return { ok: true, holdId: String(hold.id), amountHeld: amount(hold.amount_held), required: adsHoldsEnabled(), mode: String(hold.wallet_mode ?? 'wallet') };
  }
  if (!adsHoldsEnabled()) {
    if (mode === 'wassel_managed') throw new AdsBillingError(503, 'managed_holds_disabled', 'تفعيل الإعلانات المدفوعة من وصل غير مفعّل بعد');
    return null;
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
    results.push(...await recordDailySpend(client, String(hold.id), daily, dependencies));
  }
  return results;
}
