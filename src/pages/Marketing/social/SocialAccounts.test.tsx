import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelsView, PublishRouteView } from '@/lib/marketingOS/instagram';
import { useAppStore } from '@/stores/appStore';

const studio = vi.hoisted(() => ({ value: {} as Record<string, unknown>, canConnections: true }));
vi.mock('@/hooks/usePermission', () => ({ useCanAccessPage: () => studio.canConnections }));
vi.mock('../StudioWorkspace', () => ({
  useStudio: () => studio.value,
  ErrorNotice: () => null,
  StudioEmpty: () => null,
  dateText: () => '—',
}));
vi.mock('../workspace/context', () => ({ useOptionalWorkspace: () => ({}) }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => true }));

import { SocialAccounts } from './SocialPage';

const route = (patch: Partial<PublishRouteView>): PublishRouteView => ({ platform: 'instagram', route: null, reason: null, inHouseOn: false, bridgeOn: false, handle: null, accountId: null, ...patch });
const channels = async (): Promise<ChannelsView> => ({
  activated: true, team: 'ok',
  channels: [{ platform: 'instagram', state: 'connected', handle: 'brand' }, { platform: 'tiktok', state: 'not_connected', handle: null }, { platform: 'snapchat', state: 'not_connected', handle: null }],
});

const textOf = (n: unknown): string => typeof n === 'string' ? n : ((n as { children?: unknown[] }).children ?? []).map(textOf).join('');
// The page's one notice or loading line. The standard button's own announcer is also a status, but says nothing here.
const notices = (tree: ReactTestRenderer) => tree.root.findAll((n) => n.type === 'div' && n.props.role === 'status' && textOf(n) !== '');

async function render(ar: boolean, routes: PublishRouteView[] | undefined, load = channels) {
  studio.value = { ar, text: (a: string, e: string) => (ar ? a : e), href: (to: string) => to, instagram: { ready: true, connected: true, handle: 'brand', routes }, reload: vi.fn(async () => {}) };
  useAppStore.setState({ language: ar ? 'ar' : 'en' });
  let tree: ReactTestRenderer;
  await act(async () => { tree = create(<MemoryRouter><SocialAccounts load={load} /></MemoryRouter>); });
  return tree!;
}

