/** Home's one main button: New content, for someone who plans content and may open Requests. */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const page = vi.hoisted(() => ({ studio: {} as Record<string, unknown>, denied: '', closed: '' }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_: string, can: string) => can !== page.denied, useAccessStore: (pick: (state: unknown) => unknown) => pick({ me: null, status: 'ready' }) }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));
vi.mock('../StudioWorkspace', async (original) => ({ ...(await original<object>()), useStudio: () => page.studio, ProjectChip: () => null }));
const workspace = vi.hoisted(() => ({
  freshness: {}, costReport: { report: async () => { throw new Error('not read here'); } },
  api: { act: async () => ({}), view: async () => { throw new Error('not read here'); } },
}));
vi.mock('./context', () => ({ useWorkspace: () => workspace, useOptionalWorkspace: () => workspace, useCanOpen: () => (to: string) => !page.closed || !to.startsWith(page.closed) }));
const company = vi.hoisted(() => ({ named: true, reads: 0 }));
vi.mock('../studio/pieces/studioAccount', () => ({ useStudioAccount: () => { company.reads += 1; return { account: { name: company.named ? 'Sample Homes' : 'Company name' }, named: company.named, loading: false }; } }));
import { PostPreview } from '@/components/ui/standard/PostPreview';
import { riyadhDay } from '@/lib/deals/deals';
import { HomePage } from './HomePage';
import { useAppStore } from '@/stores/appStore';

let view: ReactTestRenderer | null = null;
const Address = () => { const at = useLocation(); return <output>{at.pathname + at.search}</output>; };
const button = () => view!.root.findAll((node) => node.type === 'button' && node.findAll((inner) => inner.children.includes('New content')).length > 0);
const open = async () => {
  await act(async () => { view = create(<MemoryRouter initialEntries={['/m']}><Routes><Route path="/m" element={<HomePage />} /><Route path="*" element={<Address />} /></Routes></MemoryRouter>); });
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined); // the reads this test leaves out
  vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener: () => undefined, removeEventListener: () => undefined });
  useAppStore.setState({ language: 'en', authUid: 'me' });
  page.denied = ''; page.closed = '';
  page.studio = {
    text: (_: string, en: string) => en, ar: false, busy: false, project: 'p', userId: 'me', projectName: () => 'Sample project', href: (path: string) => `${path}${path.includes('?') ? '&' : '?'}project=p`,
    reload: async () => undefined, act: async () => undefined, instagram: { activated: true, routes: [] },
    data: { projects: [], campaigns: [], tasks: [], assets: [], links: [], accounts: [], presets: [], people: [], types: [], versions: [], comments: [], standalone: [], paid: [], attributions: [], paidAds: [], content: [], publications: [], execution: [] },
  };
});
afterEach(async () => { await act(async () => view?.unmount()); view = null; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the account in the phone of «This week’s posts»', () => {
  const NUMBER = 'Instagram business account 17800000000000000';
  const shown = () => view!.root.findByType(PostPreview).props.account.name as string;
  /** One post of today: handed to Instagram, or only planned; with a design, or without one. */
  const show = async (handle: string, { handed = true, design = true, platform = 'instagram' as string | null } = {}) => {
    const at = `${riyadhDay(new Date())}T12:00:00+03:00`;
    (page.studio.data as Record<string, unknown>) = {
      ...(page.studio.data as object), projects: [{ id: 'p', project_name: 'Sample project' }], accounts: [{ id: 'a', platform: 'instagram', handle, is_connected: true }],
      content: [{ id: 'c', project_id: 'p', title: 'A post', data: {}, organic_platforms: platform ? [platform] : [], placements: [], target_publish_at: at }],
      publications: handed ? [{ id: 'u', content_id: 'c', account_id: 'a', platform: 'instagram', placement: 'instagram_feed', status: 'scheduled', scheduled_at: at, published_at: null }] : [],
      ...(design ? { links: [{ content_id: 'c', asset_id: 's', role: 'final', superseded_at: null }], assets: [{ id: 's', file_id: 'f', kind: 'photo', mime_type: 'image/png', aspect_ratio: '4:5' }] } : { links: [], assets: [] }),
    };
    await open();
    return shown();
  };
  beforeEach(() => { company.named = true; company.reads = 0; });

  it('keeps a real name as it is, without adding «@», and reads nothing more', async () => {
    expect(await show('waha.homes')).toBe('waha.homes');
    await act(async () => view!.unmount());
    expect(await show('waha.homes', { design: false })).toBe('waha.homes');
    expect(company.reads).toBe(0);
  });
  it('shows the company’s name where only a number is known, with a design and without one', async () => {
    for (const handle of [NUMBER, '17800000000000000']) for (const design of [true, false]) {
      expect(await show(handle, { design })).toBe('Sample Homes');
      await act(async () => view!.unmount());
    }
    expect(await show(NUMBER, { handed: false, design: false, platform: null })).toBe('Sample Homes');
  });
  it('falls back to the platform’s name while no company name is saved', async () => {
    company.named = false;
    for (const design of [true, false]) {
      expect(await show(NUMBER, { design })).toBe('Instagram');
      await act(async () => view!.unmount());
    }
    expect(await show(NUMBER, { handed: false, design: false, platform: null })).toBe('Your company');
  });
});

describe('New content on Home', () => {
  it('opens the form on Requests by its address, with the chosen project', async () => {
    await open();
    expect(button()).toHaveLength(1);
    await act(async () => button()[0]!.props.onClick());
    expect(view!.root.findByType('output').children.join('')).toBe('/m/content?new=content&project=p');
  });
  it('is not there for someone who cannot plan content, or cannot open Requests', async () => {
    page.denied = 'content.plan'; await open();
    expect(button()).toHaveLength(0);
    await act(async () => view!.unmount());
    page.denied = ''; page.closed = '/m/content'; await open();
    expect(button()).toHaveLength(0);
  });
});
