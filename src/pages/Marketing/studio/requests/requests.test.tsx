import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Content, WorkspaceData } from '@/lib/marketingOS/app';
import type { PostSpec } from '@/lib/marketingOS/formats';
import type { Placement } from '@/lib/marketingOS/planning';

const app = vi.hoisted(() => ({ language: 'en', authUid: 'person' }));
const access = vi.hoisted(() => ({ plan: true }));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((pick: (state: typeof app) => unknown) => pick(app), { getState: () => app }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => access.plan, useAccessStore: () => null }));
vi.mock('@/lib/studioWriter/client', () => ({ useWriterApi: () => ({}) }));
vi.mock('@/lib/studioDesigner/client', () => ({ useDesignerApi: () => ({}) }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));
vi.mock('./NewContent', () => ({ NewContent: ({ onClose }: { onClose: () => void }) => <button data-form onClick={onClose} /> }));
vi.mock('../../BatchList', () => ({ BatchList: () => <p data-batches /> }));
vi.mock('../../BatchPlanner', () => ({ BatchPlanner: () => null }));
vi.mock('./RequestsList', () => ({ RequestsList: ({ items }: { items: Content[] }) => <p data-rows={items.map((c) => c.id).join()} /> }));

import { PostSpecEditor } from '../../PlacementPicker';
import { Studio, type StudioContext } from '../../StudioWorkspace';
import { takeNewContent } from './address';
import { blockedWords, itemWords } from './blockedWords';
import { ContentTasks } from './ContentTasks';
import { openView, pressFigure } from './figures';
import { finishedFile } from './RequestPicture';

let renderer: ReactTestRenderer | undefined;
beforeEach(() => { access.plan = true; });
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = undefined; });

const late = new Date(Date.now() - 3 * 86_400_000).toISOString(), later = new Date(Date.now() + 86_400_000).toISOString();
const item = (id: string, extra: Partial<Content> = {}) => ({ id, ref: id, title: id, content_type_id: 't', project_id: 'p1', campaign_id: null, purpose: 'organic', workflow_version_id: 'v', row_id: null, due_at: null,
  target_publish_at: null, organic_platforms: [], data: {}, updated_at: '', created_at: id, ...extra }) as Content;
const task = (content: string, assignee: string | null, due: string) => ({ id: `t-${content}`, subject_table: 'mos_content', subject_id: content, step_key: 'writing', assignee_user_id: assignee, due_at: due, blocked: false, status: 'open' });
const data = {
  content: [item('a-mine-late'), item('b-theirs-late'), item('c-mine'), item('d-approved', { data: { app_approval: {} } })],
  tasks: [task('a-mine-late', 'me', late), task('b-theirs-late', 'other', late), task('c-mine', 'me', later)],
  standalone: [], versions: [], types: [], people: [], projects: [],
} as unknown as WorkspaceData;

async function page(address: string) {
  const studio = { data, ar: false, userId: 'me', project: new URLSearchParams(address.split('?')[1]).get('project') ?? '', text: (_: string, en: string) => en, href: (path: string) => path, personName: () => '', projectName: () => '' } as unknown as StudioContext;
  const router = createMemoryRouter([
    { path: '/m', element: <p /> },
    { path: '/m/content', element: <Studio.Provider value={studio}><ContentTasks /></Studio.Provider> },
  ], { initialEntries: ['/m'] });
  await act(async () => { renderer = create(<RouterProvider router={router} />); });
  await act(async () => { await router.navigate(address); });
  return router;
}
const forms = () => renderer!.root.findAll((node) => node.type === 'button' && node.props['data-form']).length;
const where = (router: ReturnType<typeof createMemoryRouter>) => router.state.location.pathname + router.state.location.search + router.state.location.hash;
const textOf = (node: ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(textOf).join(' '));
const press = (name: string) => act(() => { renderer!.root.find((node) => node.type === 'button' && textOf(node).startsWith(name)).props.onClick(); });
const rows = () => renderer!.root.findAll((node) => node.type === 'p' && node.props['data-rows'] !== undefined)[0]?.props['data-rows'];
const pressed = () => renderer!.root.findAll((node) => node.type === 'button' && node.props['aria-pressed'] === true && String(node.props.className).includes('key-figure')).map((node) => textOf(node).replace(/\s+\d+$/, ''));

