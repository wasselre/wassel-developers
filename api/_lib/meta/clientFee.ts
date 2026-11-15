// B23, Meta option (b): Wassel's fee on the client's real Meta spend. Meta charges the client's own card for
// the spend; Wassel's wallet is charged only its ads_spend margin from the price list, day by day, so the
// /m/spend statement still shows platform spend and Wassel's fee separately (app_ad_client_fee_daily).
// The owner has NOT decided whether Wassel charges this fee (meta-credit-lines.md, 15 November 2026):
// with `metaClientFeeEnabled` off nothing is read, recorded or charged.
import type { SupabaseClient } from '@supabase/supabase-js';
import { metaClientFeeEnabled } from '../../../src/lib/isolation/metaBilling.js';
import { readManagedMetaRegistry, type ManagedMetaRegistry, type MetaRegistryClient } from './managed.js';

type Database = Pick<SupabaseClient, 'from' | 'rpc'>;

export interface ClientFeeResult {
  campaign: string;
  day: string;
  ok: boolean;
  feeSar?: number;
  chargedSar?: number;
  reason?: string;
}

export interface ClientFeeDependencies {
  enabled?: boolean;
  registry?: (client: MetaRegistryClient) => Promise<ManagedMetaRegistry | null>;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CAMPAIGN = /^\d{5,25}$/;

/**
 * Called after each campaign-level Insights import (api/meta-insights.ts). Only for the client's own chosen ad
 * account: a Wassel-managed account is settled through its hold instead (api/_lib/ads/billing.ts), never both.
 * One row's failure never stops the others; the next import retries without charging twice (the database keys
 * every wallet charge by campaign, day and amount).
 */
export async function chargeMetaClientFees(client: Database, rows: Record<string, unknown>[], dependencies: ClientFeeDependencies = {}): Promise<ClientFeeResult[]> {
  if (!(dependencies.enabled ?? metaClientFeeEnabled()) || !rows.length) return [];
  let registry: ManagedMetaRegistry | null;
  try {
    registry = await (dependencies.registry ?? readManagedMetaRegistry)(client);
  } catch {
    return [];
  }
  if (registry?.mode !== 'client_owned') return [];
  const adAccount = `act_${registry.adAccount.external_id.replace(/^act_/, '')}`;
  const results: ClientFeeResult[] = [];
  for (const row of rows) {
    const campaign = typeof row.meta_id === 'string' ? row.meta_id : '';
    const day = typeof row.day === 'string' ? row.day : '';
    const spend = Number(row.spend);
    if (!CAMPAIGN.test(campaign) || !DAY.test(day) || !Number.isFinite(spend) || spend < 0) {
      results.push({ campaign, day, ok: false, reason: 'invalid_row' });
      continue;
    }
    try {
      const { data, error } = await client.rpc('app_ad_client_fee_record', {
        p_platform: 'meta', p_ad_account: adAccount, p_external_campaign_id: campaign, p_day: day, p_platform_spend: spend,
      });
      if (error) { results.push({ campaign, day, ok: false, reason: 'database_unavailable' }); continue; }
      const answer = (data ?? {}) as Record<string, unknown>;
      results.push({
        campaign, day, ok: answer.ok === true,
        ...(answer.fee_sar !== undefined ? { feeSar: Number(answer.fee_sar) } : {}),
        ...(answer.charged_sar !== undefined ? { chargedSar: Number(answer.charged_sar) } : {}),
        ...(typeof answer.reason === 'string' ? { reason: answer.reason } : {}),
      });
    } catch {
      results.push({ campaign, day, ok: false, reason: 'database_unavailable' });
    }
  }
  return results;
}
