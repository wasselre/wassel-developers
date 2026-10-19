import { describe, expect, it } from 'vitest';
import { metaAds } from '../../../config/runtimeBindings';
import { metaInsightsPathEnabled, permitsMetaInsightsRead } from './metaInsights';
import { apiPathEnabled } from './policy';

const account = `https://graph.facebook.com/${metaAds.graphVersion}/act_${metaAds.adAccountId}`;
const u = (s: string) => new URL(s);

describe('Meta insights capability (read only)', () => {
  it('exposes only /api/meta-insights', () => {
    expect(metaInsightsPathEnabled('/api/meta-insights')).toBe(true);
    expect(apiPathEnabled('/api/meta-insights')).toBe(true);
    expect(metaInsightsPathEnabled('/api/meta-insights/x')).toBe(false);
  });

  it('allows GET on the bound account, its object lists and insights', () => {
    expect(permitsMetaInsightsRead(u(`${account}/insights?level=ad&fields=spend&time_range=%7B%7D&time_increment=1&limit=200&after=x&appsecret_proof=p`), 'GET', true)).toBe(true);
    expect(permitsMetaInsightsRead(u(`${account}/insights?level=ad&fields=spend&date_preset=maximum&breakdowns=publisher_platform`), 'GET', true)).toBe(true);
    for (const edge of ['campaigns', 'adsets', 'ads']) expect(permitsMetaInsightsRead(u(`${account}/${edge}?fields=id,name&limit=200`), 'GET', true)).toBe(true);
    expect(permitsMetaInsightsRead(u(`${account}?fields=id,timezone_name`), 'GET', true)).toBe(true);
  });

  it('refuses writes, other accounts, other edges, unknown or repeated parameters, and when switched off', () => {
    expect(permitsMetaInsightsRead(u(`${account}/insights?level=ad`), 'POST', true)).toBe(false);
    expect(permitsMetaInsightsRead(u(`${account}/campaigns`), 'DELETE', true)).toBe(false);
    expect(permitsMetaInsightsRead(u(`https://graph.facebook.com/${metaAds.graphVersion}/act_1/insights?level=ad`), 'GET', true)).toBe(false);
    expect(permitsMetaInsightsRead(u(`${account}/adimages?fields=hash`), 'GET', true)).toBe(false);
    expect(permitsMetaInsightsRead(u(`https://graph.facebook.com/v1.0/act_${metaAds.adAccountId}/insights`), 'GET', true)).toBe(false);
    expect(permitsMetaInsightsRead(u(`${account}/insights?level=ad&access_token=x`), 'GET', true)).toBe(false);
    expect(permitsMetaInsightsRead(u(`${account}/insights?level=ad&level=adset`), 'GET', true)).toBe(false);
    expect(permitsMetaInsightsRead(u(`https://evil.example/${metaAds.graphVersion}/act_${metaAds.adAccountId}/insights`), 'GET', true)).toBe(false);
    expect(permitsMetaInsightsRead(u(`${account}/insights?level=ad`), 'GET', false)).toBe(false);
    expect(permitsMetaInsightsRead(u(`${account}/insights?level=ad`), 'GET', true, undefined, { ...metaAds, writesEnabled: true as unknown as false })).toBe(false);
  });
});
