/**
 * The Paid ads screen: Meta's objects as this company's sync holds them, and the
 * paid ad settings. Changes at Meta go through /api/meta (src/lib/metaConnection/client.ts).
 */
import { supabase } from '@/lib/supabase';
import { DEFAULT_AD_SETTINGS, type PaidAdSettings } from '@/lib/metaConnection/adSettings';
import { metaChange, metaChangeRecheck, savedAudiences, loadMetaConnection } from '@/lib/metaConnection/client';
import type { ManagedChange, ManagedLevel } from '@/lib/metaConnection/management';
import type { MetaConnectionStatus } from '@/lib/metaConnection/types';
import type { CoverageState } from '@/lib/campaignResults/client';

export interface PaidObject {
  meta_id: string;
  level: ManagedLevel;
  name: string | null;
  status: string | null;
  effective_status: string | null;
  objective: string | null;
  optimization_goal: string | null;
  daily_budget: number | null;
  lifetime_budget: number | null;
  budget_remaining: number | null;
  campaign_meta_id: string | null;
  adset_meta_id: string | null;
  issues: { summary: string | null; message: string | null }[];
  app_campaign_id: string | null;
  open_change: { id: string; action: string; status: string; created_at: string } | null;
  /** Absent for someone without performance.view: unknown, never zero. */
  spend?: number;
  impressions?: number;
  link_clicks?: number;
  conversations?: number;
  first_replies?: number;
  leads?: number;
  new_clients?: number;
}

export interface PaidAds {
  enabled: boolean;
  currency: string | null;
  timezone: string;
  updated_at: string | null;
  from: string;
  to: string;
  /** The person may see results (performance.view). */
  results: boolean;
  /**
   * How much of [from, to] Meta's import covers (app_private.meta_import_coverage, migration
   * 20261103600100). Absent from a server older than that migration.
   */
  coverage?: { state: CoverageState; covered_from: string | null; covered_to: string | null };
  campaigns: PaidObject[];
  adsets: PaidObject[];
  ads: PaidObject[];
}

export interface ChangeOutcome { id: string; status: 'confirmed' | 'rejected' | 'uncertain'; reason?: string }

export interface PaidAdsApi {
  load(from: string | null, to: string | null): Promise<PaidAds>;
  connection(): Promise<MetaConnectionStatus>;
  change(metaId: string, change: ManagedChange): Promise<ChangeOutcome>;
  recheck(changeId: string): Promise<ChangeOutcome>;
  settings(): Promise<PaidAdSettings>;
  saveSettings(settings: PaidAdSettings): Promise<PaidAdSettings>;
  audiences(): Promise<{ id: string; name: string }[]>;
}

export const paidAdsApi: PaidAdsApi = {
  load: async (from, to) => {
    if (!supabase) throw new Error('Backend is not configured.');
    const { data, error } = await supabase.rpc('app_paid_ads', { p_from: from, p_to: to });
    if (error) throw new Error(error.message);
    return data as PaidAds;
  },
  connection: loadMetaConnection,
  change: metaChange,
  recheck: metaChangeRecheck,
  settings: async () => {
    if (!supabase) throw new Error('Backend is not configured.');
    const { data, error } = await supabase.from('app_marketing_ad_settings').select('*').eq('id', true).maybeSingle();
    if (error) throw new Error(error.message);
    return (data as PaidAdSettings | null) ?? DEFAULT_AD_SETTINGS;
  },
  saveSettings: async (settings) => {
    if (!supabase) throw new Error('Backend is not configured.');
    const { data, error } = await supabase.rpc('app_marketing_ad_settings_save', { p_settings: settings, p_base_version: settings.version });
    if (error) throw new Error(error.message);
    return data as PaidAdSettings;
  },
  audiences: savedAudiences,
};

/** A status Meta reports as off, whatever the reason. */
export const isRunning = (o: Pick<PaidObject, 'status'>) => o.status === 'ACTIVE';

/** Cost per lead; null when there is nothing to divide by. */
export const costPerLead = (o: Pick<PaidObject, 'spend' | 'leads'>) => (o.spend === undefined || !o.leads ? null : o.spend / o.leads);

/** Everything under a Meta campaign or ad set that the filter should keep. */
export function belongsTo(o: PaidObject, campaign: string): boolean {
  return !campaign || o.campaign_meta_id === campaign || o.meta_id === campaign;
}
