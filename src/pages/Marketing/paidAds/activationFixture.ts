// Synthetic exercise only. Imported solely by the DEV preview; never calls a provider or database.
import { AdRouteRequestError, type AdAccount, type DraftCampaign, type LifecycleApi, type TikTokAdsApi, type SnapchatAdsApi, type XAdsApi } from '@/lib/adRoutes/client';
if (!import.meta.env.DEV) throw new Error('Activation fixture is development-only.');
const account: AdAccount = { id: 'synthetic-account', name: 'حساب تجريبي / Synthetic account', currency: 'SAR', timezone: 'Asia/Riyadh', status: 'ACTIVE', test_account: false, organization_name: null, connected: true, payer: 'client' };
function fixture(platform: string) {
  const campaigns: DraftCampaign[] = [{ campaign_id: '00000000-0000-4000-8000-000000000020', external_id: `synthetic-${platform}`, name: 'حملة تجريبية / Synthetic campaign', account_id: account.id, state: 'paused', lifetime_budget: 100, currency: 'SAR', created_at: new Date().toISOString(), spend: 14.68, impressions: 1079, clicks: 42, days_read: 1 }];
  const lifecycle: LifecycleApi = {
    billing: async () => ({ accounts: [], protection: [] }),
    billingAction: async () => ({ accounts: [], protection: [] }),
    lifecycle: async (action, id) => {
      const row = campaigns.find(row => row.external_id === id); if (!row) throw new AdRouteRequestError(404, 'campaign_not_found');
      if (action !== 'recheck') row.state = action === 'activate' ? 'active' : action === 'end' ? 'ended' : 'paused';
      return { state: 'confirmed' };
    },
  };
  function create(input: { campaign_id: string; lifetime_budget: number }) {
    const existing = campaigns.find(row => row.campaign_id === input.campaign_id);
    if (existing) return { state: 'confirmed' as const, external_id: existing.external_id };
    const id = `synthetic-${platform}-${campaigns.length + 1}`;
    campaigns.push({ campaign_id: input.campaign_id, external_id: id, name: 'حملة إضافية / Additional campaign', account_id: account.id, state: 'paused', lifetime_budget: input.lifetime_budget, currency: 'SAR', created_at: new Date().toISOString(), spend: 0, impressions: 0, clicks: 0, days_read: 0 });
    return { state: 'confirmed' as const, external_id: id };
  }
  return { campaigns, lifecycle, create, view: () => structuredClone(campaigns) };
}
const t = fixture('tiktok'), s = fixture('snapchat'), x = fixture('x');
const tiktok: TikTokAdsApi = {
  ...t.lifecycle, view: async () => ({ advertiser_auth_enabled: true, campaigns_enabled: true, advertisers: [account], campaigns: t.view(), turn_on: { available: true, reason: null } }),
  connectStart: async () => { throw new AdRouteRequestError(503, 'tiktok_not_configured'); },
  creative: async () => ({ identities: [{ id: 'identity', display_name: 'Synthetic identity', username: 'synthetic' }], videos: [{ id: 'video', name: 'Synthetic video', duration: 10 }] }),
  create: async input => t.create(input), sync: async () => ({ days: 1 }),
};
const snapchat: SnapchatAdsApi = {
  ...s.lifecycle, view: async () => ({ login_connected: true, campaigns_enabled: true, accounts: [account], campaigns: s.view(), turn_on: { available: true, reason: null } }),
  available: async () => ({ accounts: [] }), addAccount: async () => ({ id: account.id, name: account.name, currency: 'SAR', test_account: false }),
  creative: async () => ({ media: [{ id: 'media', name: 'Synthetic video' }], profiles: [{ id: 'profile', display_name: 'Synthetic profile' }], profiles_readable: true }),
  create: async input => s.create(input), sync: async () => ({ days: 1 }),
};
const xView = async () => ({ auth_enabled: true, campaigns_enabled: true, accounts: [account], campaigns: x.view(), turn_on: { available: true, reason: null } as const });
const xApi: XAdsApi = {
  ...x.lifecycle, view: xView, connectStart: async () => { throw new AdRouteRequestError(503, 'x_ads_not_configured'); }, available: async () => ({ accounts: [] }), add: xView,
  creative: async () => ({ funding: [{ id: 'funding', name: 'Synthetic funding', currency: 'SAR' }], posts: [{ id: '1234567890123456789', text: 'منشور تجريبي / Synthetic existing post' }], locations: [{ id: 'sa', name: 'Saudi Arabia' }] }),
  create: async input => x.create(input), sync: async () => ({ days: 1 }),
};
export const activationFixture = { tiktok, snapchat, x: xApi };
