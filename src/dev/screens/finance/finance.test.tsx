import { readFileSync } from 'node:fs';
import { MemoryRouter } from 'react-router-dom';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FinApiContext } from '@/lib/finance/api';
import BillsPage from '@/pages/Finance/BillsPage';
import PaymentsPage from '@/pages/Finance/PaymentsPage';
import { costLine, dayLine, isNoAccess, sar } from '@/pages/Finance/standardFinance';
import { useAppStore } from '@/stores/appStore';
import { ME, buildFinanceFixture, type FinanceFixtureOptions } from './fixture';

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
let renderer: ReactTestRenderer | null = null;
let search = '';

beforeEach(() => {
  search = '';
  const noop = () => undefined;
  vi.stubGlobal('window', {
    ...globalThis,
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
    location: { get search() { return search; }, pathname: '/finance/bills', hash: '', href: 'http://localhost/finance/bills' },
    history: { state: null, replaceState: (_s: unknown, _t: string, url: string) => { search = url.includes('?') ? url.slice(url.indexOf('?')) : ''; }, pushState: noop, back: noop, scrollRestoration: 'auto' },
    addEventListener: noop,
    removeEventListener: noop,
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop, key: () => null, length: 0 },
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
  });
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
  useAppStore.setState(originalApp, true);
});

async function render(screen: 'bills' | 'payments', options: FinanceFixtureOptions & { language?: 'ar' | 'en'; entry?: string } = {}) {
  const calls: Array<{ name: string; args: unknown[] }> = [];
  const { api } = buildFinanceFixture({ ...options, calls });
  useAppStore.setState({ currentUserId: ME, initialized: true, language: options.language ?? 'ar' } as never);
  const Page = screen === 'bills' ? BillsPage : PaymentsPage;
  await act(async () => {
    renderer = create(<FinApiContext.Provider value={api}><MemoryRouter initialEntries={[options.entry ?? '/finance/bills']}><Page /></MemoryRouter></FinApiContext.Provider>);
  });
  // Let the loads settle (each call resolves on the next tick).
  for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  return { root: renderer!.root, calls };
}

function textOf(node: ReactTestInstance): string {
  return node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');
}
const hostAll = (root: ReactTestInstance, type: string) => root.findAll((n) => n.type === type);
const mains = (root: ReactTestInstance) => hostAll(root, 'button').filter((b) => b.props['data-tone'] === 'main');

describe('Finance bills on the design standard', () => {
  it('draws the list with standard pieces: one main button, the bill on hold first, money in riyals, no browser boxes', async () => {
    const { root, calls } = await render('bills');
    expect(hostAll(root, 'select')).toHaveLength(0);
    expect(hostAll(root, 'input').filter((i) => ['date', 'datetime-local', 'time'].includes(i.props.type))).toHaveLength(0);
    expect(mains(root).map(textOf)).toEqual(['تسجيل فاتورة']);
    const opens = hostAll(root, 'button').filter((b) => String(b.props['aria-label'] ?? '').startsWith('فتح FB-'));
    expect(opens.map((b) => b.props['aria-label'])).toEqual(['فتح FB-000001', 'فتح FB-000002']);
    const text = textOf(root);
    for (const words of ['فواتير الموردين', 'استلامات من المشتريات', 'صيانة على حساب الشركة', 'إيقافات قانونية', 'قيد العمل', 'معتمدة', 'مسددة', 'الكل', 'موقوفة: كمية', '\u2067\u206611,500.00\u2069\u00a0ر.س\u061c\u2069']) {
      expect(text).toContain(words);
    }
    expect(text).not.toMatch(/ريال/);
    // The same database calls as before: the open view's statuses, cost codes, settings and the inbox.
    expect(calls.find((c) => c.name === 'bills')?.args[0]).toEqual({ status: ['registered', 'on_hold', 'ready'], search: null });
    expect(calls.map((c) => c.name)).toEqual(expect.arrayContaining(['costCodes', 'settings', 'billInbox']));
  });

  it('keeps every English string on the list', async () => {
    const { root } = await render('bills', { language: 'en' });
    const text = textOf(root);
    for (const words of ['Supplier bills', 'Register a bill', 'Deliveries from Procurement', 'Company-paid repairs', 'Legal holds', 'Open', 'Approved', 'Paid', 'All', 'Take on', 'Apply to the bills', 'SAR\u00a011,500.00']) {
      expect(text).toContain(words);
    }
  });

  it('gives treasury no register button and no take-on, as the database says', async () => {
    const { root } = await render('bills', { role: 'treasury' });
    expect(mains(root)).toHaveLength(0);
    expect(hostAll(root, 'button').map(textOf)).not.toContain('استلام');
  });

  it('blocks the approval of a bill on hold with the reason under the button', async () => {
    const { root } = await render('bills', { entry: '/finance/bills?bill=b1' });
    const approve = hostAll(root, 'button').find((b) => textOf(b) === 'اعتماد الفاتورة');
    expect(approve?.props.disabled).toBe(true);
    expect(textOf(root)).toContain('عالج الإيقافات المفتوحة أولاً.');
    expect(mains(root)).toHaveLength(1);
  });

  it('shows the no-access state when the database refuses the list', async () => {
    const { root } = await render('bills', { status: 'no-access' });
    expect(textOf(root)).toContain('ليست لديك صلاحية لرؤية فواتير الموردين.');
  });
});

