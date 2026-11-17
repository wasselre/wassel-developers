import { describe, expect, it, vi } from 'vitest';
import {
  linkedinAdsPathEnabled, linkedinAdsRoute, linkedinAdsWasselPaysCapability, linkedinBillingAdminGuideEnabled,
  linkedinCampaignsEnabled, linkedinWasselBillingEnabled, pauseOnlyBody, permitsLinkedinAdsWasselPays,
  permitsLinkedinWasselFallback, type LinkedinAdsWasselPaysCapability,
} from './linkedinAdsWasselPays';
import { adPlatformCapability } from './adPlatforms';

const ON: LinkedinAdsWasselPaysCapability = { campaignsEnabled: true, billingAdminGuideEnabled: true, wasselBillingEnabled: true };
const ENV = {
  APP_LINKEDIN_ENABLED: 'true', APP_LINKEDIN_ADS_CAMPAIGNS_ENABLED: 'true', APP_LINKEDIN_ADS_BILLING_ENABLED: 'true',
  APP_LINKEDIN_ADS_BILLING_ADMIN_PERSON: 'urn:li:person:K1RwyVNukt',
};
const API = 'https://api.linkedin.com/rest';
const ANALYTICS = 'q=analytics&pivot=CAMPAIGN&timeGranularity=DAILY&dateRange=(start:(year:2026,month:11,day:1),end:(year:2026,month:11,day:17))';
const FIELDS = 'fields=dateRange,pivotValues,impressions,clicks,costInLocalCurrency';

function withLinkedinAdsPlatform<T>(run: () => T): T {
  const previous = adPlatformCapability.platforms.linkedin.adsEnabled;
  adPlatformCapability.platforms.linkedin.adsEnabled = true;
  try { return run(); } finally { adPlatformCapability.platforms.linkedin.adsEnabled = previous; }
}

describe('LinkedIn Wassel-pays switches', () => {
  it('ship off: no route is served and no LinkedIn ads call is permitted', () => {
    expect(linkedinAdsWasselPaysCapability).toMatchObject({ campaignsEnabled: false, billingAdminGuideEnabled: false, wasselBillingEnabled: false });
    expect(linkedinCampaignsEnabled(ENV)).toBe(false);
    expect(linkedinCampaignsEnabled(undefined)).toBe(false);
    expect(linkedinAdsPathEnabled('/api/linkedin-ads')).toBe(false);
    expect(permitsLinkedinAdsWasselPays(new URL(`${API}/adAccounts/123`), 'GET', ENV)).toBe(false);
  });

  it('needs the platform switch, the config switch and the environment switches together', () => withLinkedinAdsPlatform(() => {
    expect(linkedinCampaignsEnabled(ENV, ON)).toBe(true);
    expect(linkedinCampaignsEnabled({ ...ENV, APP_LINKEDIN_ADS_CAMPAIGNS_ENABLED: 'false' }, ON)).toBe(false);
    expect(linkedinCampaignsEnabled({ ...ENV, APP_LINKEDIN_ENABLED: undefined }, ON)).toBe(false);
    expect(linkedinBillingAdminGuideEnabled(ENV, ON)).toBe(true);
    expect(linkedinBillingAdminGuideEnabled({ ...ENV, APP_LINKEDIN_ADS_BILLING_ADMIN_PERSON: 'Wassel' }, ON)).toBe(false);
    expect(linkedinBillingAdminGuideEnabled(ENV, { ...ON, billingAdminGuideEnabled: false })).toBe(false);
    expect(linkedinWasselBillingEnabled(ENV, ON)).toBe(true);
    expect(linkedinWasselBillingEnabled({ ...ENV, APP_LINKEDIN_ADS_BILLING_ENABLED: undefined }, ON)).toBe(false);
    expect(linkedinWasselBillingEnabled(ENV, { ...ON, wasselBillingEnabled: false })).toBe(false);
  }));
});