describe('New content by address', () => {
  it('takes out only new=content, and leaves the rest as it was written', () => {
    expect(takeNewContent('?new=content')).toEqual({ asked: true, search: '' });
    expect(takeNewContent('?project=p1&new=content&q=a%20b&layout=list')).toEqual({ asked: true, search: '?project=p1&q=a%20b&layout=list' });
    expect(takeNewContent('?new=card&project=p1')).toEqual({ asked: false, search: '?new=card&project=p1' });
    expect(takeNewContent('')).toEqual({ asked: false, search: '' });
  });

  it('opens the form once and cleans the address in place', async () => {
    const router = await page('/m/content?project=p1&new=content&layout=x#part');
    expect(forms()).toBe(1);
    expect(where(router)).toBe('/m/content?project=p1&layout=x#part');
    // Closing it, then Back and Forward, never opens it again: the address was replaced, not added to.
    act(() => renderer!.root.find((node) => node.type === 'button' && node.props['data-form']).props.onClick());
    expect(forms()).toBe(0);
    await act(async () => { await router.navigate(-1); });
    expect(where(router)).toBe('/m');
    await act(async () => { await router.navigate(1); });
    expect(where(router)).toBe('/m/content?project=p1&layout=x#part');
    expect(forms()).toBe(0);
  });

  it('opens it from another page’s link while Requests is already open', async () => {
    const router = await page('/m/content');
    expect(forms()).toBe(0);
    await act(async () => { await router.navigate('/m/content?new=content'); });
    expect(forms()).toBe(1);
    expect(where(router)).toBe('/m/content');
  });

  it('does not open for someone who may not plan content, and still cleans the address', async () => {
    access.plan = false;
    const router = await page('/m/content?new=content&project=p1');
    expect(forms()).toBe(0);
    expect(where(router)).toBe('/m/content?project=p1');
    expect(() => press('Batches')).toThrow();
    expect(() => press('New content')).toThrow();
  });
});

describe('the figures are the filters', () => {
  it('each figure shows as many rows as it says, and comes off when pressed again', async () => {
    await page('/m/content');
    const all = rows();
    expect(all.split(',')).toHaveLength(4);
    for (const [name, want] of [['Needs my action', 2], ['In production', 3], ['Overdue', 2], ['Approved', 1]] as const) {
      press(name);
      expect(rows().split(',')).toHaveLength(want);
      expect(pressed()).toEqual([name]);
      press(name);
      expect(rows()).toBe(all);
    }
  });

  it('keeps late work of my own, and leaves My work for what is the whole team’s', async () => {
    await page('/m/content');
    press('My work');
    expect(pressed()).toEqual(['Needs my action']);
    press('Overdue');
    expect(rows()).toBe('a-mine-late');
    press('Approved');
    expect(rows()).toBe('d-approved');
    expect(openView({ view: 'all', figure: 'approved' }, 'mine')).toEqual({ view: 'mine', figure: null });
    expect(pressFigure({ view: 'mine', figure: 'overdue' }, 'mine')).toEqual({ view: 'all', figure: 'overdue' });
  });

  it('steps aside, with the filters, on Batches', async () => {
    await page('/m/content');
    press('Batches');
    expect(renderer!.root.findAll((node) => node.type === 'p' && node.props['data-batches'])).toHaveLength(1);
    expect(renderer!.root.findAll((node) => String(node.props.className).includes('standard-key-figure'))).toHaveLength(0);
    expect(renderer!.root.findAll((node) => node.type === 'input')).toHaveLength(0);
  });
});

describe('the blocked line', () => {
  it('agrees with its number in both languages', () => {
    expect(blockedWords(1, false)).toMatch(/^1 item is blocked\. Open it /);
    expect(blockedWords(2, false)).toMatch(/^2 items are blocked\. Open them /);
    const said = (n: number) => blockedWords(n, true).split(' لعرض')[0];
    expect([1, 2, 3, 10, 11, 99, 100, 103].map(said)).toEqual(['عنصر واحد متوقف. افتحه', 'عنصران متوقفان. افتحهما', '3 عناصر متوقفة. افتحها', '10 عناصر متوقفة. افتحها',
      '11 عنصراً متوقفاً. افتحها', '99 عنصراً متوقفاً. افتحها', '100 عنصر متوقف. افتحها', '103 عناصر متوقفة. افتحها']);
  });
});

