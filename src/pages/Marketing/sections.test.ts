import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { workspacePageGrant } from '@/lib/access/pages';
import type { MyAccess } from '@/lib/access/types';
import { MARKETING_SECTIONS, sectionOfPath, settingsVisible, visibleSections } from './sections';

const me = (permissions: Record<string, string>, is_owner = false) => ({ is_owner, workspaces: [{ kind: 'marketing', member: true, permissions }] }) as unknown as MyAccess;
const keys = (a: MyAccess | null) => visibleSections(a).map((s) => s.key);

describe('the three sections', () => {
  it('are three, each with Arabic and English', () => {
    expect(MARKETING_SECTIONS.map((s) => s.key)).toEqual(['ads', 'social', 'studio']);
    for (const s of MARKETING_SECTIONS) expect(s.ar && s.en && s.sub_ar && s.sub_en).toBeTruthy();
  });
  it('show only what the role holds', () => {
    expect(keys(me({ 'campaigns.view': 'all' }))).toEqual(['ads']);
    expect(keys(me({ 'content.view': 'own', 'studio.view': 'all' }))).toEqual(['social', 'studio']);
    expect(keys(me({ 'assets.library': 'all' }))).toEqual([]);
    expect(keys(me({}, true))).toEqual(['ads', 'social', 'studio']);
    expect(keys(null)).toEqual([]);
  });
  it('own their pages', () => {
    expect(sectionOfPath('/m/campaigns/abc')?.key).toBe('ads');
    expect(sectionOfPath('/m/spend')?.key).toBe('ads');
    expect(sectionOfPath('/m/ad-reviews')?.key).toBe('ads');
    expect(sectionOfPath('/m/connections')?.key).toBe('ads');
    expect(sectionOfPath('/m/publishing')?.key).toBe('social');
    expect(sectionOfPath('/m/content/abc')?.key).toBe('social');
    expect(sectionOfPath('/m/studio/profiles')?.key).toBe('studio');
    expect(sectionOfPath('/m/settings')).toBeUndefined();
    expect(sectionOfPath('/m/studiofoo')).toBeUndefined();
  });
  it('show the gear only with something behind it', () => {
    expect(settingsVisible(me({ 'content.view': 'all' }))).toBe(false);
    expect(settingsVisible(me({ 'campaigns.view': 'all' }))).toBe(true);
    expect(settingsVisible(me({ 'studio.brand': 'all' }))).toBe(true);
    expect(settingsVisible(me({}, true))).toBe(true);
  });
  it('open with the same permission the route asks for', () => {
    const opens: Record<string, string> = { ads: 'campaigns.view', social: 'content.view', studio: 'studio.view' };
    for (const s of MARKETING_SECTIONS) {
      expect(workspacePageGrant(me({ [opens[s.key]!]: 'all' }), s.page), s.key).toBe(true);
      expect(workspacePageGrant(me({}), s.page), s.key).toBe(false);
    }
    expect(workspacePageGrant(me({ 'publishing.schedule': 'all' }), 'marketing_social')).toBe(true);
    // Someone working on a campaign's content still opens that campaign from it.
    expect(workspacePageGrant(me({ 'content.view': 'all' }), 'marketing_campaign')).toBe(true);
    expect(workspacePageGrant(me({ 'content.view': 'all' }), 'marketing_ads')).toBe(false);
    expect(workspacePageGrant(me({ 'performance.view': 'all' }), 'marketing_results')).toBe(true);
    expect(workspacePageGrant(me({ 'content.view': 'all' }), 'marketing_results')).toBe(false);
    expect(workspacePageGrant(me({ 'assets.library': 'all' }), 'marketing_library')).toBe(true);
  });
});

describe('the routes', () => {
  const app = readFileSync('src/App.tsx', 'utf8');
  const block = app.slice(app.indexOf('path="/m"'), app.indexOf('path="/m/*"'));
  it('gate every section with its page', () => {
    for (const id of ['marketing_ads', 'marketing_campaign', 'marketing_social', 'marketing_studio', 'marketing_results', 'marketing_library', 'competitor_watch']) expect(block).toContain(`pageId="${id}"`);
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
