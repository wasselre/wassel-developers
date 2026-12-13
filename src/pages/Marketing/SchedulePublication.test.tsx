import type { ReactNode } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TikTokPostSettings } from './social/TikTokPostingScreen';

/** The schedule pop-up's TikTok promise: one video, never rebuilt, and a consent that lives and dies with this exact draft. */
const { studio, read } = vi.hoisted(() => ({ studio: { current: null as unknown }, read: { signed: [] as string[][] } }));
vi.mock('@/stores/appStore', () => ({ useAppStore: (select: (state: { language: string }) => unknown) => select({ language: 'en' }) }));
vi.mock('./StudioWorkspace', () => ({
  useStudio: () => studio.current, StudioEmpty: () => null, ProjectChip: () => null, dateText: () => '',
  Status: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  ErrorNotice: ({ error }: { error: string | null }) => (error ? <p role="alert">{error}</p> : null),
}));
vi.mock('./StudioForms', () => ({
  Modal: ({ children, footer }: { children: ReactNode; footer: ReactNode }) => <div>{children}{footer}</div>,
  Field: ({ label, children }: { label: string; children: ReactNode }) => <div data-field={label}>{children}</div>,
}));
vi.mock('./social/SocialPage', () => ({ platformName: (p: string) => p, SocialNav: () => null, CONNECT_REASONS: new Set(['connect_account']), CONNECTIONS_HOLDER: ['', 'Ask the administrator.'] }));
vi.mock('@/hooks/usePermission', () => ({ useCanAccessPage: () => true }));
vi.mock('./compliance/PreflightPanel', () => ({ PreflightPanel: () => null }));
vi.mock('./compliance/usePreflight', () => ({ usePreflight: () => ({ ok: true, loading: false, result: null, error: null, reload: () => undefined }) }));
vi.mock('@/lib/files/client', () => ({ signViewUrls: async (ids: string[]) => { read.signed.push(ids); return Object.fromEntries(ids.map((id) => [id, `https://files.invalid/${id}`])); } }));
const place = (key: string, platform: string, aspect: string, width: number, height: number, caption = true) => ({ key, platform, name_en: key, name_ar: key, aspect, width, height, min_width: 720, tolerance: 0.01, media: ['image', 'video'], shows_caption: caption, sort: 1 });
vi.mock('@/lib/marketingOS/planning', () => ({ loadPlacements: async () => [
  place('tiktok_feed', 'tiktok', '9:16', 1080, 1920), place('instagram_feed', 'instagram', '4:5', 1080, 1350), place('instagram_story', 'instagram', '9:16', 1080, 1920, false),
] }));
const FILES = [
  { id: 'clip', width_px: 1080, height_px: 1920, kind: 'video' }, { id: 'clip-2', width_px: 1080, height_px: 1920, kind: 'video' },
  { id: 'slide-1', width_px: 1080, height_px: 1350, kind: 'image' }, { id: 'slide-2', width_px: 1080, height_px: 1350, kind: 'image' }, { id: 'tall', width_px: 1080, height_px: 1920, kind: 'image' },
];
vi.mock('@/lib/supabase', () => ({ supabase: { from: () => ({ select: () => ({ in: async (_: string, ids: string[]) => ({ data: FILES.filter((f) => ids.includes(f.id)), error: null }) }) }) } }));
const choices: TikTokPostSettings = { privacyLevel: 'SELF_ONLY', commercialContent: false, brandOrganic: false, brandContent: false, allowComment: false, allowDuet: false, allowStitch: false, musicConfirmed: true, brandedPolicyConfirmed: false };
vi.mock('./social/TikTokPostingScreen', () => ({ TikTokPostingScreen: ({ onChange }: { onChange: (settings: TikTokPostSettings) => void }) => <button type="button" data-panel onClick={() => onChange(choices)}>agree</button> }));

import { SchedulePublication } from './StudioPublishing';

