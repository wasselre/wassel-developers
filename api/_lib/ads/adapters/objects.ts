import type { SupabaseClient } from '@supabase/supabase-js';

export type AdObjectKind = 'campaign' | 'ad_group' | 'ad';

export interface AdPlatformObject {
  id: string;
  platform: string;
  kind: AdObjectKind;
  external_id: string | null;
  parent: string | null;
  campaign_ref: string;
  status: string;
  request_key: string;
  currency: string | null;
  lifetime_budget: number | string | null;
  creative_external_id: string | null;
  ends_at?: string | null;
  /** Google: the campaign's own budget id (customers/<customer>/campaignBudgets/<id>); null until known. */
  budget_external_id?: string | null;
  /** Google: its own words when it refused the paused create (20261207110000); null when none was kept. */
  refusal_reason?: string | null;
  created_at: string;
}

export interface AdObjectAttempt {
  platform: 'tiktok' | 'snapchat' | 'google_ads' | 'linkedin' | 'x';
  kind: AdObjectKind;
  parent: string | null;
  campaignRef: string;
  requestKey: string;
  currency: string;
  lifetimeBudget: number;
  endsAt?: string;
}

export interface AdObjectStore {
  find(platform: string, requestKey: string): Promise<AdPlatformObject | null>;
  findExternal(platform: string, kind: AdObjectKind, externalId: string): Promise<AdPlatformObject | null>;
  claim(input: AdObjectAttempt): Promise<{ fresh: boolean; object: AdPlatformObject }>;
  update(requestKey: string, patch: Partial<AdPlatformObject>): Promise<AdPlatformObject>;
}

function row(value: unknown): AdPlatformObject | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as AdPlatformObject : null;
}

export function supabaseAdObjectStore(db: SupabaseClient): AdObjectStore {
  async function find(platform: string, requestKey: string): Promise<AdPlatformObject | null> {
    const { data, error } = await db.from('app_ad_platform_objects').select('*')
      .eq('platform', platform).eq('request_key', requestKey).maybeSingle();
    if (error) throw new Error('The durable ad-object request could not be read.');
    return row(data);
  }
  return {
    find,
    async findExternal(platform, kind, externalId) {
      const { data, error } = await db.from('app_ad_platform_objects').select('*')
        .eq('platform', platform).eq('kind', kind).eq('external_id', externalId).maybeSingle();
      if (error) throw new Error('The durable ad object could not be read.');
      return row(data);
    },
    async claim(input) {
      const existing = await find(input.platform, input.requestKey);
      if (existing) return { fresh: false, object: existing };
      const { data, error } = await db.from('app_ad_platform_objects').insert({
        platform: input.platform,
        kind: input.kind,
        parent: input.parent,
        campaign_ref: input.campaignRef,
        request_key: input.requestKey,
        status: 'creating',
        currency: input.currency,
        lifetime_budget: input.lifetimeBudget,
        ...(input.endsAt ? { ends_at: input.endsAt } : {}),
      }).select('*').single();
      if (error) {
        const raced = await find(input.platform, input.requestKey);
        if (raced) return { fresh: false, object: raced };
        throw new Error('The durable ad-object request could not be saved; nothing was sent.');
      }
      const object = row(data);
      if (!object) throw new Error('The durable ad-object request was not confirmed; nothing was sent.');
      return { fresh: true, object };
    },
    async update(requestKey, patch) {
      const { data, error } = await db.from('app_ad_platform_objects').update(patch)
        .eq('request_key', requestKey).select('*').single();
      const object = row(data);
      if (error || !object) throw new Error('The provider answer could not be checkpointed; reconcile before any retry.');
      return object;
    },
  };
}