describe('Finance payments on the design standard', () => {
  it('lists the blocked request first and offers no approval on the person\'s own request', async () => {
    const { root } = await render('payments');
    const opens = hostAll(root, 'button').filter((b) => String(b.props['aria-label'] ?? '').startsWith('فتح PR-'));
    expect(opens[0]?.props['aria-label']).toBe('فتح PR-00003');
    const actionsOf = (ref: string) => root.findAll((n) => n.type === 'div' && n.props['aria-label'] === `إجراءات ${ref}`)[0];
    expect(textOf(actionsOf('PR-00001')!)).toContain('اعتماد');
    expect(textOf(actionsOf('PR-00002')!)).not.toContain('اعتماد');
    expect(textOf(actionsOf('PR-00003')!)).not.toContain('تسجيل الإثبات');
    expect(textOf(actionsOf('PR-00004')!)).toContain('تسجيل الإثبات');
    // F-5: the own request says on its row why it has no approval; FIN-UI-5: «رفض» keeps its word.
    const own = opens.find((b) => b.props['aria-label'] === 'فتح PR-00002')!;
    expect(textOf(own)).toContain('طلبتَ هذا السداد بنفسك، فيعتمده زميل.');
    expect(textOf(actionsOf('PR-00001')!)).toContain('رفض');
    expect(hostAll(root, 'select')).toHaveLength(0);
  });

  it('gives accounts payable no approval and treasury no bills to request', async () => {
    const ap = await render('payments', { role: 'ap' });
    expect(hostAll(ap.root, 'button').map(textOf)).not.toContain('اعتماد');
    act(() => renderer!.unmount()); renderer = null;
    const treasury = await render('payments', { role: 'treasury' });
    expect(textOf(treasury.root)).not.toContain('فواتير مرحّلة للسداد');
  });
});

describe('Finance standard helpers', () => {
  it('writes money with its unit and two decimals, and dates in Riyadh', () => {
    expect(sar('11500', 'ar')).toBe('\u2067\u206611,500.00\u2069\u00a0ر.س\u061c\u2069');
    expect(sar('0.5', 'en')).toBe('SAR\u00a00.50');
    expect(sar(null, 'ar')).toBe('—');
    // 22:30 UTC on 1 March is 2 March in Riyadh.
    expect(dayLine('2026-03-01T22:30:00Z', 'ar', new Date('2026-06-01T00:00:00Z'))).toBe('الاثنين 2 مارس');
    expect(dayLine('2026-03-01', 'en', new Date('2026-06-01T00:00:00Z'))).toMatch(/^Sunday 1 March$/);
  });

  it('words the repair cost the same way as before, in riyals', () => {
    expect(costLine({ repair_cost_now: '3500.00', amount: { total: '4000.00' } }, 'ar')?.text).toBe('تكلفة الصيانة المعتمدة الآن \u2067\u20663,500.00\u2069\u00a0ر.س\u061c\u2069، أقل من الفاتورة: اتفق مع المقاول على إشعار دائن، أو سدّد حتى التكلفة المعتمدة فقط.');
    expect(costLine({ repair_cost_now: '4000.00', amount: { total: '4000.00' } }, 'ar')).toBeNull();
    expect(isNoAccess('ليست لديك صلاحية لهذا الإجراء.')).toBe(true);
    expect(isNoAccess('تعذّر الاتصال. تحقّق من الإنترنت ثم أعد المحاولة.')).toBe(false);
  });

  it('keeps the two screens off the old hand-made pieces', () => {
    for (const file of ['src/pages/Finance/BillsPage.tsx', 'src/pages/Finance/PaymentsPage.tsx']) {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(/<select|type="date"|ConfirmStep|ReasonForm|window\.confirm|text-red-|bg-amber-|emerald/);
    }
  });
});