const approved = (id: string, file: string) => ({ content_id: id, round: 1, caption: 'Two lines\n  kept as written', files: [{ file_id: file }], approved_by: 'p', approved_at: '2026-12-01T00:00:00Z' });
const work = (id: string, placements: string[], files: string[]) => ({
  content: { id, ref: id, title: id, purpose: 'organic', workflow_version_id: 'v', project_id: null, campaign_id: null, placements, organic_platforms: [], updated_at: '1', target_publish_at: null,
    data: { caption: 'Two lines\n  kept as written', caption_confirmed_text: 'Two lines\n  kept as written', app_approval: approved(id, files[0]!) } },
  files,
});
const WORKS = [work('tour', ['tiktok_feed', 'instagram_feed'], ['clip', 'slide-1', 'slide-2']), work('second', ['tiktok_feed'], ['clip-2']), work('story', ['instagram_story'], ['tall'])];
const route = (platform: string, handle: string | null) => ({ platform, route: handle ? 'in_house' : null, reason: handle ? null : 'connect_account', inHouseOn: true, bridgeOn: false, handle, accountId: handle ? platform : null, connectionId: platform, externalId: 'x' });
const setStudio = () => { studio.current = {
  ar: false, text: (_: string, en: string) => en, href: (path: string) => path, act: vi.fn(async () => undefined), reload: vi.fn(), busy: false, project: null,
  instagram: { activated: true, ready: true, routes: [route('tiktok', 'waha.homes'), route('instagram', 'Waha Homes'), route('x', null)] },
  data: {
    content: WORKS.map((w) => w.content), tasks: [], accounts: [], publications: [], execution: [],
    assets: WORKS.flatMap((w) => w.files.map((f) => ({ id: f, title: f, kind: f.startsWith('clip') ? 'video' : 'photo', file_id: f, mime_type: f.startsWith('clip') ? 'video/mp4' : 'image/png', size_bytes: 1, duration_seconds: 5, aspect_ratio: null }))),
    links: WORKS.flatMap((w) => w.files.map((f) => ({ asset_id: f, content_id: w.content.id, role: 'final', superseded_at: null }))),
  },
}; };

let renderer: ReactTestRenderer | undefined;
beforeEach(() => {
  read.signed = []; setStudio();
  vi.stubGlobal('window', { ...globalThis, matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) });
});
afterEach(() => { if (renderer) act(() => renderer?.unmount()); renderer = undefined; vi.unstubAllGlobals(); });

const words = (node: ReactTestInstance): string => node.children.map((child) => (typeof child === 'string' ? child : words(child))).join('');
async function open(contentId?: string) {
  await act(async () => {
    renderer = create(<MemoryRouter><SchedulePublication contentId={contentId} onClose={() => undefined} /></MemoryRouter>, { createNodeMock: (element) => ({ element, load: () => undefined, focus: () => undefined }) });
  });
  await act(async () => undefined);
  const root = renderer!.root;
  const button = (label: string) => root.findAllByType('button').find((node) => words(node) === label)!;
  const press = async (label: string) => { await act(async () => { button(label).props.onClick(); }); await act(async () => undefined); };
  return {
    root, button, press,
    video: () => root.findByType('video'),
    // The renderer's own element behind the video: another one means the video was built again.
    node: () => (root.findByType('video') as unknown as { _fiber: { stateNode: object } })._fiber.stateNode,
    panel: () => root.findAllByProps({ 'data-panel': true }),
    reason: () => words(root.findByProps({ id: 'schedule-blocked-reason' })),
    caption: () => root.findAll((node) => node.type === 'p' && node.props.className === 'publication-preview__caption'),
    blocked: () => root.findAllByProps({ id: 'schedule-blocked-reason' }).length > 0,
  };
}

describe('the TikTok video in the schedule pop-up', () => {
  it('opens the posting panel only after this video has loaded, and closes it with the consent when it fails', async () => {
    const view = await open('tour');
    await view.press('tiktok');
    expect(view.root.findAllByType('video')).toHaveLength(1);
    expect(view.video().props).toMatchObject({ controls: true, src: 'https://files.invalid/clip', 'aria-label': 'Approved video to publish' });
    expect(view.panel()).toHaveLength(0);
    expect(view.button('Reload preview')).toBeTruthy();
    await act(async () => { view.video().props.onLoadedMetadata(); });
    expect(view.panel()).toHaveLength(1);
    expect(view.button('Reload preview')).toBeUndefined();
    await view.press('agree');
    expect(view.blocked()).toBe(false);
    await act(async () => { view.video().props.onError(); });
    expect(view.panel()).toHaveLength(0);
    expect(view.reason()).toBe('Complete the TikTok posting choices first.');
  });

  it('keeps the very same video, and the consent, when the device turns or a time is typed', async () => {
    const view = await open('tour');
    await view.press('tiktok');
    const node = view.node();
    await act(async () => { view.video().props.onLoadedMetadata(); });
    await view.press('agree');
    const { src, onLoadedMetadata, onError } = view.video().props;
    for (const device of ['Laptop', 'Phone']) {
      await view.press(device);
      expect(view.root.findByType('figure').props['data-device']).toBe(device.toLowerCase());
      expect(view.root.findAllByType('video')).toHaveLength(1);
      expect(view.node()).toBe(node);
      expect(view.blocked()).toBe(false);
    }
    await act(async () => { view.root.findByProps({ type: 'datetime-local' }).props.onChange({ target: { value: '2026-12-20T18:00' } }); });
    expect(view.node()).toBe(node);
    expect(view.video().props).toMatchObject({ src, onLoadedMetadata, onError });
    expect(view.blocked()).toBe(false);
  });

  it('clears the consent when the channel or the creative changes, and asks for the new video again', async () => {
    const view = await open();
    await view.press('tiktok');
    await act(async () => { view.video().props.onLoadedMetadata(); });
    await view.press('agree');
    await view.press('instagram');
    expect(view.root.findAllByType('video')).toHaveLength(0);
    await view.press('tiktok');
    expect(view.blocked()).toBe(true);
    await act(async () => { view.video().props.onLoadedMetadata(); });
    await view.press('agree');
    expect(view.blocked()).toBe(false);
    const first = view.node();
    await act(async () => { view.root.findAllByType('select')[0]!.props.onChange({ target: { value: 'second' } }); });
    await act(async () => undefined);
    expect(view.video().props.src).toBe('https://files.invalid/clip-2');
    expect(view.node()).not.toBe(first);
    expect(view.panel()).toHaveLength(0);
    expect(view.blocked()).toBe(true);
  });
});

