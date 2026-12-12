import { act, create } from 'react-test-renderer';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { Settings } from 'lucide-react';

const f = vi.hoisted(() => ({ status: 'ready' as string, views: [] as unknown[] }));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'en' }) }));
vi.mock('@/lib/access/useAccess', () => ({ useAccessStore: (selector: (state: { status: string }) => unknown) => selector({ status: f.status }) }));
vi.mock('./BackToSettings', () => ({ default: () => null }));
vi.mock('./settingsEmbed', () => ({ SettingsEmbedded: ({ children }: { children: unknown }) => children }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));
vi.mock('@/components/ui/standard/PageTop', () => ({ PageTop: ({ views }: { views?: unknown }) => { f.views.push(views); return null; } }));
vi.mock('./SettingsSections', () => ({ default: ({ focus }: { focus?: string | null }) => <p>section:{focus ?? ''}</p> }));
vi.mock('@/components/ui/standard/Tabs', () => ({ Tabs: ({ selectedKey }: { selectedKey: string }) => <p>shown:{selectedKey}</p> }));

import SettingsTabsShell, { type SettingsTab } from './SettingsTabsShell';

const tabs: SettingsTab[] = [
  { id: 'lines', page: 'p', ar: 'أ', en: 'Lines', icon: Settings, render: () => 'lines', views: 'lines-switch' },
  { id: 'billing', page: 'p', allowed: false, ar: 'ب', en: 'Billing', icon: Settings, render: () => 'billing' },
  { id: 'messages', page: 'p', ar: 'ج', en: 'Messages', sections: [
    { id: 'templates', page: 'p', ar: 'د', en: 'Templates', render: () => 'templates' },
    { id: 'secret', page: 'p', allowed: false, ar: 'ه', en: 'Secret', render: () => 'secret' },
  ] },
  { id: 'hidden', page: 'p', ar: 'و', en: 'Hidden', sections: [{ id: 'x', page: 'p', allowed: false, ar: 'ز', en: 'X', render: () => 'x' }] },
];
const aliases = { templates: { tab: 'messages', section: 'templates' }, old: { tab: 'lines' } };
let search = '';
function Where() { search = useLocation().search; return null; }
const mount = async (url: string) => {
  let r: ReturnType<typeof create> | null = null;
  await act(async () => {
    r = create(<MemoryRouter initialEntries={[url]}><SettingsTabsShell titleAr="" titleEn="S" descAr="" descEn="" icon={Settings} color="" tabs={tabs} aliases={aliases} /><Where /></MemoryRouter>);
  });
  return r!;
};

describe('a ?tab= this person may not open', () => {
  it('is replaced by the tab shown', async () => {
    f.status = 'ready';
    const r = await mount('/settings/x?tab=billing&keep=1');
    expect(JSON.stringify(r.toJSON())).toContain('lines');
    expect(new URLSearchParams(search).get('tab')).toBe('lines');
    expect(new URLSearchParams(search).get('keep')).toBe('1');
  });
  it('an unknown tab too', async () => {
    f.status = 'ready';
    await mount('/settings/x?tab=nope');
    expect(new URLSearchParams(search).get('tab')).toBe('lines');
  });
  it('is left alone while access is still loading (it may turn out to be allowed)', async () => {
    f.status = 'loading';
    await mount('/settings/x?tab=billing');
    expect(new URLSearchParams(search).get('tab')).toBe('billing');
  });
  it('an allowed tab and no tab are not touched', async () => {
    f.status = 'ready';
    await mount('/settings/x?tab=lines');
    expect(new URLSearchParams(search).get('tab')).toBe('lines');
    await mount('/settings/x');
    expect(search).toBe('');
  });
});

describe('old tab ids and sections', () => {
  it('an old id lands on its new tab and section', async () => {
    f.status = 'ready';
    const r = await mount('/settings/x?tab=templates&keep=1');
    const q = new URLSearchParams(search);
    expect(q.get('tab')).toBe('messages');
    expect(q.get('section')).toBe('templates');
    expect(q.get('keep')).toBe('1');
    expect(JSON.stringify(r.toJSON())).toContain('"shown:","messages"');
  });
  it('an old id without a section drops a stale one', async () => {
    f.status = 'loading';
    await mount('/settings/x?tab=old&section=templates');
    expect(new URLSearchParams(search).get('tab')).toBe('lines');
    expect(new URLSearchParams(search).get('section')).toBeNull();
  });
  it('a tab whose sections are all closed is not offered', async () => {
    f.status = 'ready';
    await mount('/settings/x?tab=hidden');
    expect(new URLSearchParams(search).get('tab')).toBe('lines');
  });
});

describe('a tab\'s own views (P13.S1.6)', () => {
  it('go to the page header row only while that tab is open; a tab without them passes nothing', async () => {
    f.status = 'ready';
    f.views = [];
    await mount('/settings/x?tab=lines');
    expect(f.views.at(-1)).toBe('lines-switch');
    f.views = [];
    await mount('/settings/x?tab=messages');
    expect(f.views.at(-1)).toBeUndefined();
  });
});
