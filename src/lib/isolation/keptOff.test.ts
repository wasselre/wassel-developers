import { describe, expect, it } from 'vitest';
import adPlatforms from '../../../config/ad-platforms.json';
import adsBilling from '../../../config/ads-billing.json';
import bundleSocial from '../../../config/bundle-social.json';
import metaAds from '../../../config/meta-ads.json';
import socialAdapters from '../../../config/social-adapters.json';
import vercel from '../../../vercel.json';
import { metaBillingCapability } from './metaBilling';
import { platformDataDeletionCapability } from './platformDataDeletion';

describe('switches kept off for the TEST Connect recordings', () => {
  it('keeps publishing, ads writes, billing, deletion and crons off', () => {
    for (const [name, platform] of Object.entries(adPlatforms.platforms)) {
      // 30 Nov (TikTok board F1): TikTok organic posting is on in config for TEST's private "Only me" test post. It still
      // needs APP_TIKTOK_ENABLED=true on the deployment, and tiktokAuditPassed stays false, so every post stays private.
      expect(platform.organicEnabled).toBe(name === 'tiktok');
      // 2 Dec (Google board E5 stage 1, new adwords demo): Google ads are on in config so TEST can create paused Search
      // campaigns on a Google test account. They still need APP_GOOGLE_ADS_ENABLED and APP_GOOGLE_ADS_CAMPAIGNS_ENABLED on the
      // deployment (wd-test only), and turn-on, Wassel billing, fee notice, holds and the spend watcher stay off.
      // 24 Dec (TikTok board, ads stage 1): TikTok ads are on in config for the advertiser sign-in and account read only.
      // They still need APP_TIKTOK_ENABLED and APP_TIKTOK_ADS_AUTH_ENABLED on the deployment; campaigns and turn-on stay off.
      expect(platform.adsEnabled).toBe(name === 'google_ads' || name === 'tiktok');
    }
    // 28 Nov (Meta App Review clips 7-10, board M4b): publishing is on in the binding with the reviewed 5-minute timer.
    // Each deployment still needs APP_INSTAGRAM_ENABLED and CRON_SECRET, and the timer answers before any database
    // read where those are missing (api/_lib/instagram/cronPreGate.test.ts).
    expect(bundleSocial.automaticPublishingEnabled).toBe(true);
    expect(vercel.crons).toEqual([{ path: '/api/cron/instagram', schedule: '*/5 * * * *' }]);
    expect(adsBilling.holdsEnabled).toBe(false);
    expect(adsBilling.settlementEnabled).toBe(false);
    expect(metaAds.writesEnabled).toBe(false);
    expect(platformDataDeletionCapability.enabled).toBe(false);
    expect(Object.values(metaBillingCapability).every(enabled => enabled === false)).toBe(true);
    // 28 Nov, Meta App Review clips 7–10: metaOrganicEnabled and metaPostResultsEnabled are on in config, and each still
    // needs its env switch on the deployment. Facebook post results stay off until read_insights is in the login configuration.
    expect(socialAdapters.metaFacebookPostResultsEnabled).toBe(false);
  });
});