describe('LinkedIn ads egress', () => {
  const permits = (url: string, method: string, config = ON) => withLinkedinAdsPlatform(() => permitsLinkedinAdsWasselPays(new URL(url), method, ENV, config));

  it('admits exactly the reviewed calls', () => {
    for (const [url, method] of [
      [`${API}/adAccountUsers?q=authenticatedUser`, 'GET'],
      [`${API}/adAccountUsers?q=accounts&accounts=urn:li:sponsoredAccount:516986977`, 'GET'],
      [`${API}/adAccountUsers?q=accounts&accounts=urn%3Ali%3AsponsoredAccount%3A516986977`, 'GET'],
      [`${API}/adAccounts/512352200`, 'GET'],
      [`${API}/adAccounts/512352200/adCampaignGroups`, 'POST'],
      [`${API}/adAccounts/518121035/adCampaigns`, 'POST'],
      [`${API}/adAccounts/518121035/creatives`, 'POST'],
      [`${API}/adAccounts/518121035/adCampaigns/360035215`, 'POST'],
      [`${API}/adAccounts/518121035/adCampaigns/360035215`, 'GET'],
      [`${API}/adAccounts/520866471/creatives/urn%3Ali%3AsponsoredCreative%3A120491345`, 'POST'],
      [`${API}/adAnalytics?${ANALYTICS}&campaigns=List(urn%3Ali%3AsponsoredCampaign%3A360035215)&${FIELDS}`, 'GET'],
      [`${API}/adAnalytics?${ANALYTICS}&accounts=List(urn%3Ali%3AsponsoredAccount%3A502840441)&${FIELDS}`, 'GET'],
      [`${API}/adTargetingEntities?q=typeahead&facet=urn%3Ali%3AadTargetingFacet%3Alocations&query=Riyadh&queryVersion=QUERY_USES_URNS&locale.language=en&locale.country=US`, 'GET'],
    ] as const) expect(permits(url, method), `${method} ${url}`).toBe(true);
  });

  it('refuses everything else: other hosts, methods, ids, query keys, writes to users and accounts', () => {
    for (const [url, method] of [
      ['https://api.linkedin.com.evil.test/rest/adAccounts/1', 'GET'],
      ['http://api.linkedin.com/rest/adAccounts/1', 'GET'],
      [`${API}/adAccounts/1?fields=name`, 'GET'],
      [`${API}/adAccounts`, 'POST'],
      [`${API}/adAccounts/1`, 'POST'],
      [`${API}/adAccountUsers/(account=urn:li:sponsoredAccount:1,user=urn:li:person:x)`, 'PUT'],
      [`${API}/adAccountUsers?q=authenticatedUser&count=10`, 'GET'],
      [`${API}/adAccounts/1/adCampaigns?q=search`, 'GET'],
      [`${API}/adAccounts/1/adCampaigns/2`, 'DELETE'],
      [`${API}/adAccounts/1/adCampaignGroups/2`, 'POST'],
      [`${API}/adAccounts/1/creatives?action=createInline`, 'POST'],
      [`${API}/adAnalytics?${ANALYTICS}&campaigns=List(urn%3Ali%3AsponsoredCampaign%3A1)&fields=costInUsd`, 'GET'],
      [`${API}/adAnalytics?${ANALYTICS}&campaigns=List(urn%3Ali%3AsponsoredCampaign%3A1)&accounts=List(urn%3Ali%3AsponsoredAccount%3A2)&${FIELDS}`, 'GET'],
      [`${API}/adAnalytics?q=statistics&pivot=CAMPAIGN&timeGranularity=DAILY&dateRange=(start:(year:2026,month:11,day:1),end:(year:2026,month:11,day:2))&accounts=List(urn%3Ali%3AsponsoredAccount%3A2)&${FIELDS}`, 'GET'],
      [`${API}/posts`, 'POST'],
    ] as const) expect(permits(url, method), `${method} ${url}`).toBe(false);
  });

  it('reads billing admins only while the guide is on', () => {
    expect(permits(`${API}/adAccountUsers?q=accounts&accounts=urn:li:sponsoredAccount:1`, 'GET', { ...ON, billingAdminGuideEnabled: false })).toBe(false);
  });

  it('names the account in the route so callers can bind it to the chosen account', () => {
    expect(linkedinAdsRoute(new URL(`${API}/adAccounts/42/adCampaigns/7`), 'POST')).toMatchObject({ kind: 'campaign_update', account: '42', campaign: '7' });
    expect(linkedinAdsRoute(new URL(`${API}/adAnalytics?${ANALYTICS}&campaigns=List(urn%3Ali%3AsponsoredCampaign%3A7)&${FIELDS}`), 'GET'))
      .toMatchObject({ kind: 'analytics_campaign', account: null, campaign: '7' });
  });
});

