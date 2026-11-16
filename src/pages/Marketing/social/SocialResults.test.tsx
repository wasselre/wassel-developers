import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import type { MetaRefreshResult } from '@/lib/marketingOS/instagram';

const studio = vi.hoisted(() => ({ value: {} as Record<string, unknown>, canOpenConnections: true, permissionKeys: [] as string[] }));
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
  vi.setSystemTime(new Date('2026-11-16T09:30:00Z'));
  studio.canOpenConnections = true;
  studio.permissionKeys = [];
});
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

describe('Social › Meta post results', () => {
  it('uses one busy action for both providers, without a separate Meta banner or permission', async () => {
    let settle!: (value: MetaRefreshResult) => void;
    const api = fixture();
    api.refreshMeta = vi.fn(() => new Promise<MetaRefreshResult>(resolve => { settle = resolve; }));
    const tree = await render(true, api);
    await act(async () => { button(tree, 'تحديث الأرقام').props.onClick(); await Promise.resolve(); });
    expect(button(tree, 'تحديث الأرقام').props.disabled).toBe(true);
    expect(text(tree)).not.toContain('جارٍ قراءة الأرقام من ميتا');
    expect(tree.root.findAllByType('button').filter(item => textContent(item).includes('تحديث'))).toHaveLength(1);
    expect([...new Set(studio.permissionKeys)]).toEqual(['performance.view']);
    await act(async () => { settle(summary); await Promise.resolve(); await Promise.resolve(); });
    expect(api.refresh).toHaveBeenCalledOnce();
    expect(api.refreshMeta).toHaveBeenCalledOnce();
  });

  it('combines provider totals and includes the exact Meta read scope in Arabic', async () => {
    const api = fixture();
    const tree = await render(true, api);
    await click(tree, 'تحديث الأرقام');
    expect(text(tree)).toContain('حُدّثت أرقام 12 من 18 منشوراً (ميتا 8، النشر التلقائي 4)');
    expect(text(tree)).toContain('قرأنا أحدث 18 من المنشورات التي نشرها وصل على فيسبوك وإنستغرام في آخر 30 يوماً (حتى 50)');
    expect(api.load).toHaveBeenCalledTimes(2);
  });

  it.each([
    [1, 'منشور واحد'], [2, 'منشورين'], [3, '3 منشورات'], [10, '10 منشورات'], [11, '11 منشوراً'], [18, '18 منشوراً'],
  ])('uses Arabic post agreement for %i', (count, expected) => {
    expect(resultPostCount(count, true)).toBe(expected);
  });

  it('uses English singular and plural and combines both provider counts', () => {
    expect(resultPostCount(1, false)).toBe('1 post');
    expect(resultPostCount(2, false)).toBe('2 posts');
    expect(combinedRefreshNote({ checked: 18, updated: 4 }, summary, false)).toContain('Updated 12 of 18 posts (Meta 8, automatic publishing 4).');
    expect(combinedRefreshNote({ checked: 1, updated: 0 }, { ...summary, checked: 1, updated: 1 }, false)).toContain('Updated 1 of 1 post');
    expect(combinedRefreshNote(null, summary, false)).toContain('Read the newest 18 of the posts Wassel published to Facebook/Instagram in the last 30 days (up to 50)');
  });

  it('quietly skips the automatic-publishing 409 when Meta ran', async () => {
    const api = fixture();
    api.refresh = vi.fn(async () => { throw Object.assign(new Error("Connect this company's publishing team first."), { status: 409 }); });
    const tree = await render(false, api);
    await click(tree, 'Update numbers');
    expect(text(tree)).toContain('Updated 8 of 18 posts (Meta 8).');
    expect(text(tree)).not.toContain("Connect this company's publishing team first");
    expect(tree.root.findAll(n => n.props.role === 'alert')).toHaveLength(0);
  });

  it('does not hide an automatic-publishing 409 when Meta was disabled', async () => {
    const api = fixture();
    api.refresh = vi.fn(async () => { throw Object.assign(new Error('raw provider response'), { status: 409 }); });
    api.refreshMeta = vi.fn(async () => ({ ...summary, outcome: 'disabled' }));
    const tree = await render(false, api);
    await click(tree, 'Update numbers');
    expect(text(tree)).toContain('The numbers could not be updated. Try again.');
    expect(text(tree)).not.toContain('raw provider response');
    expect(button(tree, 'Try again')).toBeDefined();
  });

  it('keeps the off-state screen and original automatic-publishing note unchanged', async () => {
    const api = fixture({ read_state: 'no_data', read_at: measuredAt });
    api.capability = vi.fn(async () => ({ enabled: false }));
    const tree = await render(false, api);
    for (const absent of ['Comments', 'Saves', 'Reach', 'Shares', 'Clicks', 'Numbers as of', 'Last Meta read', '48 hours']) {
      expect(text(tree)).not.toContain(absent);
    }
    await click(tree, 'Update numbers');
    expect(api.refreshMeta).not.toHaveBeenCalled();
    expect(text(tree)).toContain('Checked 18, updated 4.');
    expect(text(tree)).not.toContain('Read the newest');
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

  it('labels Facebook likes and explains why Page-post engagement is a dash', async () => {
    const tree = await render(false, fixture({ platform: 'facebook', engagement: null }));
    expect(tree.root.find(n => n.type === 'td' && n.props['data-label'] === 'Likes / reactions').children).toEqual(['610']);
    expect(tree.root.find(n => n.type === 'td' && n.props['data-label'] === 'Engagement').children).toEqual(['—']);
    expect(text(tree)).toContain('Meta provides no single engagement number');
    const arabic = await render(true, fixture({ platform: 'facebook', engagement: null }));
    expect(arabic.root.findAll(n => n.type === 'td' && n.props['data-label'] === 'الإعجابات والتفاعلات')).toHaveLength(1);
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
    expect(text(tree)).toContain('Checked 2, updated 1.');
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
