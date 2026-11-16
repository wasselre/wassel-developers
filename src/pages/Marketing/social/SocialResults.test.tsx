import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { MetaRefreshResult } from '@/lib/marketingOS/instagram';

const studio = vi.hoisted(() => ({ value: {} as Record<string, unknown>, canRefresh: true }));
vi.mock('@/hooks/usePermission', () => ({ useCanAccessPage: () => true }));
vi.mock('../StudioWorkspace', () => ({
  useStudio: () => studio.value,
  Status: ({ children }: { children: unknown }) => <span>{children as string}</span>,
  ErrorNotice: ({ error }: { error: string | null }) => error ? <div role="alert">{error}</div> : null,
  StudioEmpty: () => null,
  dateText: () => '16 Nov 2026',
}));
vi.mock('../workspace/context', () => ({ useOptionalWorkspace: () => ({}) }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/access/useAccess', () => ({
  useHas: (_kind: string, key: string) => key === 'performance.view' ? true : studio.canRefresh,
}));

import { metaReadErrorText, SocialResults, type ResultPost, type SocialResultsApi } from './SocialPage';

const measuredAt = '2026-11-16T09:00:00Z';
const publishedAt = '2026-11-15T09:00:00Z';
function post(patch: Partial<ResultPost> = {}): ResultPost {
  return {
    publication_id: '00000000-0000-4000-8000-000000000002', content_id: '00000000-0000-4000-8000-000000000010',
    title: 'Synthetic post', platform: 'instagram', placement: 'instagram_feed', published_at: publishedAt,
    external_url: null, views: 12400, engagement: 830, likes: 610, comments: 44, saves: 21,
    reach: 10200, shares: 35, clicks: null, measured_at: measuredAt, source: 'meta',
    read_state: 'ok', read_error: null, read_at: measuredAt, meta_in_house: true, ...patch,
  };
}
const summary: MetaRefreshResult = { outcome: 'ok', checked: 1, updated: 1, noData: 0, errors: 0, stopped: false };
function fixture(patch: Partial<ResultPost> = {}): SocialResultsApi {
  return {
    load: vi.fn(async () => ({ posts: [post(patch)] })),
    refresh: vi.fn(async () => ({ checked: 1, updated: 1 })),
    capability: vi.fn(async () => ({ enabled: true })),
    refreshMeta: vi.fn(async () => summary),
  };
}

async function render(ar: boolean, api = fixture()) {
  studio.value = { ar, text: (a: string, e: string) => ar ? a : e, href: (to: string) => to, instagram: {}, reload: vi.fn() };
  let tree: ReactTestRenderer;
  await act(async () => { tree = create(<MemoryRouter><SocialResults api={api} /></MemoryRouter>); });
  return tree!;
}
function textContent(node: ReactTestInstance): string {
  return node.children.map(child => typeof child === 'string' ? child : textContent(child)).join('');
}
function button(tree: ReactTestRenderer, label: string): ReactTestInstance {
  return tree.root.findAllByType('button').find(item => textContent(item).includes(label))!;
}
function rendered(tree: ReactTestRenderer): string {
  return JSON.stringify(tree.toJSON());
}

