import { describe, expect, it } from 'vitest';
import { META_FACEBOOK_RESULTS_SCOPES, META_REQUIRED_SCOPES, missingMetaScopeDetail } from '../../../api/_lib/connect/discovery/meta';
import { HEALTH_DETAIL_CONSENT_EXPIRED, healthDetailText } from './healthDetails';

describe('what a stored health detail says on the page', () => {
  it('says a missing Meta permission in plain words', () => {
    expect(healthDetailText('Missing scopes: ads_management', false))
      .toBe("Wassel isn't allowed to manage your ads in Meta yet. Reconnect and allow it. If this message stays, contact support.");
    expect(healthDetailText('Missing scopes: ads_management', true))
      .toBe('لم تُمنح وصل بعد في ميتا إذن إدارة إعلاناتك. أعد الربط واسمح بذلك. إن بقيت هذه الرسالة فتواصل مع الدعم.');
    expect(healthDetailText('Missing scopes: ads_management, pages_manage_posts, read_insights', false))
      .toContain("manage your ads, post to your Facebook Pages or read your posts' results in Meta yet.");
  });

  it('never shows a raw permission name, for each one the server can write, for all of them and for an unknown one', () => {
    const scopes = [...META_REQUIRED_SCOPES, ...META_FACEBOOK_RESULTS_SCOPES];
    for (const arabic of [true, false]) {
      for (const missing of [...scopes.map(scope => [scope]), scopes, ['threads_basic'], ['ads_management', 'threads_basic'], []]) {
        const words = healthDetailText(missingMetaScopeDetail(missing), arabic);
        expect(words).not.toMatch(/_|scope/i);
        if (arabic) expect(words).not.toMatch(/[A-Za-z]/);
      }
      for (const scope of scopes) expect(healthDetailText(missingMetaScopeDetail([scope]), arabic)).not.toMatch(/كل الأذونات|everything/);
    }
  });

  it('leaves every other detail as it was', () => {
    expect(healthDetailText(HEALTH_DETAIL_CONSENT_EXPIRED, false)).toBe(HEALTH_DETAIL_CONSENT_EXPIRED);
    expect(healthDetailText(HEALTH_DETAIL_CONSENT_EXPIRED, true)).toContain('أعد ربط الحساب');
    expect(healthDetailText('Something new', true)).toBe('Something new');
  });
});