describe('Wassel billing-admin token', () => {
  it('only pauses, status only', () => {
    expect(pauseOnlyBody({ patch: { $set: { status: 'PAUSED' } } })).toBe(true);
    expect(pauseOnlyBody({ patch: { $set: { status: 'ACTIVE' } } })).toBe(false);
    expect(pauseOnlyBody({ patch: { $set: { status: 'PAUSED', totalBudget: { amount: '1', currencyCode: 'SAR' } } } })).toBe(false);
    expect(pauseOnlyBody({ patch: { $set: { status: 'PAUSED' } }, extra: true })).toBe(false);
  });

  it('is limited to a verified account and never creates or turns on', async () => {
    const verified = vi.fn(async (id: string) => id === '42');
    const run = (url: string, method: string, account: string, body?: unknown) => withLinkedinAdsPlatform(() =>
      permitsLinkedinWasselFallback(new URL(url), method, account, verified, body, ENV, ON));
    await expect(run(`${API}/adAccounts/42/adCampaigns/7`, 'POST', '42', { patch: { $set: { status: 'PAUSED' } } })).resolves.toBe(true);
    await expect(run(`${API}/adAccounts/42/adCampaigns/7`, 'GET', '42')).resolves.toBe(true);
    await expect(run(`${API}/adAccounts/42/adCampaigns/7`, 'POST', '42', { patch: { $set: { status: 'ACTIVE' } } })).resolves.toBe(false);
    await expect(run(`${API}/adAccounts/42/adCampaigns`, 'POST', '42', {})).resolves.toBe(false);
    await expect(run(`${API}/adAccounts/42/creatives/urn%3Ali%3AsponsoredCreative%3A1`, 'POST', '42', {})).resolves.toBe(false);
    await expect(run(`${API}/adAccounts/43/adCampaigns/7`, 'POST', '42', { patch: { $set: { status: 'PAUSED' } } })).resolves.toBe(false);
    await expect(run(`${API}/adAccounts/43/adCampaigns/7`, 'POST', '43', { patch: { $set: { status: 'PAUSED' } } })).resolves.toBe(false);
    const analytics = `${API}/adAnalytics?${ANALYTICS}&campaigns=List(urn%3Ali%3AsponsoredCampaign%3A7)&${FIELDS}`;
    await expect(withLinkedinAdsPlatform(() => permitsLinkedinWasselFallback(new URL(analytics), 'GET', '42', verified, undefined, ENV, ON))).resolves.toBe(false);
    await expect(withLinkedinAdsPlatform(() => permitsLinkedinWasselFallback(new URL(analytics), 'GET', '42', verified, undefined, ENV, ON,
      async (campaign, account) => campaign === '7' && account === '43'))).resolves.toBe(false);
    await expect(withLinkedinAdsPlatform(() => permitsLinkedinWasselFallback(new URL(analytics), 'GET', '42', verified, undefined, ENV, ON,
      async (campaign, account) => campaign === '7' && account === '42'))).resolves.toBe(true);
    await expect(withLinkedinAdsPlatform(() => permitsLinkedinWasselFallback(new URL(`${API}/adAccounts/42/adCampaigns/7`), 'GET', '42', verified, undefined, ENV,
      { ...ON, wasselBillingEnabled: false }))).resolves.toBe(false);
  });
});