describe('Social › Meta post results', () => {
  it('shows source, Riyadh as-of time and all available numbers with Latin digits in Arabic', async () => {
    const tree = await render(true, fixture({ clicks: 73 }));
    const text = rendered(tree);
    expect(text).toContain('الأرقام حتى');
    expect(text).toContain('16 Nov 2026, 12:00');
    expect(text).toContain('ميتا');
    expect(text).toContain('12,400');
    expect(text).toContain('10,200');
    expect(text).not.toContain('١٢٬٤٠٠');
    for (const label of ['الوصول', 'المشاركات', 'النقرات', 'التعليقات', 'الحفظ']) expect(text).toContain(label);
    expect(tree.root.findAll(n => n.type === 'td' && n.props['data-label'] === 'المشاهدات')).toHaveLength(1);
  });

  it('hides optional columns when no post has that metric and keeps Facebook engagement unknown', async () => {
    const tree = await render(false, fixture({ platform: 'facebook', reach: null, shares: null, clicks: null, engagement: null }));
    const text = rendered(tree);
    for (const label of ['Reach', 'Shares', 'Clicks']) expect(text).not.toContain(label);
    const engagement = tree.root.find(n => n.type === 'td' && n.props['data-label'] === 'Engagement');
    expect(engagement.children).toEqual(['—']);
  });

  it('keeps an earlier bundle snapshot and its timestamp when a later Meta read fails', async () => {
    const tree = await render(false, fixture({
      source: 'api', read_state: 'error', read_error: { kind: 'expired', code: '190', message: 'Expired' },
    }));
    const text = rendered(tree);
    expect(text).toContain('bundle');
    expect(text).toContain('Numbers as of');
    expect(text).toContain('16 Nov 2026, 12:00');
    expect(text).toContain('The Meta account connection has expired. Reconnect it in Connected accounts.');
  });

  it('shows the exact busy status and disables both refresh buttons while reading', async () => {
    let settle!: (value: MetaRefreshResult) => void;
    const api = fixture();
    api.refreshMeta = vi.fn(() => new Promise<MetaRefreshResult>(resolve => { settle = resolve; }));
    const tree = await render(true, api);
    await act(async () => { button(tree, 'تحديث من ميتا').props.onClick(); await Promise.resolve(); });
    expect(rendered(tree)).toContain('جارٍ قراءة الأرقام من ميتا…');
    expect(button(tree, 'تحديث من ميتا').props.disabled).toBe(true);
    expect(button(tree, 'تحديث الأرقام').props.disabled).toBe(true);
    settle(summary);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(api.refreshMeta).toHaveBeenCalledOnce();
  });

  it('hides the Meta button without its permission but leaves bundle refresh alone', async () => {
    studio.canRefresh = false;
    try {
      const tree = await render(false);
      expect(button(tree, 'Update numbers')).toBeDefined();
      expect(tree.root.findAllByType('button').some(item => textContent(item).includes('Update from Meta'))).toBe(false);
    } finally { studio.canRefresh = true; }
  });

  it('hides the Meta button when the server says the capability is off', async () => {
    const api = fixture();
    api.capability = vi.fn(async () => ({ enabled: false }));
    const tree = await render(false, api);
    expect(tree.root.findAllByType('button').some(item => textContent(item).includes('Update from Meta'))).toBe(false);
    expect(api.refreshMeta).not.toHaveBeenCalled();
    expect(api.refresh).not.toHaveBeenCalled();
  });

  it.each([
    ['expired', '190', 'انتهى ربط حساب ميتا، أعد الربط من الحسابات المتصلة'],
    ['permission', '200', 'ميتا لا تسمح بقراءة نتائج هذا المنشور: صلاحية الإحصاءات غير ممنوحة'],
    ['rate_limit', '17', 'ميتا طلبت التمهّل، أعد المحاولة بعد قليل'],
    ['story_viewers', '10', 'عدد المشاهدين أقل من أن تعرض ميتا أرقامه'],
    ['unavailable', '2500', 'تعذّرت قراءة الأرقام من ميتا'],
  ] as const)('renders the Arabic %s state beside the affected post', async (kind, code, message) => {
    const tree = await render(true, fixture({ read_state: 'error', read_error: { kind, code, message: 'synthetic provider error' } }));
    expect(rendered(tree)).toContain(message);
    if (kind === 'unavailable') expect(rendered(tree)).toContain('2500');
  });

  it('gives every error kind a natural English twin', () => {
    for (const kind of ['expired', 'permission', 'rate_limit', 'story_viewers', 'unavailable'] as const) {
      const message = metaReadErrorText({ kind, code: '10', message: 'synthetic' }, false);
      expect(message.length).toBeGreaterThan(20);
      expect(message).not.toMatch(/[؀-ۿ]/);
    }
    expect(metaReadErrorText({ kind: 'unavailable', code: '2500', message: 'synthetic' }, false)).toContain('Meta code 2500');
  });

  it.each([true, false])('shows no-data delay in Arabic=%s without inventing zeroes', async ar => {
    const tree = await render(ar, fixture({
      views: null, engagement: null, likes: null, comments: null, saves: null, reach: null, shares: null,
      measured_at: null, source: null, read_state: 'no_data', read_at: measuredAt,
    }));
    expect(rendered(tree)).toContain(ar ? 'لا أرقام بعد؛ قد تتأخر ميتا حتى 48 ساعة' : 'No numbers yet; Meta can take up to 48 hours.');
    expect(rendered(tree)).not.toContain('>0<');
  });

  it('surfaces a run-level rate stop and reloads the stored per-post state', async () => {
    const api = fixture();
    api.refreshMeta = vi.fn(async () => ({ ...summary, checked: 2, errors: 1, stopped: true, error: { kind: 'rate_limit', code: '80001', message: 'synthetic' } }));
    const tree = await render(false, api);
    await act(async () => { button(tree, 'Update from Meta').props.onClick(); await Promise.resolve(); });
    expect(rendered(tree)).toContain('Meta asked us to slow down. Try again shortly.');
    expect(api.load).toHaveBeenCalledTimes(2);
  });
});
