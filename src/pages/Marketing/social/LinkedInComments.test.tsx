import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import type { LinkedInCommentsView, PublishRouteView } from '@/lib/marketingOS/instagram';

const state = vi.hoisted(() => ({
  ar: true,
  can: true,
  connections: true,
  inHouseOn: false,
  focus: vi.fn(),
  load: vi.fn(),
  studio: {} as Record<string, unknown>,
}));

vi.mock('@/lib/access/useAccess', () => ({
  useHas: (_kind: string, key: string) => key === 'performance.comments' ? state.can : true,
}));
vi.mock('@/hooks/usePermission', () => ({ useCanAccessPage: () => state.connections }));
vi.mock('../workspace/context', () => ({ useOptionalWorkspace: () => ({}) }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));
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

import { arabicCommentNoun, LinkedInComments } from './LinkedInComments';
import { SocialResults, type SocialResultsApi } from './SocialPage';

const publicationId = '00000000-0000-4000-8000-000000000016';
const empty: LinkedInCommentsView = { comments: [], total: 0, ownPageName: null, external_url: null };
const privacy: [string, string] = [
  'تقيّد قواعد لينكدإن بيانات ملفات الأعضاء، لذا يعرض وصل نص التعليق ووقته ونوع كاتبه فقط ولا يحفظ شيئاً. لمعرفة الكاتب أو للرد، افتح المنشور على لينكدإن.',
  "LinkedIn's rules for apps limit member profile data, so Wassel shows only each comment's text, time and author type, and saves nothing. To see who commented or to reply, open the post on LinkedIn.",
];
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

function nodeMock(element: { type: string }) {
  return element.type === 'h3' ? { focus: state.focus } : null;
}

async function renderPanel(load: (id: string) => Promise<LinkedInCommentsView>) {
  let tree: ReactTestRenderer;
  await act(async () => { tree = create(<MemoryRouter><LinkedInComments publicationId={publicationId} panelId="comments-test" load={load} /></MemoryRouter>, { createNodeMock: nodeMock }); });
  renderers.push(tree!);
  return tree!;
}

const api: SocialResultsApi = {
  load: async () => ({ posts: [{
    publication_id: publicationId, content_id: '00000000-0000-4000-8000-000000000018', title: 'Synthetic post', platform: 'linkedin', placement: 'feed',
    published_at: '2026-11-16T09:00:00Z', external_url: null, views: null, engagement: null, likes: null, comments: null, saves: null, measured_at: null,
    reach: null, shares: null, clicks: null, source: null, read_state: null, read_error: null, read_at: null, meta_in_house: false,
  }] }),
  refresh: async () => ({ checked: 0, updated: 0 }),
  capability: async () => ({ enabled: true, facebook: true }),
  refreshMeta: async () => ({ outcome: 'ok', checked: 0, updated: 0, noData: 0, errors: 0, stopped: false }),
};

async function renderResults(results: SocialResultsApi = api, view: 'cards' | 'list' = 'list') {
  let tree: ReactTestRenderer;
  await act(async () => { tree = create(<MemoryRouter initialEntries={[`/?view=${view}`]}><SocialResults api={results} /></MemoryRouter>, { createNodeMock: nodeMock }); });
  renderers.push(tree!);
  return tree!;
}

function textOf(node: ReactTestInstance): string {
  return node.children.map(child => typeof child === 'string' ? child : textOf(child)).join('');
}

function retryButtons(tree: ReactTestRenderer, label: string) {
  return tree.root.findAll(node => node.type === 'button' && node.children.includes(label));
}

beforeEach(() => {
  vi.stubGlobal('window', globalThis);
  state.can = true;
  state.connections = true;
  state.focus.mockReset();
  language(true);
  state.load.mockReset().mockResolvedValue(empty);
});
afterEach(() => {
  for (const tree of renderers.splice(0)) act(() => { tree.unmount(); });
  vi.unstubAllGlobals();
});

