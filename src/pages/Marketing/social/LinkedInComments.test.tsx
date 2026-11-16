import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import type { LinkedInCommentsView, PublishRouteView } from '@/lib/marketingOS/instagram';

const state = vi.hoisted(() => ({
  ar: true,
  can: true,
  inHouseOn: false,
  load: vi.fn(),
  studio: {} as Record<string, unknown>,
}));

vi.mock('@/lib/access/useAccess', () => ({
  useHas: (_kind: string, key: string) => key === 'performance.comments' ? state.can : true,
}));
vi.mock('@/hooks/usePermission', () => ({ useCanAccessPage: () => true }));
vi.mock('../workspace/context', () => ({ useOptionalWorkspace: () => ({}) }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/marketingOS/instagram', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/marketingOS/instagram')>(),
  loadLinkedInComments: state.load,
}));
vi.mock('../StudioWorkspace', () => ({
  useStudio: () => state.studio,
  ErrorNotice: ({ error }: { error: string | null }) => error ? <div className="app-notice danger" role="alert">{error}</div> : null,
  Status: ({ children }: { children: unknown }) => <span>{children as string}</span>,
  StudioEmpty: ({ title, description }: { title: string; description: string }) => <div>{title}{description}</div>,
  dateText: (value: string | null, ar: boolean, time = false) => value
    ? new Intl.DateTimeFormat(`${ar ? 'ar-SA' : 'en-GB'}-u-nu-latn`, { dateStyle: 'medium', ...(time ? { timeStyle: 'short' } : {}), timeZone: 'UTC' }).format(new Date(value))
    : '—',
}));

import { LinkedInComments } from './LinkedInComments';
import { SocialResults, type SocialResultsApi } from './SocialPage';

const publicationId = '00000000-0000-4000-8000-000000000016';
const empty: LinkedInCommentsView = { comments: [], total: 0, ownPageName: null, external_url: null };
const renderers: ReactTestRenderer[] = [];

function language(ar: boolean, inHouseOn = false) {
  state.ar = ar;
  state.inHouseOn = inHouseOn;
  const text = (a: string, e: string) => ar ? a : e;
  state.studio = {
    ar, text, href: (to: string) => to, reload: vi.fn(async () => {}),
    instagram: { ready: true, connected: true, handle: '', routes: [{ platform: 'linkedin', route: inHouseOn ? 'in_house' : null, reason: null, inHouseOn, bridgeOn: false, handle: 'Synthetic Page', accountId: null } satisfies PublishRouteView] },
  };
}

async function renderPanel(load: (id: string) => Promise<LinkedInCommentsView>) {
  let tree: ReactTestRenderer;
  await act(async () => { tree = create(<LinkedInComments publicationId={publicationId} panelId="comments-test" load={load} />); });
  renderers.push(tree!);
  return tree!;
}

const api: SocialResultsApi = {
  load: async () => ({ posts: [{
    publication_id: publicationId, content_id: '00000000-0000-4000-8000-000000000018', title: 'Synthetic post', platform: 'linkedin', placement: 'feed',
    published_at: '2026-11-16T09:00:00Z', external_url: null, views: null, engagement: null, likes: null, comments: null, saves: null, measured_at: null,
  }] }),
  refresh: async () => ({ checked: 0, updated: 0 }),
};

async function renderResults() {
  let tree: ReactTestRenderer;
  await act(async () => { tree = create(<MemoryRouter><SocialResults api={api} /></MemoryRouter>); });
  renderers.push(tree!);
  return tree!;
}

beforeEach(() => {
  state.can = true;
  language(true);
  state.load.mockReset().mockResolvedValue(empty);
});
afterEach(() => {
  for (const tree of renderers.splice(0)) act(() => { tree.unmount(); });
});

