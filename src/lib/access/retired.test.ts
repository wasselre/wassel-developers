import { describe, expect, it } from 'vitest';
import { canAccessPage } from '@/lib/permissions';
import type { Profile, User } from '@/types';
import { PAGE_GRANTS } from './pages';
import { keyRetired, pageRetired } from './retired';

const owner = { id: 'u1', profile_id: 'p1', is_active: true } as User;
const admin = { id: 'p1', is_admin: true } as Profile;
const RETIRED = ['settings_translations', 'settings_geo_zones', 'settings_content_intelligence'];

describe('the retired Settings pages', () => {
  it('are pages the app still knows, so the line is all there is to remove', () => {
    for (const page of RETIRED) expect(PAGE_GRANTS[page]).toBeDefined();
  });

  it('stay shut for a system owner, who still opens the Settings pages that stay', () => {
    for (const page of RETIRED) expect(canAccessPage('u1', [owner], [admin], page)).toBe(false);
    for (const page of ['company_profile', 'settings_team', 'settings_whatsapp', 'settings_audit_log', 'settings_health', 'settings_website', 'settings_marketing', 'settings_ai_usage', 'settings_ai_invoice']) {
      expect(pageRetired(page)).toBe(false);
      expect(canAccessPage('u1', [owner], [admin], page)).toBe(true);
    }
  });

  it('stay shut before anyone has signed in', () => {
    for (const page of RETIRED) expect(canAccessPage(null, [], [], page)).toBe(false);
  });

  it('take out of Roles only the permissions that open nothing else', () => {
    for (const key of ['translations.manage', 'content_intelligence.view']) expect(keyRetired(key)).toBe(true);
    // The ad review queue was removed (owner, 13 November 2026); ads.spend_view still opens Spend.
    expect(keyRetired('ads.review')).toBe(true);
    expect(PAGE_GRANTS.marketing_ad_reviews).toBeUndefined();
    expect(keyRetired('ads.spend_view')).toBe(false);
    // geo.manage also decides who edits cities and districts. The AI use page came back for
    // clients on 2026-11-03 (docs/ai-billing.md), so Roles offers its keys again.
    for (const key of ['geo.manage', 'audit.view', 'health.view', 'website.view', 'users.manage', 'ai.usage_view', 'ai.usage_manage', 'ai.billing_pay']) expect(keyRetired(key)).toBe(false);
  });
});
