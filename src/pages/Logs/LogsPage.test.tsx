import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '@/stores/appStore';
import type { ActivityLogEntry } from '@/types';
import LogsPage from './LogsPage';

// Zustand's server snapshot is the initial (empty) store: read the current state instead, keeping the real setters.
vi.mock('@/stores/appStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/appStore')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAppStore.getState>) => unknown) => {
    const state = actual.useAppStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAppStore);
  return { ...actual, useAppStore: hook };
});

const originalApp = useAppStore.getState();
afterEach(() => {
  vi.unstubAllGlobals();
  useAppStore.setState(originalApp, true);
});

const entry = (id: number, fields: Partial<ActivityLogEntry> & Record<string, unknown>) => ({
  id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`, created_at: '2026-11-19T10:00:00Z', event_type: 'test',
  actor_user_id: null, actor_email: null, target_model_id: null, target_label: null, summary_ar: `نشاط تجريبي ${id}`,
  summary_en: `TEST activity ${id}`, details: {}, status: 'success', ...fields,
}) as unknown as ActivityLogEntry;

// A category this screen has never heard of comes first, so it is the row the detail panel opens on.
const LOG = [
  entry(1, { category: 'future_kind' as never, status: 'queued' as never }),
  entry(2, { category: 'whatsapp', event_type: 'send_attempt', status: 'error' }),
  entry(3, { category: 'record', event_type: 'update' }),
];

function setUp(language: 'ar' | 'en', search = '') {
  useAppStore.setState({ activityLog: LOG, users: [], models: [], language, loadActivityLog: vi.fn(async () => true) });
  vi.stubGlobal('window', {
    location: new URL(`http://localhost/logs${search}`),
    history: { state: null, replaceState: vi.fn() },
    matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    localStorage: { getItem: () => null, setItem: vi.fn() },
    setInterval: vi.fn(() => 1), clearInterval: vi.fn(), setTimeout: vi.fn(() => 1), clearTimeout: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  });
}

describe('activity log with categories the screen does not know', () => {
  it.each([
    ['en', 'WhatsApp', 'Other'],
    ['ar', 'واتساب', 'أخرى'],
  ] as const)('draws WhatsApp and an unknown category as "Other" instead of crashing (%s)', (language, whatsapp, other) => {
    setUp(language);
    const html = renderToStaticMarkup(<MemoryRouter initialEntries={['/logs']}><LogsPage /></MemoryRouter>);
    expect(html).toContain(language === 'en' ? 'TEST activity 1' : 'نشاط تجريبي 1');
    expect(html).toContain(whatsapp);
    expect(html).toContain(other);
  });

  // The filters come from the address (?logs-x-status=…&logs-x-category=…): an old or made-up link is ignored, never fatal.
  it.each([
    '?logs-x-status=TEST_bogus&logs-x-category=TEST_bogus',
    '?logs-x-status=constructor&logs-x-category=__proto__',
  ])('ignores unknown filters in the address and shows every row (%s)', (search) => {
    setUp('en', search);
    const html = renderToStaticMarkup(<MemoryRouter initialEntries={[`/logs${search}`]}><LogsPage /></MemoryRouter>);
    for (const id of [1, 2, 3]) expect(html).toContain(`TEST activity ${id}`);
  });

  it('applies known filters from the address and names the status chip', () => {
    const search = '?logs-x-status=error&logs-x-category=whatsapp';
    setUp('en', search);
    const html = renderToStaticMarkup(<MemoryRouter initialEntries={[`/logs${search}`]}><LogsPage /></MemoryRouter>);
    expect(html).toContain('TEST activity 2');
    expect(html).not.toContain('TEST activity 1');
    expect(html).not.toContain('TEST activity 3');
    expect(html).toContain('Error');
  });

  it('opens the detail panel on an unknown category and status', async () => {
    setUp('en');
    let tree: ReactTestRenderer | undefined;
    await act(async () => {
      tree = create(<MemoryRouter initialEntries={['/logs']}><LogsPage /></MemoryRouter>);
    });
    const text = JSON.stringify(tree!.toJSON());
    expect(text).toContain('TEST activity 1');
    // The detail header shows the fallback category label next to the event type.
    expect(tree!.root.findAll((node) => node.type === 'h2' && JSON.stringify(node.children).includes('TEST activity 1')).length).toBe(1);
    expect(text).toContain('Other');
    await act(async () => { tree!.unmount(); });
  });
});
