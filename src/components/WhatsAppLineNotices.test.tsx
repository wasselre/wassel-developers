import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = { id: string; kind?: string; good?: boolean; title_ar: string; title_en: string | null; body_ar: string | null; body_en: string | null; url: string | null; created_at: string };
const state = vi.hoisted(() => ({ rows: null as Row[] | null, toasts: [] as Array<[string, string]>, user: 'u1', read: [] as string[], bulk: 0 }));
vi.mock('@/stores/appStore', () => ({
  useAppStore: <T,>(selector: (s: { language: string; currentUserId: string; addToast: (m: string, t: string) => void }) => T) =>
    selector({ language: 'en', currentUserId: state.user, addToast: (m, t) => { state.toasts.push([m, t]); } }),
}));
vi.mock('@/lib/whatsappLine/client', () => ({ loadLineNotices: vi.fn(), markLineNoticeRead: async (id: string) => { state.read.push(id); } }));
// One call marks every open Meta notice read; the line down stays (the database's rule, mirrored here).
vi.mock('@/lib/whatsappLine/noticesRead', () => ({ markMetaNoticesRead: async () => { const ids = (state.rows ?? []).filter((r) => r.kind === 'whatsapp_meta_alert').map((r) => r.id); state.read.push(...ids); state.bulk += 1; return ids.length; } }));
// The list opens in a portal on the page; here it renders in place.
vi.mock('react-dom', async (actual) => ({ ...(await actual<typeof import('react-dom')>()), createPortal: (node: unknown) => node }));
// null stands for "not read yet": the hook's own empty value.
vi.mock('@/lib/whatsappLine/usePolled', () => ({ usePolled: (_read: unknown, empty: Row[]) => [state.rows ?? empty, vi.fn()] }));
import WhatsAppLineNotices, { readableTitle } from './WhatsAppLineNotices';

const row = (id: string, kind: string, title: string): Row => ({
  id, kind, title_ar: title, title_en: title, body_ar: null, body_en: null,
  url: kind === 'whatsapp_line_down' ? '/whatsapp-workspace/lines' : '/whatsapp-workspace/templates', created_at: '2026-12-15T10:00:00Z',
});
const page = () => <MemoryRouter><WhatsAppLineNotices /></MemoryRouter>;

beforeEach(() => {
  state.rows = null; state.toasts = []; state.user = 'u1'; state.read = []; state.bulk = 0;
  vi.stubGlobal('document', { documentElement: { dir: 'ltr' }, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('window', { innerWidth: 390 });
});
const words = (node: unknown): string => (typeof node === 'string' ? node : !node || typeof node !== 'object' ? ''
  : Array.isArray(node) ? node.map(words).join('') : words((node as { children?: unknown }).children));
const mountOpen = async () => {
  let renderer: ReactTestRenderer | null = null;
  await act(async () => {
    renderer = create(page(), { createNodeMock: () => ({ getBoundingClientRect: () => ({ left: 300, right: 340, bottom: 40 }), focus() {}, contains: () => false }) });
  });
  await act(async () => { renderer!.root.findByProps({ 'aria-haspopup': 'dialog' }).props.onClick(); });
  return renderer!;
};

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

  it('shows good news calmly, with its time, and the line down in the standard danger colour', async () => {
    state.rows = [{ ...row('g1', 'whatsapp_meta_alert', 'Template "offer" (ar) was approved'), good: true }];
    let r = await mountOpen();
    const tree = JSON.stringify(r.toJSON());
    expect(tree).toContain('circle-check');
    expect(tree).toContain('--standard-success');
    expect(tree).not.toContain('red-7');
    expect(r.root.findAll((n) => n.props['data-notice-tone'] === 'good')).toHaveLength(1);
    expect(words(r.toJSON())).toMatch(/Dec/);
    state.rows = [row('d1', 'whatsapp_line_down', 'Sales line is down'), { ...row('g1', 'whatsapp_meta_alert', 'Approved'), good: true }];
    r = await mountOpen();
    expect(JSON.stringify(r.toJSON())).toContain('--standard-danger');
    expect(r.root.findAll((n) => n.props['data-notice-tone'] === 'down')).toHaveLength(1);
  });

  it('dismisses every Meta notice at once, leaving a line down to close itself', async () => {
    state.rows = [row('d1', 'whatsapp_line_down', 'Down'), row('m1', 'whatsapp_meta_alert', 'a'), row('m2', 'whatsapp_meta_alert', 'b')];
    const r = await mountOpen();
    const all = r.root.findAll((n) => n.type === 'button' && words(n.children).includes('Dismiss Meta alerts'))[0]!;
    await act(async () => { all.props.onClick({ preventDefault() {}, stopPropagation() {} }); });
    expect(state.read).toEqual(['m1', 'm2']);
    expect(state.bulk).toBe(1);
    state.rows = [row('d1', 'whatsapp_line_down', 'Down'), row('m1', 'whatsapp_meta_alert', 'a')];
    const one = await mountOpen();
    expect(one.root.findAll((n) => n.type === 'button' && /Dismiss (all|Meta alerts)/.test(words(n.children)))).toHaveLength(0);
  });

  it('starts again for another person signing in on the same page: their waiting news is not toasted', async () => {
    let renderer: ReactTestRenderer | null = null;
    state.rows = [row('m1', 'whatsapp_meta_alert', 'a')];
    await act(async () => { renderer = create(page()); });
    // Signed out (the hook's own empty value while nobody is signed in), then another person.
    state.user = '';
    state.rows = null;
    await act(async () => { renderer!.update(page()); });
    state.user = 'u2';
    await act(async () => { renderer!.update(page()); });
    state.rows = [row('n1', 'whatsapp_meta_alert', 'theirs')];
    await act(async () => { renderer!.update(page()); });
    expect(state.toasts).toEqual([]);
  });
});

describe('a title as a person reads it', () => {
  it('says the language, and keeps a name and a number in their own direction', () => {
    expect(readableTitle('القالب «review_check» (ar) أوقفته ميتا مؤقتًا', true)).toBe('القالب «\u2068review_check\u2069» (العربية) أوقفته ميتا مؤقتًا');
    expect(readableTitle('Template "offer" (en_US) was approved', false)).toBe('Template "\u2068offer\u2069" (English) was approved');
    expect(readableTitle('الرقم +966500000001: جودته منخفضة', true)).toBe('الرقم \u2068+966500000001\u2069: جودته منخفضة');
    expect(readableTitle('Template "x" (fr) changed', false)).toBe('Template "\u2068x\u2069" (\u2068fr\u2069) changed');
  });
});