describe('LinkedIn comments panel', () => {
  it('shows the privacy footer with loading and empty states and does not focus on first open', async () => {
    const loading = await renderPanel(() => new Promise<LinkedInCommentsView>(() => {}));
    expect(JSON.stringify(loading.toJSON())).toContain('جارٍ تحميل التعليقات…');
    expect(JSON.stringify(loading.toJSON())).toContain(privacy[0]);
    expect(loading.root.findByProps({ id: 'comments-test' }).props['aria-labelledby']).toBe('comments-test-heading');
    expect(loading.root.findByProps({ id: 'comments-test-heading' }).props.tabIndex).toBe(-1);
    expect(state.focus).not.toHaveBeenCalled();
    const emptyTree = await renderPanel(async () => empty);
    expect(JSON.stringify(emptyTree.toJSON())).toContain('لا تعليقات على هذا المنشور بعد.');
    expect(JSON.stringify(emptyTree.toJSON())).toContain(privacy[0]);
    expect(state.focus).not.toHaveBeenCalled();
  });

  it.each([
    ['not_enabled', 'تواصل مع فريق الدعم لتفعيلها.', 'Contact the support team to enable it.', false],
    ['not_allowed', 'اطلبها من مسؤول مساحة التسويق.', 'Ask a Marketing workspace administrator to grant it.', false],
    ['not_linkedin', 'اختر منشور لينكدإن من صفحة النتائج.', 'Choose a LinkedIn post on the Results page.', false],
    ['not_published', 'افتحها بعد اكتمال النشر.', 'Open them after publishing finishes.', false],
    ['no_post_reference', 'لا يتوفر مرجع صالح لهذا المنشور على لينكدإن.', 'A readable LinkedIn reference is unavailable for this post.', false],
    ['not_in_house', 'لم يُرسل عبر مسار لينكدإن المباشر', 'was not sent through the direct LinkedIn connection', false],
    ['reconnect', 'أعد ربط صفحة لينكدإن', 'Reconnect the LinkedIn Page', false],
    ['unclear', 'أعد المحاولة', 'Could not load comments from LinkedIn. Try again.', true],
    ['bad_request', 'أغلق التعليقات وافتحها', 'Close the comments and open them again from Results.', false],
  ])('localizes %s without showing server text and controls retry', async (reason, ar, en, retryable) => {
    for (const arabic of [true, false]) {
      language(arabic);
      const tree = await renderPanel(async () => { throw Object.assign(new Error('SERVER ENGLISH DETAIL'), { reason }); });
      const all = JSON.stringify(tree.toJSON());
      expect(all).toContain(arabic ? ar : en);
      expect(all).toContain(privacy[arabic ? 0 : 1]);
      expect(all).not.toContain('SERVER ENGLISH DETAIL');
      expect(retryButtons(tree, arabic ? 'أعد المحاولة' : 'Try again')).toHaveLength(retryable ? 1 : 0);
    }
  });

  it('offers Connections for reconnect only with page access, otherwise the existing holder wording', async () => {
    language(false);
    const allowed = await renderPanel(async () => { throw Object.assign(new Error('hidden'), { reason: 'reconnect' }); });
    expect(allowed.root.findByProps({ href: '/m/connections' })).toBeTruthy();
    expect(JSON.stringify(allowed.toJSON())).not.toContain('Someone with permission to manage Connections links it.');
    state.connections = false;
    const denied = await renderPanel(async () => { throw Object.assign(new Error('hidden'), { reason: 'reconnect' }); });
    expect(denied.root.findAllByProps({ href: '/m/connections' })).toHaveLength(0);
    expect(JSON.stringify(denied.toJSON())).toContain('Someone with permission to manage Connections links it.');
    expect(retryButtons(denied, 'Try again')).toHaveLength(0);
  });

  it('uses localized generic text for a network failure and focuses the heading after retry settles', async () => {
    const load = vi.fn()
      .mockRejectedValueOnce(new Error('SERVER NETWORK DETAIL'))
      .mockResolvedValueOnce({ ...empty, comments: [{ id: '1', text: 'Recovered comment', createdAt: null, from: 'member', hasImage: false, replies: 0 }] });
    language(false);
    const tree = await renderPanel(load);
    expect(JSON.stringify(tree.toJSON())).toContain('Could not load the comments. Check your connection and try again.');
    expect(JSON.stringify(tree.toJSON())).not.toContain('SERVER NETWORK DETAIL');
    expect(state.focus).not.toHaveBeenCalled();
    await act(async () => { retryButtons(tree, 'Try again')[0]!.props.onClick(); });
    expect(load).toHaveBeenCalledTimes(2);
    expect(state.focus).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(tree.toJSON())).toContain('Recovered comment');
    expect(JSON.stringify(tree.toJSON())).toContain(privacy[1]);
  });

  it('renders safe fields, another author, Latin digits, and the Arabic count sentence', async () => {
    const view = {
      comments: [
        { id: '1', text: `<img src=x onerror=alert(1)> https://example.com/${'x'.repeat(500)}\nsecond line`, createdAt: '2023-08-31T11:31:15.980Z', from: 'member', hasImage: true, replies: 1200, actor: 'urn:li:person:private', memberName: 'Private Member Name' },
        { id: '2', text: 'Page reply', createdAt: null, from: 'own_page', hasImage: false, replies: 0 },
        { id: '3', text: 'Another Page', createdAt: null, from: 'other_page', hasImage: false, replies: 0 },
        { id: '4', text: 'Unknown author', createdAt: null, from: 'other', hasImage: false, replies: 0 },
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
    expect(all).toContain('كاتب آخر');
    expect(all).toContain('ردود: 1,200');
    expect(all).toContain('2023');
    expect(all).not.toMatch(/[٠-٩]/);
    expect(all).not.toContain('أحدث');
    expect(all).toContain('يحتوي على صورة، افتحه على لينكدإن');
    expect(all).toContain(privacy[0]);
    expect(all).toContain('second line');
    expect(all).not.toContain('Private Member Name');
    expect(all).not.toContain('urn:li:');
    expect(tree.root.findAll(node => node.type === 'img')).toHaveLength(0);
    expect(tree.root.findByProps({ href: 'https://www.linkedin.com/posts/synthetic' }).props.target).toBe('_blank');
    const count = tree.root.findByProps({ className: 'app-notice linkedin-comments__count' });
    expect(textOf(count)).toBe('يعرض 4 من 1,201 تعليق. افتح المنشور على لينكدإن لرؤيتها كلها.');
    expect(count.findAllByType('bdi').map(textOf)).toEqual(['4', '1,201']);
    expect(tree.root.findAllByProps({ className: 'linkedin-comments__text' })).toHaveLength(4);
  });

  it('uses the English author labels, Your Page fallback, count sentence, and privacy footer', async () => {
    language(false);
    const tree = await renderPanel(async () => ({
      comments: [{ id: '1', text: 'Own Page', createdAt: null, from: 'own_page', hasImage: false, replies: 0 }],
      total: 2, ownPageName: null, external_url: null,
    }));
    const all = JSON.stringify(tree.toJSON());
    expect(all).toContain('Your Page');
    expect(all).toContain(privacy[1]);
    expect(all).not.toContain('newest');
    expect(textOf(tree.root.findByProps({ className: 'app-notice linkedin-comments__count' }))).toBe('Showing 1 of 2 comments. Open the post on LinkedIn to see all of them.');
    language(true);
    const arabic = await renderPanel(async () => ({
      comments: [{ id: '1', text: 'عضو', createdAt: null, from: 'member', hasImage: false, replies: 0 }],
      total: 2, ownPageName: null, external_url: null,
    }));
    expect(textOf(arabic.root.findByProps({ className: 'app-notice linkedin-comments__count' }))).toBe('يعرض 1 من 2 تعليقين. افتح المنشور على لينكدإن لرؤيتها كلها.');
  });

  it.each([
    [1, 'تعليق'], [2, 'تعليقين'], [3, 'تعليقات'], [10, 'تعليقات'], [11, 'تعليقاً'], [99, 'تعليقاً'],
    [100, 'تعليق'], [101, 'تعليق'], [102, 'تعليق'], [103, 'تعليقات'], [110, 'تعليقات'],
    [111, 'تعليقاً'], [150, 'تعليقاً'], [200, 'تعليق'], [1000, 'تعليق'],
  ])('uses the Arabic counted noun for %s', (count, noun) => {
    expect(arabicCommentNoun(count)).toBe(noun);
  });

  it('scopes readable panel typography, wrapping, full-width mobile cells, and the 44px phone button', () => {
    const css = readFileSync(new URL('./publishRoutes.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.linkedin-comments\s*\{[^}]*white-space:\s*normal;[^}]*font-size:\s*14px/s);
    expect(css).toMatch(/\.linkedin-comments__title\s*\{[^}]*font-size:\s*17px;[^}]*font-weight:\s*700/s);
    expect(css).toMatch(/\.linkedin-comments__text\s*\{[^}]*font-size:\s*16px;[^}]*overflow-wrap:\s*anywhere/s);
    expect(css).toMatch(/\.linkedin-comments-cell[^}]*min-width:\s*0;[^}]*max-width:\s*100%;[^}]*overflow-wrap:\s*anywhere/s);
    expect(css).toMatch(/@media\s*\(max-width:\s*700px\)[\s\S]*\.linkedin-comments-button\s*\{[^}]*min-height:\s*44px;[^}]*border:/);
    expect(css).toMatch(/\.pa-table td:last-child\.linkedin-comments-cell[\s\S]*display:\s*block/);
  });
});