describe('what the preview shows', () => {
  it('draws the files that will be sent, in their order, with the caption and the account as the platform names it', async () => {
    const view = await open('tour');
    const post = view.root.findByType('article');
    expect(post.findByType('img').props.src).toBe('https://files.invalid/slide-1');
    expect(words(post)).toContain('Picture 1 of 2');
    expect(view.caption()[0]!.children).toEqual(['Two lines\n  kept as written']);
    // No invented «@» before a Page's name.
    expect(words(post)).toContain('Waha Homes');
    expect(words(post)).not.toContain('@');
    // One signing request per set of files.
    expect(read.signed).toEqual([['slide-1', 'slide-2']]);
  });

  it('fills the phone with a vertical TikTok video, as the app does, and still shows its words whole', async () => {
    const view = await open('tour');
    await view.press('tiktok');
    expect(view.root.findByType('article').props['data-layout']).toBe('reel');
    expect(view.caption()[0]!.children).toEqual(['Two lines\n  kept as written']);
  });

  it('shows no caption for a story', async () => {
    const view = await open('story');
    const post = view.root.findByType('article');
    expect(post.props['data-layout']).toBe('story');
    expect(view.caption()).toHaveLength(0);
  });

  it('says the project facts were not read, never that they are ready, and locks nothing for it', async () => {
    const view = await open('tour');
    const row = view.root.findAll((node) => node.type === 'li' && words(node).includes('Project facts not read'))[0]!;
    expect(words(row)).toContain('Project facts not read; they are checked again when you schedule');
    expect(words(row)).toContain('Not read');
    expect(words(row)).not.toContain('Ready');
  });

  it('writes a user name with its "@", a Page\'s full name without one, and never the number of an account with no name yet', async () => {
    const shown = async (handle: string) => {
      (studio.current as unknown as { instagram: { routes: { handle: string }[] } }).instagram.routes[1]!.handle = handle;
      const view = await open('tour');
      await view.press('instagram');
      const card = view.root.findAll((node) => node.type === 'li' && node.props['aria-current'] === 'true')[0]!;
      const found = { card: words(card), box: view.root.findAll((node) => node.type === 'input' && node.props.readOnly)[0]!.props.value as string, all: JSON.stringify(renderer!.toJSON()) };
      await act(async () => renderer!.unmount()); renderer = undefined;
      return found;
    };
    const name = await shown('Waha Homes'), user = await shown('waha.homes'), unnamed = await shown('Instagram business account 1784000000000000');
    expect(name.box).toBe('Waha Homes'); expect(name.card).toContain('Waha Homes'); expect(name.card).not.toContain('@');
    expect(user.box).toBe('@waha.homes'); expect(user.card).toContain('@waha.homes');
    expect(unnamed.box).toBe('instagram'); expect(unnamed.card).toContain('Chosen'); expect(unnamed.all).not.toContain('1784000000000000');
  });

  it('says a closed platform\'s reason once, with the way to fix it', async () => {
    const view = await open('tour');
    const said = JSON.stringify(renderer!.toJSON()).split("Connect the company's X account in Connections.").length - 1;
    expect(said).toBe(1);
    expect(view.root.findAllByType('a').filter((a) => words(a) === 'Connections')).toHaveLength(1);
  });
});
