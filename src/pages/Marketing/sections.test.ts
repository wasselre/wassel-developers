import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { workspacePageGrant } from '@/lib/access/pages';
import type { MyAccess } from '@/lib/access/types';
import { settingsVisible } from './sections';

const me = (permissions: Record<string, string>, is_owner = false) => ({ is_owner, workspaces: [{ kind: 'marketing', member: true, permissions }] }) as unknown as MyAccess;

describe('the settings gear', () => {
  it('shows only with something behind it', () => {
    expect(settingsVisible(me({ 'content.view': 'all' }))).toBe(false);
    expect(settingsVisible(me({ 'campaigns.view': 'all' }))).toBe(true);
    expect(settingsVisible(me({ 'studio.brand': 'all' }))).toBe(true);
    expect(settingsVisible(me({}, true))).toBe(true);
  });
});

describe('the pages open with the permission the route asks for', () => {
  it('keeps each page on its own key', () => {
    // Someone working on a campaign's content still opens that campaign from it.
    expect(workspacePageGrant(me({ 'content.view': 'all' }), 'marketing_campaign')).toBe(true);
    expect(workspacePageGrant(me({ 'content.view': 'all' }), 'marketing_ads')).toBe(false);
    // F1: the results page opens on the key its reader checks; the older performance.view alone does not open it.
    expect(workspacePageGrant(me({ 'performance.funnel_view': 'all' }), 'marketing_results')).toBe(true);
    expect(workspacePageGrant(me({ 'performance.view': 'all' }), 'marketing_results')).toBe(false);
    expect(workspacePageGrant(me({ 'content.view': 'all' }), 'marketing_results')).toBe(false);
    expect(workspacePageGrant(me({ 'assets.library': 'all' }), 'marketing_library')).toBe(true);
    const own: Record<string, string> = {
      marketing_plans: 'plans.view', marketing_engagement: 'engagement.view', marketing_market: 'market_watch.view',
      marketing_calendar: 'content.calendar_view', marketing_publishing: 'content.publishing_view', marketing_accounts: 'content.accounts_view',
      marketing_brand: 'studio.brand_view', marketing_post_results: 'performance.posts_view',
    };
    for (const [page, key] of Object.entries(own)) {
      expect(workspacePageGrant(me({ [key]: 'all' }), page), page).toBe(true);
      expect(workspacePageGrant(me({ 'content.view': 'all', 'studio.view': 'all', 'performance.view': 'all', 'publishing.schedule': 'all' }), page), page).toBe(false);
      expect(workspacePageGrant(me({}, true), page), page).toBe(true);
    }
  });
});

describe('the routes', () => {
  const app = readFileSync('src/App.tsx', 'utf8');
  const block = app.slice(app.indexOf('path="/m"'), app.indexOf('path="/m/*"'));
  it('gate every section with its page', () => {
    for (const id of ['marketing_ads', 'marketing_campaign', 'marketing_calendar', 'marketing_publishing', 'marketing_accounts', 'marketing_studio', 'marketing_brand', 'marketing_results', 'marketing_post_results', 'marketing_library', 'marketing_plans', 'marketing_engagement', 'marketing_market_competitors', 'marketing_market_opportunities', 'marketing_market_indicators', 'marketing_market_sources', 'competitor_watch']) expect(block).toContain(`pageId="${id}"`);
  });
  it('have no page of the removed API left', () => {
    expect(block).not.toMatch(/\/m\/(month|overview|performance|analytics|shoots|account|legacy|search|releases)/);
    expect(app).not.toMatch(/OverviewPage|MonthPage|WriterRulesSettingsRoute|SettingsSectionPage/);
  });
  it('open the designer with its own permission', () => {
    expect(block).toContain('pageId="marketing_designer"');
    for (const path of ['/m/studio/designer', '/m/studio/designer/designs/:designId', '/m/studio/designer/profiles', '/m/studio/designer/profiles/:profileId', '/m/studio/designer/learn']) {
      expect(block).toContain(`path="${path}"`);
    }
    expect(workspacePageGrant(me({ 'studio.view': 'all' }), 'marketing_designer')).toBe(false);
    expect(workspacePageGrant(me({ 'designer.view': 'all' }), 'marketing_designer')).toBe(true);
    expect(app).not.toMatch(/DesignerPlace/);
  });
});
