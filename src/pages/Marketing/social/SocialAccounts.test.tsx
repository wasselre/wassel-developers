import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { ChannelsView, PublishRouteView } from '@/lib/marketingOS/instagram';

const studio = vi.hoisted(() => ({ value: {} as Record<string, unknown>, canConnections: true }));
vi.mock('@/hooks/usePermission', () => ({ useCanAccessPage: () => studio.canConnections }));
vi.mock('../StudioWorkspace', () => ({
  useStudio: () => studio.value,
  Status: ({ tone, children }: { tone: string; children: unknown }) => <span data-tone={tone}>{children as string}</span>,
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

async function render(ar: boolean, routes: PublishRouteView[] | undefined, load = channels) {
  studio.value = { ar, text: (a: string, e: string) => (ar ? a : e), href: (to: string) => to, instagram: { ready: true, connected: true, handle: 'brand', routes }, reload: vi.fn(async () => {}) };
  let tree: ReactTestRenderer;
  await act(async () => { tree = create(<MemoryRouter><SocialAccounts load={load} /></MemoryRouter>); });
  return tree!;
}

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

  it('says once that publishing is off, and the cards keep only their badge for it (WF-4)', async () => {
    const tree = await render(true, undefined, async () => ({ activated: false, team: 'ok', channels: [] }));
    const all = JSON.stringify(tree.toJSON());
    expect(all).toContain('يفعّله فريق الدعم؛ يمكنك تخطيط المنشورات في التقويم');
    expect(all).not.toContain('النشر التلقائي غير مفعّل لهذه الشركة.');
    expect(tree.root.findAll((n) => n.type === 'div' && n.props.role === 'status')).toHaveLength(1);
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
    const notes = tree.root.findAll((n) => n.type === 'div' && n.props.role === 'status');
    const textOf = (n: unknown): string => typeof n === 'string' ? n : (n as { children?: unknown[] }).children?.map(textOf).join('') ?? '';
    expect(notes).toHaveLength(1);
    expect(textOf(notes[0])).toContain('النشر على حسابات التواصل لم يُجهَّز لشركتك بعد');
    expect(textOf(notes[0])).toContain('يجهّزه فريق الدعم لك');
  });
});
