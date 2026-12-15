import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = { id: string; kind?: string; title_ar: string; title_en: string | null; body_ar: string | null; body_en: string | null; url: string | null; created_at: string };
const state = vi.hoisted(() => ({ rows: null as Row[] | null, toasts: [] as Array<[string, string]> }));
vi.mock('@/stores/appStore', () => ({
  useAppStore: <T,>(selector: (s: { language: string; currentUserId: string; addToast: (m: string, t: string) => void }) => T) =>
    selector({ language: 'en', currentUserId: 'u1', addToast: (m, t) => { state.toasts.push([m, t]); } }),
}));
vi.mock('@/lib/whatsappLine/client', () => ({ loadLineNotices: vi.fn(), markLineNoticeRead: vi.fn() }));
// null stands for "not read yet": the hook's own empty value.
vi.mock('@/lib/whatsappLine/usePolled', () => ({ usePolled: (_read: unknown, empty: Row[]) => [state.rows ?? empty, vi.fn()] }));
import WhatsAppLineNotices from './WhatsAppLineNotices';

const row = (id: string, kind: string, title: string): Row => ({
  id, kind, title_ar: title, title_en: title, body_ar: null, body_en: null,
  url: kind === 'whatsapp_line_down' ? '/whatsapp-workspace/lines' : '/whatsapp-workspace/templates', created_at: '2026-12-15T10:00:00Z',
});
const page = () => <MemoryRouter><WhatsAppLineNotices /></MemoryRouter>;

beforeEach(() => { state.rows = null; state.toasts = []; });

describe('the header\'s WhatsApp alerts', () => {
  it('does not toast Meta news already waiting on every load, but always a line down; later news speaks once, merged', async () => {
    let renderer: ReactTestRenderer | null = null;
    await act(async () => { renderer = create(page()); });
    state.rows = [row('m1', 'whatsapp_meta_alert', 'Template paused'), row('m2', 'whatsapp_meta_alert', 'Quality low'), row('d1', 'whatsapp_line_down', 'Sales line is down')];
    await act(async () => { renderer!.update(page()); });
    expect(state.toasts).toEqual([['Sales line is down', 'error']]);
    expect(JSON.stringify(renderer!.toJSON())).toContain('"3"');

    state.rows = [...state.rows, row('m3', 'whatsapp_meta_alert', 'Name rejected')];
    await act(async () => { renderer!.update(page()); });
    expect(state.toasts.at(-1)).toEqual(['Name rejected', 'info']);

    state.rows = [...state.rows, row('m4', 'whatsapp_meta_alert', 'a'), row('m5', 'whatsapp_meta_alert', 'b')];
    await act(async () => { renderer!.update(page()); });
    expect(state.toasts.at(-1)).toEqual(['2 new WhatsApp alerts', 'info']);
    // Nothing new: nothing said again.
    await act(async () => { renderer!.update(page()); });
    expect(state.toasts).toHaveLength(3);
  });

  it('shows the WhatsApp alert icon, not the line-down one, while no line is down', async () => {
    state.rows = [row('m1', 'whatsapp_meta_alert', 'Template paused')];
    let renderer: ReactTestRenderer | null = null;
    await act(async () => { renderer = create(page()); });
    const button = renderer!.root.findByProps({ 'aria-haspopup': 'dialog' });
    expect(button.props['aria-expanded']).toBe(false);
    expect(button.props['aria-label']).toBe('WhatsApp alerts');
    expect(JSON.stringify(renderer!.toJSON())).toContain('message-circle-warning');
    expect(JSON.stringify(renderer!.toJSON())).not.toContain('wifi-off');
  });
});