describe('a row’s picture', () => {
  const data = {
    links: [{ asset_id: 'old', content_id: 'c', role: 'final', superseded_at: late }, { asset_id: 'ref', content_id: 'c', role: 'reference', superseded_at: null }, { asset_id: 'doc', content_id: 'c', role: 'final', superseded_at: null }, { asset_id: 'new', content_id: 'c', role: 'final', superseded_at: null }],
    assets: [{ id: 'old', file_id: 'f-old', mime_type: 'image/png' }, { id: 'ref', file_id: 'f-ref', mime_type: 'image/png' }, { id: 'doc', file_id: 'f-doc', mime_type: 'application/pdf' }, { id: 'new', file_id: 'f-new', mime_type: 'video/mp4' }],
  } as unknown as WorkspaceData;
  it('is the finished file, never a replaced one, a reference or a document', () => {
    expect(finishedFile(item('c'), data)).toBe('f-new');
    expect(finishedFile(item('none'), data)).toBeNull();
  });
});

describe('the size picker of a post', () => {
  const place = (key: string, platform: string, name_en: string, aspect: string, formats: ('image' | 'video')[], sort: number): Placement =>
    ({ key, platform, name_en, name_ar: name_en, width: 1080, height: 1350, aspect, media: formats, formats, sort, max_slides: null });
  const catalog = [place('instagram_feed', 'instagram', 'Instagram feed', '4:5', ['image', 'video'], 1), place('instagram_story', 'instagram', 'Instagram story', '9:16', ['image', 'video'], 2),
    place('instagram_reels', 'instagram', 'Instagram reels', '9:16', ['video'], 3), place('tiktok_feed', 'tiktok', 'TikTok', '9:16', ['image', 'video'], 4)];
  let value: PostSpec;
  const draw = (allowed: string[] | null = null) => {
    const node = <PostSpecEditor ar={false} catalog={catalog} allowed={allowed} value={value} onChange={(next) => { value = next; }} />;
    act(() => { if (renderer) renderer.update(node); else renderer = create(node); });
  };
  const platform = (name: string) => renderer!.root.find((node) => node.type === 'button' && node.props['aria-label'] === name);
  const size = (key: string) => renderer!.root.find((node) => node.type === 'button' && node.props['data-format'] === key);
  const tap = (node: ReactTestInstance) => { act(() => node.props.onClick()); draw(); };
  const words = () => textOf(renderer!.root).replace(/\s+/g, ' ');

  it('goes platform first, and the format follows the sizes', () => {
    value = { placements: ['instagram_feed'], format: 'image' };
    draw();
    tap(size('instagram_reels'));
    expect(value).toEqual({ placements: ['instagram_feed', 'instagram_reels'], format: 'video' });
    expect(words()).toContain('set by the chosen placements');
    // A platform with one placement takes it at once.
    tap(platform('TikTok'));
    expect(value.placements).toEqual(['instagram_feed', 'instagram_reels', 'tiktok_feed']);
    tap(platform('Instagram'));
    expect(value.placements).toEqual(['tiktok_feed']);
    expect(renderer!.root.findAll((node) => node.type === 'button' && node.props['data-format']).map((node) => node.props['data-format'])).toEqual(['tiktok_feed']);
  });

  it('keeps a platform open after its last size comes off, and asks for one', () => {
    value = { placements: ['instagram_story'], format: 'image' };
    draw();
    tap(size('instagram_story'));
    expect(value.placements).toEqual([]);
    expect(platform('Instagram').props['aria-pressed']).toBe(true);
    expect(words()).toContain('Choose at least one placement.');
    expect(words()).toContain('Pick a platform and at least one placement; sizes follow automatically.');
  });

  it('offers only what a campaign allows', () => {
    value = { placements: ['instagram_feed'], format: 'image' };
    draw(['instagram_feed', 'instagram_story']);
    expect(renderer!.root.findAll((node) => node.type === 'button' && node.props['data-format']).map((node) => node.props['data-format'])).toEqual(['instagram_feed', 'instagram_story']);
    expect(() => platform('TikTok')).toThrow();
  });
});

describe('how many items a batch makes', () => {
  it('agrees with its number in both languages', () => {
    expect([1, 5].map((n) => itemWords(n, false))).toEqual(['1 item', '5 items']);
    expect([1, 2, 5, 11, 100].map((n) => itemWords(n, true))).toEqual(['عنصر واحد', 'عنصران', '5 عناصر', '11 عنصراً', '100 عنصر']);
    expect([1, 2, 5].map((n) => itemWords(n, true, true))).toEqual(['عنصراً واحداً', 'عنصرين', '5 عناصر']);
  });
});