describe('LinkedIn comments panel', () => {
  it('shows the bilingual loading and empty states', async () => {
    const loading = await renderPanel(() => new Promise<LinkedInCommentsView>(() => {}));
    expect(JSON.stringify(loading.toJSON())).toContain('جارٍ تحميل التعليقات…');
    expect(loading.root.findByProps({ id: 'comments-test' }).props['aria-labelledby']).toBe('comments-test-heading');
    expect(loading.root.findByProps({ id: 'comments-test-heading' }).children).toContain('تعليقات لينكدإن');
    const emptyTree = await renderPanel(async () => empty);
    expect(JSON.stringify(emptyTree.toJSON())).toContain('لا تعليقات على هذا المنشور بعد.');
  });

  it('shows the server error and retries successfully', async () => {
    const load = vi.fn()
      .mockRejectedValueOnce(new Error('Reconnect the Page with comment-reading access.'))
      .mockResolvedValueOnce({ ...empty, comments: [{ id: '1', text: 'Recovered comment', createdAt: null, from: 'member', hasImage: false, replies: 0 }] });
    language(false);
    const tree = await renderPanel(load);
    expect(JSON.stringify(tree.toJSON())).toContain('Reconnect the Page with comment-reading access.');
    const retry = tree.root.findAll(n => n.type === 'button' && n.children.includes('Try again'))[0]!;
    await act(async () => { retry.props.onClick(); });
    expect(load).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(tree.toJSON())).toContain('Recovered comment');
  });

  it('renders only safe comment fields, Arabic labels and Latin digits', async () => {
    const view = {
      comments: [
        { id: '1', text: '<img src=x onerror=alert(1)> first line\nsecond line', createdAt: '2023-08-31T11:31:15.980Z', from: 'member', hasImage: true, replies: 1200, actor: 'urn:li:person:private', memberName: 'Private Member Name' },
        { id: '2', text: 'Page reply', createdAt: null, from: 'own_page', hasImage: false, replies: 0 },
        { id: '3', text: 'Another Page', createdAt: null, from: 'other_page', hasImage: false, replies: 0 },
      ],
      total: 1201,
      ownPageName: 'Synthetic Page',
      external_url: 'https://www.linkedin.com/posts/synthetic',
    } as LinkedInCommentsView;
    const tree = await renderPanel(async () => view);
    const all = JSON.stringify(tree.toJSON());
    expect(all).toContain('عضو على لينكدإن');
    expect(all).toContain('Synthetic Page');
    expect(all).toContain('صفحة على لينكدإن');
    expect(all).toContain('ردود: 1,200');
    expect(all).toContain('أحدث 3 تعليقاً من أصل 1,201');
    expect(all).toContain('2023');
    expect(all).not.toMatch(/[٠-٩]/);
    expect(all).toContain('يحتوي على صورة، افتحه على لينكدإن');
    expect(all).toContain('لا يُعرض اسم العضو أو صورته، ولا تُحفظ التعليقات');
    expect(all).toContain('first line\\nsecond line');
    expect(all).not.toContain('Private Member Name');
    expect(all).not.toContain('urn:li:');
    expect(tree.root.findAll(n => n.type === 'img')).toHaveLength(0);
    expect(tree.root.findByProps({ href: 'https://www.linkedin.com/posts/synthetic' }).props.target).toBe('_blank');
    const text = tree.root.findAll(n => n.type === 'p' && n.props.dir === 'auto')[0]!;
    expect(text.props.style.whiteSpace).toBe('pre-wrap');
  });

  it('uses the English author labels and Your Page fallback', async () => {
    language(false);
    const tree = await renderPanel(async () => ({
      comments: [
        { id: '1', text: 'Member', createdAt: null, from: 'member', hasImage: false, replies: 0 },
        { id: '2', text: 'Own Page', createdAt: null, from: 'own_page', hasImage: false, replies: 0 },
        { id: '3', text: 'Other Page', createdAt: null, from: 'other_page', hasImage: false, replies: 0 },
      ], total: 3, ownPageName: null, external_url: null,
    }));
    const all = JSON.stringify(tree.toJSON());
    expect(all).toContain('LinkedIn member');
    expect(all).toContain('Your Page');
    expect(all).toContain('A LinkedIn Page');
    expect(all).toContain("Only the comment's text, its time and the kind of author (a member or a Page) are shown. Member names and photos are not shown, and comments are not stored.");
  });
});

describe('Social results LinkedIn comments gate', () => {
  it('keeps exactly the same row markup with the switch off or permission missing', async () => {
    state.can = true;
    language(false, false);
    const off = await renderResults();
    const offRow = JSON.stringify(off.toJSON());
    state.can = false;
    language(false, true);
    const denied = await renderResults();
    const deniedRow = JSON.stringify(denied.toJSON());
    expect(deniedRow).toBe(offRow);
    for (const tree of [off, denied]) {
      expect(tree.root.findAll(n => n.type === 'button' && n.children.includes('Comments'))).toHaveLength(0);
      expect(tree.root.findAll(n => n.props['aria-controls']?.startsWith('linkedin-comments-'))).toHaveLength(0);
    }
  });

  it('opens the accessible live panel only when permission and route are on', async () => {
    language(false, true);
    const tree = await renderResults();
    const button = tree.root.findAll(n => n.type === 'button' && n.children.includes('Comments'))[0]!;
    expect(button.props['aria-expanded']).toBe(false);
    expect(button.props['aria-controls']).toBe(`linkedin-comments-${publicationId}`);
    await act(async () => { button.props.onClick(); });
    expect(state.load).toHaveBeenCalledWith(publicationId);
    expect(tree.root.findByProps({ id: `linkedin-comments-${publicationId}` })).toBeTruthy();
    expect(button.props['aria-expanded']).toBe(true);
    expect(JSON.stringify(tree.toJSON())).toContain('No comments on this post yet.');
  });
});
