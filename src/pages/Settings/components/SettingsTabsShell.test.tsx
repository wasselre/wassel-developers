import { act, create } from 'react-test-renderer';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { Settings } from 'lucide-react';

const f = vi.hoisted(() => ({ status: 'ready' as string }));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'en' }) }));
vi.mock('@/lib/access/useAccess', () => ({ useAccessStore: (selector: (state: { status: string }) => unknown) => selector({ status: f.status }) }));
vi.mock('./BackToSettings', () => ({ default: () => null }));
vi.mock('./settingsEmbed', () => ({ SettingsEmbedded: ({ children }: { children: unknown }) => children }));
vi.mock('@/components/ui/standard/Tabs', () => ({ Tabs: ({ selectedKey }: { selectedKey: string }) => <p>shown:{selectedKey}</p> }));

import SettingsTabsShell, { type SettingsTab } from './SettingsTabsShell';

const tabs: SettingsTab[] = [
  { id: 'lines', page: 'p', ar: 'أ', en: 'Lines', icon: Settings, render: () => 'lines' },
  { id: 'billing', page: 'p', allowed: false, ar: 'ب', en: 'Billing', icon: Settings, render: () => 'billing' },
];
let search = '';
function Where() { search = useLocation().search; return null; }
const mount = async (url: string) => {
  let r: ReturnType<typeof create> | null = null;
  await act(async () => {
    r = create(<MemoryRouter initialEntries={[url]}><SettingsTabsShell titleAr="" titleEn="S" descAr="" descEn="" icon={Settings} color="" tabs={tabs} /><Where /></MemoryRouter>);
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
