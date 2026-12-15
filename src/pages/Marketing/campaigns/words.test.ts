import { describe, expect, it } from 'vitest';
import { actionTitle } from './words';

describe('an action says where it happens', () => {
  it('names the platform a launch is for', () => {
    expect(actionTitle(true, 'launch', 'meta')).toBe('إطلاق الحملة على ميتا');
    expect(actionTitle(false, 'launch', 'google_ads')).toBe('Launch the campaign on Google Ads');
  });
  it('adds the platform to other changes, and nothing for field work or none', () => {
    expect(actionTitle(false, 'pause', 'tiktok')).toBe('Pause an ad · TikTok');
    expect(actionTitle(true, 'note', null)).toBe('ملاحظة');
    expect(actionTitle(true, 'stop_campaign', 'offline')).toBe('إيقاف الحملة');
  });
});
