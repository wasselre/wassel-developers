import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import type { MetaRefreshResult } from '@/lib/marketingOS/instagram';

const studio = vi.hoisted(() => ({ value: {} as Record<string, unknown>, data: undefined as unknown, canOpenConnections: true, permissionKeys: [] as string[], narrow: false }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => studio.narrow }));
vi.mock('@/hooks/usePermission', () => ({ useCanAccessPage: () => studio.canOpenConnections }));
vi.mock('../StudioWorkspace', async importOriginal => ({
  ...await importOriginal<typeof import('../StudioWorkspace')>(),
  useStudio: () => studio.value,
  ErrorNotice: ({ error }: { error: string | null }) => error ? <div role="alert">{error}</div> : null,
  StudioEmpty: () => null,
}));
vi.mock('../workspace/context', () => ({ useOptionalWorkspace: () => ({}) }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/access/useAccess', () => ({
  useHas: (_kind: string, key: string) => { studio.permissionKeys.push(key); return key === 'performance.view'; },
}));

import { HelpButton } from '@/components/ui/standard/HelpButton';
import { useAppStore } from '@/stores/appStore';
import { cardPosts, postFiles } from './PostResultCards';
import { combinedRefreshNote, metaReadErrorText, resultPostCount, SocialResults, type ResultPost, type SocialResultsApi } from './SocialPage';

const measuredAt = '2026-11-01T09:00:00Z';
const publishedAt = '2026-11-15T09:00:00Z';
const summary: MetaRefreshResult = { outcome: 'ok', checked: 18, updated: 8, noData: 0, errors: 0, stopped: false };

function post(patch: Partial<ResultPost> = {}): ResultPost {
  return {
    publication_id: '00000000-0000-4000-8000-000000000002', content_id: '00000000-0000-4000-8000-000000000010',
    title: 'Synthetic post', platform: 'instagram', placement: 'instagram_feed', published_at: publishedAt,
    external_url: null, views: 12400, engagement: 830, likes: 610, comments: 44, saves: 21,
    reach: 10200, shares: 35, clicks: 73, measured_at: measuredAt, source: 'meta',
    read_state: 'ok', read_error: null, read_at: measuredAt, meta_in_house: true, ...patch,
  };
}

function fixture(patch: Partial<ResultPost> = {}): SocialResultsApi {
  return {
    load: vi.fn(async () => ({ posts: [post(patch)] })),
    refresh: vi.fn(async () => ({ checked: 18, updated: 4 })),
    capability: vi.fn(async () => ({ enabled: true, facebook: true })),
    refreshMeta: vi.fn(async () => summary),
  };
}

/** Which view the page opens on: every promise about the numbers holds in both. */
let view: 'cards' | 'list' = 'cards';

async function render(ar: boolean, api = fixture()) {
  useAppStore.setState({ language: ar ? 'ar' : 'en' });
  studio.value = { ar, data: studio.data, text: (a: string, e: string) => ar ? a : e, href: (to: string) => to, instagram: {}, reload: vi.fn() };
  let tree: ReactTestRenderer;
  await act(async () => { tree = create(<MemoryRouter initialEntries={[view === 'list' ? '/m/social/results?view=list' : '/m/social/results']}><SocialResults api={api} /></MemoryRouter>); });
  return tree!;
}

