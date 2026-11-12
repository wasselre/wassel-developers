export const META_OBJECTIVES: Record<string, string> = {
  leads: 'OUTCOME_LEADS', awareness: 'OUTCOME_AWARENESS', traffic: 'OUTCOME_TRAFFIC',
  visits: 'OUTCOME_TRAFFIC', engagement: 'OUTCOME_ENGAGEMENT', sales: 'OUTCOME_SALES',
};
export interface DraftSnapshot { name: string; objective: string }
export function pausedCampaignPayload(snapshot: DraftSnapshot) {
  const objective = META_OBJECTIVES[snapshot.objective];
  if (!objective || !snapshot.name.trim() || snapshot.name.length > 200) throw new Error('Unsupported campaign objective or name.');
  return { name: snapshot.name, objective, status: 'PAUSED', buying_type: 'AUCTION',
    special_ad_categories: ['HOUSING'], special_ad_category_country: ['SA'], is_adset_budget_sharing_enabled: false };
}

/** Exact write shape; no budgets, targeting, ads, schedules, or ACTIVE status. */
export function isPausedCampaignPayload(value: Record<string, unknown>): boolean {
  const allowed = ['name', 'objective', 'status', 'buying_type', 'special_ad_categories', 'special_ad_category_country', 'is_adset_budget_sharing_enabled', 'appsecret_proof', 'execution_options'];
  return Object.keys(value).every(key => allowed.includes(key))
    && typeof value.name === 'string' && value.name.trim().length > 0 && value.name.length <= 200
    && Object.values(META_OBJECTIVES).includes(String(value.objective)) && value.status === 'PAUSED'
    && value.buying_type === 'AUCTION' && JSON.stringify(value.special_ad_categories) === '["HOUSING"]'
    && JSON.stringify(value.special_ad_category_country) === '["SA"]'
    && value.is_adset_budget_sharing_enabled === false
    && (value.execution_options === undefined || JSON.stringify(value.execution_options) === '["validate_only"]');
}

export interface MetaCampaignDraft {
  campaignId: string;
  state: 'not_created' | 'attempted' | 'uncertain' | 'rejected' | 'created';
  metaId?: string;
  metaUrl?: string;
  checkedAt?: string;
  reason?: string;
  advertisingEnabled: false;
}