// The page head and its ⓘ ask how wide the window is.
beforeEach(() => { vi.stubGlobal('window', { ...globalThis, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('Social › Accounts lists every platform the app posts to (B1)', () => {
  it('shows all six, each with its route or its reason, and a way to Connections when that is the fix', async () => {
    const tree = await render(true, [
      route({ platform: 'instagram', route: 'bundle', handle: 'brand' }),
      route({ platform: 'facebook', reason: 'connect_account' }),
      route({ platform: 'linkedin', reason: 'not_available' }),
      route({ platform: 'x', reason: 'not_available' }),
    ]);
    const cards = tree.root.findAll((n) => n.type === 'article' && Boolean(n.props['data-platform']));
    expect(cards.map((c) => c.props['data-platform'])).toEqual(['instagram', 'facebook', 'tiktok', 'snapchat', 'linkedin', 'x']);
    const all = JSON.stringify(tree.toJSON());
    expect(all).toContain('خدمة شريكة');
    expect(all).toContain('اربط حساب فيسبوك للشركة');
    expect(all).toContain('بانتظار موافقة لينكدإن');
    expect(all).toContain('بانتظار موافقة إكس');
    expect(all).not.toMatch(/bundle|bridge/i);
    expect(all).toContain('اربط حساب فيسبوك للشركة من صفحة الحسابات المتصلة.');
    // The route and reason lines are earth 14 px in their own class, never the faint sidebar note (UI-1).
    const lines = tree.root.findAll((n) => n.type === 'p' && n.props.className === 'social-account__line');
    expect(lines.length).toBeGreaterThanOrEqual(6);
    expect(tree.root.findAll((n) => n.props.className === 'app-sidebar-note')).toHaveLength(0);
    // Snapchat's reason comes from its route alone, without the old allowlist box (UI-2).
    expect(all).not.toContain('بانتظار موافقة سناب');
    const links = tree.root.findAll((n) => n.props.href === '/m/connections' && n.type === 'a');
    expect(links).toHaveLength(1);
  });

  it('tells someone without the Connections page who can link the account, instead of a link (WF-3)', async () => {
    studio.canConnections = false;
    try {
      const tree = await render(true, [route({ platform: 'facebook', reason: 'connect_account' })]);
      expect(tree.root.findAll((n) => n.props.href === '/m/connections' && n.type === 'a')).toHaveLength(0);
      expect(JSON.stringify(tree.toJSON())).toContain('يربطها من يملك صلاحية إدارة الحسابات المتصلة.');
    } finally { studio.canConnections = true; }
  });

  it('highlights only an account that posts now; one that must be reconnected stays a plain line, and no account draws nothing', async () => {
    const tree = await render(false, [
      route({ platform: 'instagram', route: 'in_house', handle: 'brand' }),
      route({ platform: 'facebook', reason: 'reconnect_meta', handle: 'Brand Page' }),
      route({ platform: 'linkedin', route: 'bundle' }),
    ]);
    const marked = tree.root.findAll((n) => n.type === 'div' && n.props.className === 'platform-card__account');
    expect(marked.map(textOf)).toEqual(['@brand']);
    const plain = tree.root.findAll((n) => n.type === 'div' && n.props.className === 'platform-card__line');
    expect(plain.map(textOf)).toEqual(['Brand Page']);
  });

  it('says plainly that a name is not read yet, with no @, no number and no highlight, in both languages', async () => {
    for (const ar of [false, true]) {
      const tree = await render(ar, [route({ platform: 'instagram', route: 'in_house', handle: 'Instagram business account 17800000000000000' }), route({ platform: 'facebook', route: 'in_house', handle: 'Brand Page' })]);
      const all = textOf(tree.root);
      expect(all).toContain(ar ? 'لم يُقرأ اسم الحساب بعد' : 'Name not read yet');
      expect(all).not.toMatch(/17800000000000000|@Instagram|@Brand/);
      expect(tree.root.findAll((n) => n.type === 'div' && n.props.className === 'platform-card__account').map(textOf)).toEqual(['Brand Page']);
    }
  });

  it('does not say the company is not set up while a platform posts by another route', async () => {
    const unset = async (): Promise<ChannelsView> => ({ activated: true, team: 'not_configured', channels: [] });
    const posts = await render(false, [route({ platform: 'instagram', route: 'in_house', handle: 'brand' }), route({ platform: 'x', reason: 'in_house_blocked' })], unset);
    expect(notices(posts)).toHaveLength(0);
    expect(textOf(posts.root)).toContain('Posts through Wassel');
    // With no route anywhere it is still said, once.
    const none = await render(false, [route({ platform: 'instagram', reason: 'connect_account' })], unset);
    expect(notices(none).map(textOf)).toEqual([expect.stringContaining('not set up for your company yet')]);
  });

  it('says once that publishing is off, and the cards keep only their badge for it (WF-4)', async () => {
    const tree = await render(true, undefined, async () => ({ activated: false, team: 'ok', channels: [] }));
    const all = JSON.stringify(tree.toJSON());
    expect(all).toContain('يفعّله فريق الدعم؛ يمكنك تخطيط المنشورات في التقويم');
    expect(all).not.toContain('النشر التلقائي غير مفعّل لهذه الشركة.');
    expect(notices(tree)).toHaveLength(1);
  });

  it('holds back the publishing-off line while the status is still loading, so the cards do not flash (UI-D1)', async () => {
    const pending = () => new Promise<ChannelsView>(() => {});
    const tree = await render(true, [route({ platform: 'instagram', reason: 'publishing_off' }), route({ platform: 'facebook', reason: 'publishing_off' })], pending);
    const all = JSON.stringify(tree.toJSON());
    expect(all).toContain('جارٍ فحص الحسابات');
    expect(all).not.toContain('النشر التلقائي غير مفعّل لهذه الشركة.');
  });

  it('closes every platform with a reason when the server has not said, in English too', async () => {
    const tree = await render(false, undefined);
    const all = JSON.stringify(tree.toJSON());
    for (const name of ['Instagram', 'Facebook', 'TikTok', 'Snapchat', 'LinkedIn', 'X']) expect(all).toContain(name);
    expect(all).toContain('Automatic publishing is not switched on for this company.');
  });

  it('says once what to do when the company\'s social link is not set up', async () => {
    const tree = await render(true, undefined, async () => ({ activated: false, team: 'not_configured', channels: [] }));
    const notes = notices(tree);
    expect(notes).toHaveLength(1);
    expect(textOf(notes[0])).toContain('النشر على حسابات التواصل لم يُجهَّز لشركتك بعد');
    expect(textOf(notes[0])).toContain('يجهّزه فريق الدعم لك');
  });

  it('keeps the status words and tones on the shared card, and offers no button where only the platform or support can act', async () => {
    const tree = await render(false, [
      route({ platform: 'instagram', route: 'in_house', handle: 'brand' }),
      route({ platform: 'facebook', route: 'bundle' }),
      route({ platform: 'tiktok', reason: 'connect_account' }),
      route({ platform: 'snapchat', reason: 'bridge_account_missing' }),
      route({ platform: 'linkedin', reason: 'not_available' }),
      route({ platform: 'x', reason: 'in_house_blocked' }),
    ]);
    const card = (platform: string) => tree.root.find((n) => n.type === 'article' && n.props['data-platform'] === platform);
    const chip = (platform: string) => {
      const found = card(platform).find((n) => n.type === 'span' && String(n.props.className).includes('standard-status-chip--'));
      return [textOf(found), /standard-status-chip--(\w+)/.exec(found.props.className as string)![1]];
    };
    expect(chip('instagram')).toEqual(["Wassel's connection", 'success']);
    expect(chip('facebook')).toEqual(['Partner service', 'success']);
    for (const platform of ['tiktok', 'snapchat', 'linkedin', 'x']) expect(chip(platform)).toEqual(['Unavailable', 'sand']);
    const controls = (platform: string) => card(platform).findAll((n) => n.type === 'a' || n.type === 'button').map(textOf);
    expect(controls('tiktok')).toEqual(['Open Connections']);
    for (const platform of ['instagram', 'facebook', 'snapchat', 'linkedin', 'x']) expect(controls(platform)).toEqual([]);
    expect(textOf(card('snapchat'))).toContain("Wassel support needs to reconnect the company's Snapchat account. Contact support.");
  });

  it('puts how posts go out behind the ⓘ beside the title', async () => {
    const tree = await render(false, undefined);
    expect(textOf(tree.root)).not.toContain('Each platform has one company account.');
    const help = tree.root.findAll((n) => n.type === 'button' && n.props['aria-label'] === 'About Connected accounts page');
    expect(help).toHaveLength(1);
    expect(help[0]!.props['aria-haspopup']).toBe('dialog');
  });
});