function textContent(node: ReactTestInstance): string {
  return node.children.map(child => typeof child === 'string' ? child : textContent(child)).join('');
}
function text(tree: ReactTestRenderer): string { return textContent(tree.root); }
function rendered(tree: ReactTestRenderer): string { return JSON.stringify(tree.toJSON()); }
function button(tree: ReactTestRenderer, label: string): ReactTestInstance {
  return tree.root.findAllByType('button').find(item => textContent(item).includes(label))!;
}
async function click(tree: ReactTestRenderer, label: string) {
  await act(async () => { button(tree, label).props.onClick(); await Promise.resolve(); await Promise.resolve(); });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.setSystemTime(new Date('2026-11-16T09:30:00Z'));
  studio.canOpenConnections = true;
  studio.permissionKeys = [];
  studio.data = undefined;
  studio.narrow = false;
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe.each(['cards', 'list'] as const)('Social › Meta post results, as %s', shown => {
  beforeEach(() => { view = shown; });

  it('uses one busy action for both providers, without a separate Meta banner or permission', async () => {
    let settle!: (value: MetaRefreshResult) => void;
    const api = fixture();
    api.refreshMeta = vi.fn(() => new Promise<MetaRefreshResult>(resolve => { settle = resolve; }));
    const tree = await render(true, api);
    await act(async () => { button(tree, 'تحديث الأرقام').props.onClick(); await Promise.resolve(); });
    expect(button(tree, 'تحديث الأرقام').props['aria-busy']).toBe(true);
    await act(async () => { button(tree, 'تحديث الأرقام').props.onClick({ preventDefault() {} }); await Promise.resolve(); });
    expect(text(tree)).not.toContain('جارٍ قراءة الأرقام من ميتا');
    expect(tree.root.findAllByType('button').filter(item => textContent(item).includes('تحديث'))).toHaveLength(1);
    expect([...new Set(studio.permissionKeys)].every(key => ['performance.view', 'performance.comments'].includes(key) && !key.includes('meta'))).toBe(true);
    await act(async () => { settle(summary); await Promise.resolve(); await Promise.resolve(); });
    expect(api.refresh).toHaveBeenCalledOnce();
    expect(api.refreshMeta).toHaveBeenCalledOnce();
  });

  it('combines provider update totals in one Arabic sentence', async () => {
    const api = fixture();
    const tree = await render(true, api);
    await click(tree, 'تحديث الأرقام');
    expect(text(tree)).toContain('حُدّثت أرقام 12 منشوراً (ميتا 8، النشر التلقائي 4).');
    expect(text(tree)).not.toContain('12 من 18');
    const note = tree.root.find(n => n.props.role === 'status' && textContent(n).includes('حُدّثت أرقام'));
    expect(note.findAllByType('bdi').map(textContent)).toEqual(['12', '8', '4']);
    expect(api.load).toHaveBeenCalledTimes(2);
  });

  it.each([
    [1, 'منشور واحد'], [2, 'منشورين'], [3, '3 منشورات'], [10, '10 منشورات'], [11, '11 منشوراً'], [18, '18 منشوراً'],
  ])('uses Arabic post agreement for %i', (count, expected) => {
    expect(resultPostCount(count, true)).toBe(expected);
  });

  it.each([
    [1, 'حُدّثت أرقام منشور واحد.'], [2, 'حُدّثت أرقام منشورين.'], [3, 'حُدّثت أرقام 3 منشورات.'],
    [10, 'حُدّثت أرقام 10 منشورات.'], [11, 'حُدّثت أرقام 11 منشوراً.'],
  ])('writes one complete Arabic refresh sentence for %i', (count, expected) => {
    expect(combinedRefreshNote(null, { ...summary, updated: count }, true)).toBe(expected);
  });

  it('uses English singular and plural and names both sources only when both ran', () => {
    expect(resultPostCount(1, false)).toBe('1 post');
    expect(resultPostCount(2, false)).toBe('2 posts');
    expect(combinedRefreshNote({ checked: 18, updated: 4 }, summary, false)).toBe('Updated 12 posts (Meta 8, automatic publishing 4).');
    expect(combinedRefreshNote(null, { ...summary, updated: 1 }, false)).toBe('Updated 1 post.');
    expect(combinedRefreshNote(null, summary, false)).toBe('Updated 8 posts.');
    expect(combinedRefreshNote({ checked: 18, updated: 4 }, null, false)).toBe('Updated 4 posts.');
  });

  it('quietly skips the automatic-publishing 409 when Meta ran', async () => {
    const api = fixture();
    api.refresh = vi.fn(async () => { throw Object.assign(new Error("Connect this company's publishing team first."), { status: 409 }); });
    const tree = await render(false, api);
    await click(tree, 'Update numbers');
    expect(text(tree)).toContain('Updated 8 posts.');
    expect(text(tree)).not.toContain("Connect this company's publishing team first");
    expect(text(tree)).not.toContain('Connect your publishing accounts first');
    expect(tree.root.findAll(n => n.props.role === 'alert')).toHaveLength(0);
  });

  it('directs an automatic-publishing 409 to Connections without retry when Meta was disabled', async () => {
    const api = fixture();
    api.refresh = vi.fn(async () => { throw Object.assign(new Error('raw provider response'), { status: 409 }); });
    api.refreshMeta = vi.fn(async () => ({ ...summary, outcome: 'disabled' }));
    const tree = await render(false, api);
    await click(tree, 'Update numbers');
    expect(text(tree)).toContain('Connect your publishing accounts first in Connected accounts.');
    expect(textContent(tree.root.findAllByType('a').find(item => item.props.href === '/m/connections')!)).toBe('Connected accounts');
    expect(text(tree)).not.toContain('raw provider response');
    expect(text(tree)).not.toContain('The numbers could not be updated. Try again.');
    expect(tree.root.findAllByType('button').some(item => textContent(item).includes('Try again'))).toBe(false);
  });

  it('directs an automatic-publishing 409 to Connections without retry when Meta is off', async () => {
    const api = fixture();
    api.capability = vi.fn(async () => ({ enabled: false }));
    api.refresh = vi.fn(async () => { throw Object.assign(new Error('raw provider response'), { status: 409 }); });
    const tree = await render(true, api);
    await click(tree, 'تحديث الأرقام');
    expect(api.refreshMeta).not.toHaveBeenCalled();
    expect(text(tree)).toContain('اربط حسابات النشر أولاً من الحسابات المتصلة.');
    expect(textContent(tree.root.findAllByType('a').find(item => item.props.href === '/m/connections')!)).toBe('الحسابات المتصلة');
    expect(tree.root.findAllByType('button').some(item => textContent(item).includes('إعادة المحاولة'))).toBe(false);
  });

  it('uses the Connections holder for an automatic-publishing 409 without page access', async () => {
    studio.canOpenConnections = false;
    const api = fixture();
    api.capability = vi.fn(async () => ({ enabled: false }));
    api.refresh = vi.fn(async () => { throw Object.assign(new Error('raw provider response'), { status: 409 }); });
    const tree = await render(false, api);
    await click(tree, 'Update numbers');
    expect(text(tree)).toContain('Connect your publishing accounts first in Connected accounts.');
    expect(text(tree)).toContain('Someone with permission to manage Connections links it.');
    expect(tree.root.findAllByType('a').some(item => item.props.href === '/m/connections')).toBe(false);
    expect(tree.root.findAllByType('button').some(item => textContent(item).includes('Try again'))).toBe(false);
  });

  it('keeps a rejected Meta refresh generic and retryable', async () => {
    const api = fixture();
    api.refreshMeta = vi.fn(async () => { throw new Error('raw Meta response'); });
    const tree = await render(false, api);
    await click(tree, 'Update numbers');
    expect(text(tree)).toContain('The numbers could not be updated. Try again.');
    expect(text(tree)).not.toContain('Connect your publishing accounts first');
    expect(text(tree)).not.toContain('raw Meta response');
    expect(button(tree, 'Try again')).toBeDefined();
  });

  it('keeps the off-state screen and uses one automatic-publishing sentence', async () => {
    const api = fixture({ read_state: 'no_data', read_at: measuredAt });
    api.capability = vi.fn(async () => ({ enabled: false }));
    const tree = await render(false, api);
    for (const absent of ['Comments', 'Saves', 'Reach', 'Shares', 'Clicks', 'Numbers as of', 'Last Meta read', '48 hours']) {
      expect(text(tree)).not.toContain(absent);
    }
    await click(tree, 'Update numbers');
    expect(api.refreshMeta).not.toHaveBeenCalled();
    expect(text(tree)).toContain('Updated 4 posts.');
    expect(text(tree)).not.toContain('Meta 8');
  });

  it('keeps every Meta column visible with null data and formats numbers with Latin digits', async () => {
    const tree = await render(true, fixture({ reach: null, shares: null, clicks: null }));
    for (const label of ['التعليقات', 'الحفظ', 'الوصول', 'المشاركات', 'النقرات']) expect(text(tree)).toContain(label);
    expect(text(tree)).toContain('12,400');
    expect(text(tree)).not.toContain('١٢٬٤٠٠');
  });

  it('uses the shared Arabic Riyadh date and names automatic publishing, never the provider package', async () => {
    const tree = await render(true, fixture({ source: 'api' }));
    expect(text(tree)).toContain('الأحد 1 نوفمبر · 12:00 م');
    expect(text(tree)).toContain('النشر التلقائي');
    expect(text(tree)).not.toContain('Nov');
    expect(rendered(tree).toLowerCase()).not.toContain('bundle');
  });

  it('uses the shared yesterday and time wording', async () => {
    const tree = await render(true, fixture({ measured_at: '2026-11-15T18:12:00Z' }));
    expect(text(tree)).toContain('أمس 9:12 م');
  });

  it.each([
    ['expired', '190', 'انتهى ربط حساب ميتا. أعد ربطه.'],
    ['permission', '200', 'ميتا لا تسمح بقراءة نتائج هذا المنشور: صلاحية الإحصاءات غير ممنوحة'],
    ['rate_limit', '17', 'ميتا طلبت التمهّل، أعد المحاولة بعد قليل'],
    ['unavailable', '2500', 'تعذّرت قراءة الأرقام من ميتا'],
  ] as const)('shows a safe per-row %s state without an alert or visible provider code', async (kind, code, message) => {
    const tree = await render(true, fixture({ read_state: 'error', read_error: { kind, code, message: 'synthetic provider error' } }));
    expect(text(tree)).toContain(message);
    expect(text(tree)).not.toContain(`رمز ميتا ${code}`);
    expect(text(tree)).not.toContain(`Meta code ${code}`);
    expect(text(tree)).not.toContain('synthetic provider error');
    expect(tree.root.findAll(n => n.props.role === 'alert')).toHaveLength(0);
    expect(rendered(tree)).toContain(`رمز ميتا ${code}`);
  });

  it.each(['expired', 'permission'] as const)('links the %s row to Connections in both languages', async kind => {
    for (const ar of [true, false]) {
      const tree = await render(ar, fixture({ read_state: 'error', read_error: { kind, code: '190', message: 'hidden' } }));
      const link = tree.root.findAllByType('a').find(item => item.props.href === '/m/connections')!;
      expect(textContent(link)).toBe(ar ? 'الحسابات المتصلة' : 'Connections');
    }
  });

  it('uses the Connections holder when the person cannot open that page', async () => {
    studio.canOpenConnections = false;
    const tree = await render(false, fixture({ read_state: 'error', read_error: { kind: 'expired', code: '190', message: 'hidden' } }));
    expect(text(tree)).toContain('Someone with permission to manage Connections links it.');
    expect(tree.root.findAllByType('a').some(item => item.props.href === '/m/connections')).toBe(false);
  });

  it('treats too few Story viewers as muted text, not a danger alert', async () => {
    const tree = await render(false, fixture({ read_state: 'error', read_error: { kind: 'story_viewers', code: '10', message: 'hidden' } }));
    expect(text(tree)).toContain("There are too few viewers for Meta to show this Story's numbers.");
    const row = tree.root.find(n => n.type === 'div' && n.props.className === 'app-muted' && textContent(n).includes('too few viewers'));
    expect(row.props.role).toBeUndefined();
    expect(tree.root.findAll(n => n.props.role === 'alert')).toHaveLength(0);
  });

  it.each([true, false])('shows the no-data delay only with Meta enabled in Arabic=%s', async ar => {
    const tree = await render(ar, fixture({
      views: null, engagement: null, likes: null, comments: null, saves: null, reach: null, shares: null, clicks: null,
      measured_at: null, source: null, read_state: 'no_data', read_at: measuredAt,
    }));
    expect(text(tree)).toContain(ar ? 'لا أرقام بعد؛ قد تتأخر ميتا حتى 48 ساعة' : 'No numbers yet; Meta can take up to 48 hours.');
    expect(text(tree)).not.toContain('>0<');
  });

  it('keeps one run-level alert for a rate stop and reloads stored row state', async () => {
    const api = fixture({ read_state: 'error', read_error: { kind: 'rate_limit', code: '80001', message: 'hidden' } });
    api.refreshMeta = vi.fn(async () => ({ ...summary, errors: 1, stopped: true, error: { kind: 'rate_limit', code: '80001', message: 'hidden' } }));
    const tree = await render(false, api);
    await click(tree, 'Update numbers');
    const alerts = tree.root.findAll(n => n.props.role === 'alert');
    expect(alerts).toHaveLength(1);
    expect(textContent(alerts[0]!)).toContain('Meta asked us to slow down. Try again shortly.');
    expect(text(tree)).not.toContain('80001');
    expect(api.load).toHaveBeenCalledTimes(2);
  });

  it('maps a load exception to plain language and retries the load', async () => {
    const api = fixture();
    api.load = vi.fn().mockRejectedValueOnce(new Error('raw database details')).mockResolvedValueOnce({ posts: [post()] });
    const tree = await render(false, api);
    expect(text(tree)).toContain('The results could not be loaded. Try again.');
    expect(text(tree)).not.toContain('raw database details');
    await click(tree, 'Try again');
    expect(api.load).toHaveBeenCalledTimes(2);
    expect(text(tree)).toContain('Synthetic post');
    expect(tree.root.findAll(n => n.props.role === 'alert')).toHaveLength(0);
  });

  it('maps a refresh exception to plain language and retries the refresh', async () => {
    const api = fixture();
    api.capability = vi.fn(async () => ({ enabled: false }));
    api.refresh = vi.fn().mockRejectedValueOnce(new Error('raw network details')).mockResolvedValueOnce({ checked: 2, updated: 1 });
    const tree = await render(false, api);
    await click(tree, 'Update numbers');
    expect(text(tree)).toContain('The numbers could not be updated. Try again.');
    expect(text(tree)).not.toContain('raw network details');
    await click(tree, 'Try again');
    expect(api.refresh).toHaveBeenCalledTimes(2);
    expect(text(tree)).toContain('Updated 1 post.');
  });

  it('gives every error kind a natural English twin without provider codes', () => {
    for (const kind of ['expired', 'permission', 'rate_limit', 'story_viewers', 'unavailable'] as const) {
      const message = metaReadErrorText({ kind, code: '2500', message: 'synthetic' }, false);
      expect(message.length).toBeGreaterThan(20);
      expect(message).not.toMatch(/[؀-ۿ]/);
      expect(message).not.toContain('2500');
    }
  });
});

describe('Social › Meta post results, the list\'s columns', () => {
  beforeEach(() => { view = 'list'; });

  it('labels Facebook likes in the header and explains why Page-post engagement is a dash', async () => {
    const tree = await render(false, fixture({ platform: 'facebook', engagement: null }));
    expect(tree.root.find(n => n.type === 'th' && textContent(n) === 'Likes / reactions')).toBeDefined();
    expect(tree.root.find(n => n.type === 'td' && n.props['data-label'] === 'Likes / reactions').children).toEqual(['610']);
    expect(tree.root.find(n => n.type === 'td' && n.props['data-label'] === 'Engagement').children).toEqual(['—']);
    expect(text(tree)).toContain('Meta provides no single engagement number');
    const arabic = await render(true, fixture({ platform: 'facebook', engagement: null }));
    expect(arabic.root.find(n => n.type === 'th' && textContent(n) === 'الإعجابات والتفاعلات')).toBeDefined();
    expect(arabic.root.findAll(n => n.type === 'td' && n.props['data-label'] === 'الإعجابات والتفاعلات')).toHaveLength(1);
  });

  it.each([{ enabled: true, facebook: false }, { enabled: true }])('promises no Facebook numbers while Facebook post results are off (%o)', async capability => {
    const facebookRead = post({
      publication_id: '00000000-0000-4000-8000-000000000034', platform: 'facebook', placement: 'facebook_feed',
      views: null, engagement: null, likes: null, comments: null, saves: null, reach: null, shares: null, clicks: null,
      measured_at: null, source: null, read_state: 'ok', read_at: measuredAt,
    });
    const api = fixture();
    api.capability = vi.fn(async () => capability);
    api.load = vi.fn(async () => ({ posts: [
      post({
        publication_id: '00000000-0000-4000-8000-000000000031', platform: 'facebook', placement: 'facebook_feed',
        views: null, engagement: null, likes: null, comments: null, saves: null, reach: null, shares: null, clicks: null,
        measured_at: null, source: null, read_state: 'no_data', read_at: measuredAt,
      }),
      post({ publication_id: '00000000-0000-4000-8000-000000000032', platform: 'facebook', measured_at: null, read_state: 'error', read_error: { kind: 'permission', code: '10', message: 'hidden' } }),
      post({ publication_id: '00000000-0000-4000-8000-000000000033', platform: 'instagram', measured_at: null, read_state: 'no_data', read_at: measuredAt, views: null }),
      facebookRead,
    ] }));
    const tree = await render(false, api);
    for (const absent of ['Clicks', 'Likes / reactions', 'Meta provides no single engagement number', 'insights permission']) {
      expect(text(tree)).not.toContain(absent);
    }
    // Instagram keeps its own Meta columns and its no-data note; only the Instagram row carries it.
    for (const label of ['Comments', 'Saves', 'Reach', 'Shares']) expect(tree.root.findAll(n => n.type === 'th' && textContent(n) === label)).toHaveLength(1);
    expect(tree.root.findAll(n => n.type === 'div' && textContent(n) === 'No numbers yet; Meta can take up to 48 hours.')).toHaveLength(1);
    expect(tree.root.findAll(n => n.type === 'td' && n.props['data-label'] === 'Clicks')).toHaveLength(0);
    expect(tree.root.findAll(n => n.type === 'td' && n.props['data-label'] === 'Likes')).toHaveLength(4);
    // "Last Meta read" stays on the Instagram row only, never on a Facebook row.
    expect(tree.root.findAll(n => n.type === 'div' && textContent(n).startsWith('Last Meta read'))).toHaveLength(1);

    const arabic = await render(true, api);
    for (const absent of ['النقرات', 'الإعجابات والتفاعلات', 'ميتا لا توفر رقماً واحداً للتفاعل', 'صلاحية الإحصاءات']) {
      expect(text(arabic)).not.toContain(absent);
    }
    expect(arabic.root.findAll(n => n.type === 'div' && textContent(n) === 'لا أرقام بعد؛ قد تتأخر ميتا حتى 48 ساعة')).toHaveLength(1);
    expect(arabic.root.findAll(n => n.type === 'div' && textContent(n).startsWith('آخر قراءة من ميتا'))).toHaveLength(1);
  });

  it('keeps an Instagram row labelled Likes beside a Facebook reactions header', async () => {
    const api = fixture();
    api.load = vi.fn(async () => ({ posts: [
      post({ publication_id: '00000000-0000-4000-8000-000000000021', platform: 'facebook' }),
      post({ publication_id: '00000000-0000-4000-8000-000000000022', platform: 'instagram' }),
    ] }));
    const tree = await render(false, api);
    expect(tree.root.findAll(n => n.type === 'th' && textContent(n) === 'Likes / reactions')).toHaveLength(1);
    expect(tree.root.findAll(n => n.type === 'td' && n.props['data-label'] === 'Likes / reactions')).toHaveLength(1);
    expect(tree.root.findAll(n => n.type === 'td' && n.props['data-label'] === 'Likes')).toHaveLength(1);
  });
});

describe('Social › Meta post results, the cards', () => {
  beforeEach(() => { view = 'cards'; });
  const many = (count: number, patch: (index: number) => Partial<ResultPost> = () => ({})) => Array.from({ length: count }, (_, index) => post({
    publication_id: `post-${index}`, content_id: `content-${index}`, title: `Post ${index}`, published_at: new Date(Date.parse(publishedAt) - index * 86_400_000).toISOString(), ...patch(index),
  }));
  const listOf = (posts: ResultPost[]) => ({ ...fixture(), load: vi.fn(async () => ({ posts })) });
  const cards = (tree: ReactTestRenderer) => tree.root.findAll(n => n.type === 'li' && n.props.className === 'post-card');
  const choose = (card: ReactTestInstance) => card.find(n => n.type === 'button' && n.props.className === 'post-card__choose');
  const metrics = (card: ReactTestInstance) => Object.fromEntries(card.findAll(n => n.type === 'div' && n.props['data-metric'] !== undefined).map(n => [textContent(n.findByType('dt')), textContent(n.findByType('dd'))]));

  it.each([
    [false, ['Views', 'Engagement', 'Likes', 'Comments', 'Saves', 'Reach', 'Shares'], 'Instagram', 'Meta'],
    [true, ['المشاهدات', 'التفاعل', 'الإعجابات', 'التعليقات', 'الحفظ', 'الوصول', 'المشاركات'], 'إنستغرام', 'ميتا'],
  ] as const)('shows an Instagram post whole on its card, every number with its word (Arabic=%s)', async (ar, words, platform, source) => {
    const tree = await render(ar, fixture({ external_url: 'https://example.com/p/1', saves: null }));
    const card = cards(tree)[0]!;
    const values = metrics(card);
    expect(words.map(word => values[word])).toEqual(['12,400', '830', '610', '44', '—', '10,200', '35']);
    expect(textContent(card)).toContain(platform);
    expect(textContent(card)).toContain(source);
    const link = card.find(n => n.type === 'a' && n.props.href === 'https://example.com/p/1');
    expect(textContent(link)).toContain('Synthetic post');
    expect(link.props.target).toBe('_blank');
    expect(tree.root.findAllByType('table')).toHaveLength(0);
  });

  it('keeps Facebook\'s own words on its card, with the explanation behind ⓘ', async () => {
    const tree = await render(false, fixture({ platform: 'facebook', placement: 'facebook_feed', engagement: null }));
    expect(metrics(cards(tree)[0]!)).toMatchObject({ 'Likes / reactions': '610', Engagement: '—', Clicks: '73' });
    const help = cards(tree)[0]!.findByType(HelpButton);
    expect(help.findByType('button').props['aria-label']).toBe('About Engagement on Facebook');
    expect((help.props.children as { props: { children: string } }).props.children).toContain('Meta provides no single engagement number');
    const off = fixture({ platform: 'facebook', engagement: null });
    off.capability = vi.fn(async () => ({ enabled: true, facebook: false }));
    const plain = cards(await render(false, off))[0]!;
    expect(metrics(plain)).toHaveProperty('Likes');
    expect(metrics(plain)).not.toHaveProperty('Clicks');
  });

  it('shows only Views, Engagement and Likes while Meta results are off', async () => {
    const api = fixture();
    api.capability = vi.fn(async () => ({ enabled: false }));
    expect(Object.keys(metrics(cards(await render(false, api))[0]!))).toEqual(['Views', 'Engagement', 'Likes']);
  });

  it('never puts a link or a button inside another', async () => {
    const tree = await render(false, fixture({ external_url: 'https://example.com/p/1', platform: 'facebook', read_state: 'error', read_error: { kind: 'expired', code: '190', message: 'hidden' } }));
    for (const outer of tree.root.findAll(n => n.type === 'a' || n.type === 'button')) {
      expect(outer.findAll(n => n !== outer && (n.type === 'a' || n.type === 'button'))).toHaveLength(0);
    }
  });

  it('opens on the newest post and shows the pressed one in the phone', async () => {
    const tree = await render(false, listOf(many(3).reverse()));
    const shownTitle = () => tree.root.find(n => n.type === 'figure').props['aria-label'];
    expect(cards(tree).map(card => choose(card).props['aria-pressed'])).toEqual([true, false, false]);
    expect(shownTitle()).toBe('Post preview: Post 0');
    await act(async () => { choose(cards(tree)[2]!).props.onClick(); });
    expect(shownTitle()).toBe('Post preview: Post 2');
    expect(cards(tree).map(card => choose(card).props['aria-pressed'])).toEqual([false, false, true]);
  });

  it('dates the drawn post, and says nothing about likes the app does not know', async () => {
    const drawn = (tree: ReactTestRenderer) => textContent(tree.root.find(n => n.type === 'figure'));
    const unknown = drawn(await render(false, fixture({ likes: null, comments: null })));
    expect(unknown).toContain('Sunday 15 November');
    for (const absent of ['Just now', 'Be the first', 'like this', '0 likes']) expect(unknown).not.toContain(absent);
    expect(drawn(await render(false))).toContain('610 likes');
    const arabic = drawn(await render(true, fixture({ likes: null })));
    expect(arabic).toContain('الأحد 15 نوفمبر');
    for (const absent of ['الآن', 'كن أول من']) expect(arabic).not.toContain(absent);
    // Only a number the platform really gave as 0 may say so.
    expect(drawn(await render(false, fixture({ likes: 0 })))).toContain('Be the first to like this');
  });

  it('opens the preview on demand on a phone, not beside the cards', async () => {
    studio.narrow = true;
    const tree = await render(false);
    expect(tree.root.findAllByType('figure')).toHaveLength(0);
    expect(choose(cards(tree)[0]!).props['aria-haspopup']).toBe('dialog');
  });

  it('shows the newest nine and every older post with a read problem, then the List for all', async () => {
    const failed = { read_state: 'error', read_error: { kind: 'expired', code: '190', message: 'hidden' } } as const;
    const tree = await render(false, listOf(many(13, index => index === 11 ? failed : {})));
    expect(cards(tree)).toHaveLength(10);
    expect(textContent(cards(tree)[9]!)).toContain('Post 11');
    expect(text(tree)).toContain('Showing 10 of 13');
    await click(tree, 'Show all');
    expect(tree.root.findAll(n => n.type === 'td' && n.props.className === 'app-title-cell')).toHaveLength(13);
    await click(tree, 'Cards');
    expect(cards(tree)).toHaveLength(10);
  });

  it('offers no Show all for nine posts or fewer', async () => {
    expect(text(await render(false, listOf(many(9))))).not.toContain('Show all');
    expect(cardPosts(many(9), () => false)).toHaveLength(9);
  });

  it('says there is no picture when the workspace has none, and never draws one', async () => {
    const tree = await render(false);
    expect(textContent(cards(tree)[0]!)).toContain('No picture');
    expect(text(tree)).toContain('The app has no picture for this post');
    expect(tree.root.findAllByType('img')).toHaveLength(0);
  });

  it('takes the pictures from the post\'s own final files, in the shape and order they were approved', () => {
    const asset = (id: string, aspect_ratio: string | null) => ({ id, title: id, kind: 'photo', file_id: `file-${id}`, mime_type: null, size_bytes: null, duration_seconds: null, aspect_ratio });
    const link = (asset_id: string, role = 'final', superseded_at: string | null = null, content_id = 'content') => ({ asset_id, content_id, role, superseded_at });
    const data = {
      assets: [asset('one', '4:5'), asset('two', '4:5'), asset('tall', '9:16'), asset('old', '4:5'), asset('other', '4:5'), asset('raw', '4:5')],
      links: [link('one'), link('two'), link('tall'), link('old', 'final', publishedAt), link('other', 'final', null, 'another'), link('raw', 'reference')],
      content: [{ id: 'content', data: { app_approval: { files: [{ file_id: 'file-two' }, { file_id: 'file-one' }] } } }],
    } as unknown as Parameters<typeof postFiles>[0];
    const ids = (placement: string) => postFiles(data, post({ content_id: 'content', placement })).map(item => item.id);
    expect(ids('instagram_feed')).toEqual(['two', 'one']);
    expect(ids('instagram_story')).toEqual(['tall']);
    expect(postFiles(data, post({ content_id: 'unknown' }))).toEqual([]);
    expect(postFiles(undefined, post())).toEqual([]);
  });
});
