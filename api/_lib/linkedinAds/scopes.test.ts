import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONNECT_PLATFORM_DEFINITIONS, connectModulesFor } from '../connect/platforms.js';
import { linkedinAdsWasselPaysCapability } from '../../../src/lib/isolation/linkedinAdsWasselPays.js';
import { adPlatformCapability } from '../../../src/lib/isolation/adPlatforms.js';

const ORGANIC = ['r_basicprofile', 'rw_organization_admin', 'r_organization_social', 'r_organization_social_feed', 'w_organization_social'];

describe('LinkedIn sign-in scopes', () => {
  afterEach(() => {
    linkedinAdsWasselPaysCapability.campaignsEnabled = false;
    adPlatformCapability.platforms.linkedin.adsEnabled = false;
    vi.unstubAllEnvs();
  });

  it('asks only for the Page scopes while LinkedIn ads is off', () => {
    expect(CONNECT_PLATFORM_DEFINITIONS.linkedin.scopes).toEqual(ORGANIC);
    expect(connectModulesFor('linkedin')).toEqual(['social_publishing']);
  });

  it('adds rw_ads and r_ads_reporting only when every LinkedIn ads switch is on', () => {
    linkedinAdsWasselPaysCapability.campaignsEnabled = true;
    adPlatformCapability.platforms.linkedin.adsEnabled = true;
    expect(CONNECT_PLATFORM_DEFINITIONS.linkedin.scopes).toEqual(ORGANIC);
    vi.stubEnv('APP_LINKEDIN_ENABLED', 'true');
    vi.stubEnv('APP_LINKEDIN_ADS_CAMPAIGNS_ENABLED', 'true');
    expect(CONNECT_PLATFORM_DEFINITIONS.linkedin.scopes).toEqual([...ORGANIC, 'rw_ads', 'r_ads_reporting']);
    expect(connectModulesFor('linkedin')).toEqual(['social_publishing', 'paid_ads']);
  });
});
