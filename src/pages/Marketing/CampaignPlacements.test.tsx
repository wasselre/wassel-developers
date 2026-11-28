import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignSettings } from '@/lib/marketingOS/app';
import type { Placement } from '@/lib/marketingOS/planning';

const store = vi.hoisted(() => ({ authUid: 'actor-one' as string | null, language: 'en', addToast: () => undefined }));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((select: (state: typeof store) => unknown) => select(store), { getState: () => store }) }));
vi.mock('@/lib/studioWriter/client', () => ({ useWriterApi: () => ({}) }));
vi.mock('@/lib/studioDesigner/client', () => ({ useDesignerApi: () => ({}) }));

import { MarketingFormApiContext, SettingsFields, type MarketingFormApi } from './StudioForms';
import { Studio, type StudioContext } from './StudioWorkspace';

const place = (key: string, platform: string, name_en: string, name_ar: string, aspect: string, media: string[], sort: number): Placement =>
  ({ key, platform, name_en, name_ar, width: 1440, height: aspect === '4:5' ? 1800 : 2560, aspect, media, sort });
// The catalogue's Meta rows (supabase/migrations/20261008140000_content_planning.sql) and one other platform.
const CATALOG = [
  place('facebook_reels', 'facebook', 'Facebook reels', 'ريلز فيسبوك', '9:16', ['video'], 6),
  place('instagram_feed', 'instagram', 'Instagram feed', 'موجز إنستغرام', '4:5', ['image', 'video'], 1),
  place('instagram_story', 'instagram', 'Instagram story', 'ستوري إنستغرام', '9:16', ['image', 'video'], 2),
  place('instagram_reels', 'instagram', 'Instagram reels', 'ريلز إنستغرام', '9:16', ['video'], 3),
  place('facebook_feed', 'facebook', 'Facebook feed', 'موجز فيسبوك', '4:5', ['image', 'video'], 4),
  place('facebook_story', 'facebook', 'Facebook story', 'ستوري فيسبوك', '9:16', ['image', 'video'], 5),
  place('tiktok_feed', 'tiktok', 'TikTok', 'تيك توك', '9:16', ['video'], 7),
];

let renderer: ReactTestRenderer | undefined;
beforeEach(() => { vi.stubGlobal('window', { setTimeout, clearTimeout, localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } }); });
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = undefined; store.language = 'en'; vi.unstubAllGlobals(); });

async function mount(settings: CampaignSettings, placements: MarketingFormApi['placements'], ar = false) {
  store.language = ar ? 'ar' : 'en';
  const changes: CampaignSettings[] = [];
  const studio = { ar, currency: 'SAR', text: (a: string, e: string) => (ar ? a : e) } as unknown as StudioContext;
  const forms = { placements } as unknown as MarketingFormApi;
  await act(async () => {
    renderer = create(<Studio.Provider value={studio}><MarketingFormApiContext.Provider value={forms}>
      <SettingsFields settings={settings} setSettings={(next) => changes.push(next)} />
    </MarketingFormApiContext.Provider></Studio.Provider>);
  });
  return changes;
}
const ticks = () => renderer!.root.findAll((node) => node.type === 'input' && node.props.type === 'checkbox');
const textOf = (node: ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(textOf).join(' ')).replace(/\s+/g, ' ').trim();
const labelOf = (input: ReactTestInstance) => textOf(renderer!.root.find((node) => node.type === 'label' && node.props.htmlFor === input.props.id));
const settings = (placements: string[]): CampaignSettings => ({ objective: 'leads', audience: '', daily_budget: 100, placements, destination: 'instant_form' });

describe('the campaign form placements', () => {
  it('offers the catalogue keys with their names, and Stories is one of them', async () => {
    await mount(settings(['instagram_feed']), async () => CATALOG);
    expect(ticks().map(labelOf)).toEqual(['Instagram feed', 'Instagram story', 'Instagram reels Video only', 'Facebook feed', 'Facebook story', 'Facebook reels Video only']);
    expect(ticks().map((t) => t.props.checked)).toEqual([true, false, false, false, false, false]);
  });

  it('ticking Instagram story stores the catalogue key instagram_story', async () => {
    const changes = await mount(settings(['instagram_feed', 'facebook_feed']), async () => CATALOG);
    const story = ticks().find((t) => labelOf(t) === 'Instagram story')!;
    act(() => story.props.onChange({ target: { checked: true } }));
    expect(changes.at(-1)!.placements).toEqual(['instagram_feed', 'facebook_feed', 'instagram_story']);
    expect(JSON.stringify(changes)).not.toContain('instagram_stories');
  });

  it('names the placements in Arabic', async () => {
    await mount(settings([]), async () => CATALOG, true);
    expect(ticks().map(labelOf)).toEqual(['موجز إنستغرام', 'ستوري إنستغرام', 'ريلز إنستغرام فيديو فقط', 'موجز فيسبوك', 'ستوري فيسبوك', 'ريلز فيسبوك فيديو فقط']);
  });

  it('shows a refused catalogue read with a retry, and offers no hand-written ticks', async () => {
    const read = vi.fn<MarketingFormApi['placements']>().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(CATALOG);
    await mount(settings(['instagram_feed']), read);
    expect(ticks()).toHaveLength(0);
    const banner = renderer!.root.find((node) => node.type === 'div' && node.props.role === 'alert');
    // The banner's text button is its retry; the close button is an icon with a label.
    const [retry] = banner.findAll((node) => node.type === 'button' && !node.props['aria-label']);
    expect(textOf(retry!)).not.toBe('');
    await act(async () => { retry!.props.onClick(); await new Promise((done) => setTimeout(done, 0)); });
    expect(read).toHaveBeenCalledTimes(2);
    expect(ticks()).toHaveLength(6);
  });
});
