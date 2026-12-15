import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ language: 'en', load: vi.fn() }));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (s: object) => unknown) => selector({ language: f.language }) }));
vi.mock('@/lib/whatsappCloud/usage', () => ({ loadUsage: f.load }));

import UsageSection from './UsageSection';

const overview = {
  month: '2026-11-01',
  seats: { employee: 3, employee_connected: 2, official: 1 },
  paid: { marketing: 4, utility: 2, authentication: 0, other: 0 }, paid_total: 6, free_total: 9,
  rates_sar: { marketing: 0.1875, utility: 0.0375, authentication: null }, estimate_sar: 0.83,
};
const lines = [
  { line: 'app_official', kind: 'official', label_ar: 'الرسمي', label_en: 'Main', phone: '+966500000009', proxy_gb: 0,
    meta_marketing: 4, meta_utility: 2, meta_authentication: 0, meta_service: 9, billable_count: 6 },
  { line: 'app_sara', kind: 'wassel', label_ar: 'سارة', label_en: 'Sara', phone: '+966500000001', proxy_gb: 1.25,
    meta_marketing: 0, meta_utility: 0, meta_authentication: 0, meta_service: 0, billable_count: 0 },
];
let view: ReactTestRenderer | null = null;
const words = (node: ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(words).join(''));
const all = () => words(view!.root);
const mount = async () => { await act(async () => { view = create(<UsageSection ar={f.language === 'ar'} />); }); };

beforeEach(() => {
  vi.stubGlobal('window', Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) }));
  f.language = 'en';
  f.load.mockReset().mockResolvedValue({ overview, lines });
});
afterEach(() => { act(() => view?.unmount()); view = null; vi.unstubAllGlobals(); });

describe('UsageSection', () => {
  it('shows seats, paid messages, the estimate and each line', async () => {
    await mount();
    expect(f.load).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}$/));
    const text = all();
    expect(text).toContain('Employee lines');
    expect(text).toContain('2 connected');
    expect(text).toContain('Paid Meta messages');
    expect(text).toContain('Free: 9');
    expect(text).toContain('At Meta list rate');
    expect(text).toContain('Main');
    expect(text).toContain('Sara');
    expect(text).toContain('1.3 GB');
  });

  it('shows no amount while a paid type has no rate, in Arabic', async () => {
    f.language = 'ar';
    f.load.mockResolvedValue({ overview: { ...overview, estimate_sar: null }, lines: [] });
    await mount();
    expect(all()).toContain('لا يوجد سعر معلن لكل الأنواع المدفوعة بعد');
    expect(all()).toContain('لا استهلاك مسجّل في هذا الشهر.');
  });

  it('offers a retry when the month cannot be loaded', async () => {
    f.load.mockRejectedValueOnce(new Error('down'));
    await mount();
    expect(all()).toContain('could not be loaded');
    const retry = view!.root.findAll((n) => n.type === 'button' && /Try again/.test(words(n)))[0]!;
    await act(async () => { retry.props.onClick(); });
    expect(f.load).toHaveBeenCalledTimes(2);
    expect(all()).toContain('Employee lines');
  });
});
