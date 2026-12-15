import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BroadcastRecipient, BroadcastReport } from '@/lib/whatsappCloud/broadcastResults';

// The sheet's wiring: the figures, the groups, the rows' facts and the conversation link. The shared list, filter row
// and overlay are drawn by the rendered check (scripts/product/rendered/whatsapp-official-s2.mjs); here they only
// pass on what they were given.
const f = vi.hoisted(() => ({
  language: 'en', inbox: true, report: vi.fn(), recipients: vi.fn(),
  list: null as null | Record<string, unknown>, controls: null as null | Record<string, unknown>, figures: null as null | Record<string, unknown>,
}));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: unknown) => unknown) => selector({ language: f.language, models: [{ id: 'm-chats', name: 'chats' }] }) }));
vi.mock('@/hooks/usePermission', () => ({ useCanAccessPage: () => f.inbox, usePermission: () => true }));
vi.mock('@/lib/whatsappCloud/data', () => ({ broadcastReport: f.report, broadcastRecipients: f.recipients }));
vi.mock('@/components/ui/standard/Overlay', () => ({ Overlay: ({ open, title, children }: { open: boolean; title: string; children: unknown }) => open ? <section aria-label={title}>{children as never}</section> : null }));
vi.mock('@/components/ui/standard/DataList', () => ({ DataList: (props: Record<string, unknown>) => { f.list = props; return <p>list</p>; } }));
vi.mock('@/components/ui/standard/ListControls', () => ({ ListControls: (props: Record<string, unknown>) => { f.controls = props; return <p>controls</p>; } }));
vi.mock('@/components/ui/standard/KeyFigure', () => ({ KeyFigures: (props: Record<string, unknown>) => { f.figures = props; return <p>figures</p>; } }));
vi.mock('@/components/ui/standard/States', () => ({
  LoadingShapes: ({ label }: { label: string }) => <p>{label}</p>,
  FailedState: ({ message, onRetry }: { message: string; onRetry: () => void }) => <button type="button" onClick={onRetry}>{message}</button>,
}));

import BroadcastResults from './BroadcastResults';

const report: BroadcastReport = { total: 240, waiting: 0, reached: 216, delivered: 210, read: 152, replied: 31, failed: 14, skipped: 10 };
const rows: BroadcastRecipient[] = [
  { chat_record_id: 'r-1', chat_wid: '966501234567@c.us', name: 'Ahmad', status: 'read', error: null, sent_at: '2026-12-01T09:00:00Z', delivered_at: '2026-12-01T09:01:00Z', read_at: '2026-12-01T09:05:00Z', failed_at: null, replied_at: '2026-12-01T09:30:00Z', updated_at: '2026-12-01T09:05:00Z' },
  { chat_record_id: 'r-2', chat_wid: '966507654321@c.us', name: null, status: 'failed', error: { code: 131049 }, sent_at: '2026-12-01T09:00:00Z', delivered_at: null, read_at: null, failed_at: '2026-12-01T09:02:00Z', replied_at: null, updated_at: '2026-12-01T09:02:00Z' },
];
let renderer: ReactTestRenderer | null = null;
const mount = async () => {
  await act(async () => { renderer = create(<BroadcastResults broadcast={{ id: 'b-1', name: 'Open house' }} onClose={() => undefined} />); });
  await act(async () => { await vi.advanceTimersByTimeAsync(350); });
  return renderer!;
};
type Column = { key: string; value?: (row: unknown) => unknown };
const cell = (key: string, index: number) => {
  const column = (f.list!.columns as Column[]).find((c) => c.key === key)!;
  return column.value!((f.list!.rows as unknown[])[index]);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis) });
  f.language = 'en'; f.inbox = true; f.list = null; f.controls = null; f.figures = null;
  f.report.mockReset().mockResolvedValue(report);
  f.recipients.mockReset().mockResolvedValue({ rows, total: 240 });
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a broadcast\'s results', () => {
  it('shows delivery, reading and replies as shares of those it reached, and the ones it did not reach', async () => {
    await mount();
    const items = f.figures!.items as Array<{ key: string; value: unknown; hint?: string; tone?: string }>;
    expect(items.map((item) => [item.key, item.value])).toEqual([['delivered', 97], ['read', 70], ['replied', 14], ['failed', 14]]);
    expect(items[0]!.hint).toBe('210 of 216 sent');
    expect(items[3]).toMatchObject({ tone: 'danger', hint: '10 more not sent' });
  });

  it('offers each group with its count and leaves out empty waiting groups', async () => {
    await mount();
    const views = f.controls!.views as Array<{ key: string; count: number }>;
    expect(views.map((view) => `${view.key}:${view.count}`)).toEqual(['all:240', 'reached:216', 'delivered:210', 'read:152', 'replied:31', 'failed:14', 'skipped:10']);
    await act(async () => { (f.controls!.onViewChange as (key: string) => void)('failed'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(f.recipients).toHaveBeenLastCalledWith('b-1', 'failed', '', 0, 50);
  });

  it('gives each row its name or number, why it failed or when they wrote back, and a link to the conversation', async () => {
    await mount();
    expect(cell('name', 0)).toBe('Ahmad');
    expect(cell('name', 1)).toBe('+966 50 765 4321');
    expect(cell('note', 0)).toMatch(/^Wrote back: /);
    expect(cell('note', 1)).toMatch(/^Meta held back this marketing message/);
    const actions = (f.list!.rowActions as (row: unknown) => Array<{ href: string }>)((f.list!.rows as unknown[])[0]);
    expect(actions[0]!.href).toBe('/whatsapp-workspace/inbox/r-1');
    expect(f.list!.total).toBe(240);
  });

  it('has no conversation link for someone who cannot open the chats', async () => {
    f.inbox = false;
    await mount();
    expect(f.list!.rowActions).toBeUndefined();
  });

  it('asks for the next page from where the list ends', async () => {
    await mount();
    await act(async () => { (f.list!.onLimitChange as (limit: number) => void)(100); await Promise.resolve(); });
    expect(f.recipients).toHaveBeenLastCalledWith('b-1', 'all', '', 2, 98);
  });

  it('says the results failed to load and loads again on retry', async () => {
    f.report.mockRejectedValueOnce(new Error('down'));
    const view = await mount();
    const retry = view.root.find((node) => node.type === 'button');
    expect(retry.children.join('')).toBe('The results could not be loaded. Nothing changed. Try again.');
    await act(async () => { retry.props.onClick(); await Promise.resolve(); });
    expect(f.figures).not.toBeNull();
  });
});