describe('Social results LinkedIn comments gate', () => {
  it.each(['cards', 'list'] as const)('keeps exactly the same %s markup with the switch off or permission missing', async view => {
    state.can = true;
    language(false, false);
    const off = await renderResults(api, view);
    // Generated ids differ between any two renders.
    const markup = (tree: ReactTestRenderer) => JSON.stringify(tree.toJSON()).replace(/:r[0-9a-z]+:/g, ":id:");
    const offRow = markup(off);
    state.can = false;
    language(false, true);
    const denied = await renderResults(api, view);
    const deniedRow = markup(denied);
    expect(deniedRow).toBe(offRow);
    for (const tree of [off, denied]) {
      expect(retryButtons(tree, 'Show comments')).toHaveLength(0);
      expect(tree.root.findAll(node => node.props['aria-controls']?.startsWith('linkedin-comments-'))).toHaveLength(0);
    }
  });

  it('opens the accessible live panel only when permission and route are on', async () => {
    language(false, true);
    const tree = await renderResults();
    const button = retryButtons(tree, 'Show comments')[0]!;
    expect(button.props.className).toContain('linkedin-comments-button');
    expect(button.props['aria-expanded']).toBe(false);
    expect(button.props['aria-controls']).toBe(`linkedin-comments-${publicationId}`);
    expect(button.findByType('svg').props['aria-hidden']).toBe('true');
    await act(async () => { button.props.onClick(); });
    expect(state.load).toHaveBeenCalledWith(publicationId);
    expect(tree.root.findByProps({ id: `linkedin-comments-${publicationId}` })).toBeTruthy();
    expect(tree.root.findByProps({ className: 'linkedin-comments-cell' }).props.colSpan).toBe(11);
    expect(button.props['aria-expanded']).toBe(true);
    expect(JSON.stringify(tree.toJSON())).toContain('No comments on this post yet.');
  });

  it('opens the same panel from the post\'s card', async () => {
    language(false, true);
    const tree = await renderResults(api, 'cards');
    const button = retryButtons(tree, 'Show comments')[0]!;
    expect(button.props['aria-expanded']).toBe(false);
    await act(async () => { button.props.onClick(); });
    expect(state.load).toHaveBeenCalledWith(publicationId);
    expect(tree.root.findByProps({ id: button.props['aria-controls'] })).toBeTruthy();
    expect(button.props['aria-expanded']).toBe(true);
    expect(tree.root.findAllByType('table')).toHaveLength(0);
  });

  it('spans the comments panel over the table without the Clicks column while Facebook post results are off', async () => {
    language(false, true);
    const tree = await renderResults({ ...api, capability: async () => ({ enabled: true, facebook: false }) });
    expect(tree.root.findAll(node => node.type === 'th')).toHaveLength(10);
    await act(async () => { retryButtons(tree, 'Show comments')[0]!.props.onClick(); });
    expect(tree.root.findByProps({ className: 'linkedin-comments-cell' }).props.colSpan).toBe(10);
  });
});
