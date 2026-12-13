// Component checks for the OFF gate, direction, current-language pricing, wallet-only requests,
// delayed loading, restore boundaries, and the design standard's forbidden UI patterns.

import { readFileSync } from 'node:fs';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const capability = vi.hoisted(() => ({ enabled: false }));
const permissions = vi.hoisted(() => ({ backups: true, subscriptions: true }));
const appStore = vi.hoisted(() => ({ language: 'ar' }));
vi.mock('@/lib/isolation/backupsAddon', () => ({ backupsAddonCapability: capability }));
vi.mock('@/lib/access/useAccess', () => ({
  useCan: (_kind: string, key: string) => (key === 'backups.manage' ? permissions.backups : permissions.subscriptions) ? 'all' : 'none',
}));
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: appStore.language }),
}));
const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));

import BackupsPage from './BackupsPage';
import RestoreTimePicker, { restoreBounds } from './RestoreTimePicker';
import { backupsApi, type BackupsApi, type BackupsStatus } from './client';

const NOW = new Date('2026-11-12T09:00:00.000Z');
const DEFAULT_RESTORE = '2026-11-12T08:00:00.000Z';
const baseStatus: BackupsStatus = {
  addon: 'off', dailyBackupsDays: 7, monthlyPriceSar: null, subscriptionId: null, addonRequestAvailable: true, requests: [],
};
const fakeApi = (status: BackupsStatus = baseStatus): BackupsApi => ({
  status: vi.fn(async () => status),
  requestAddon: vi.fn(async () => ({})),
  cancelAddon: vi.fn(async () => ({})),
  requestRestore: vi.fn(async () => ({})),
});
const page = (api: BackupsApi, status: BackupsStatus = baseStatus) =>
  <MemoryRouter><BackupsPage api={api} initialStatus={status} now={NOW} /></MemoryRouter>;
const picker = (onChange: (value: string) => void, value = DEFAULT_RESTORE) =>
  <RestoreTimePicker value={value} onChange={onChange} now={NOW} isAr={false} disabled={false} />;
const textOf = (node: ReactTestInstance): string => node.children.map((child) =>
  typeof child === 'string' ? child : textOf(child)).join('');
const buttonNamed = (renderer: ReactTestRenderer, name: string) => {
  const button = renderer.root.findAllByType('button').find((candidate) => textOf(candidate).includes(name));
  if (!button) throw new Error(`Missing button: ${name}`);
  return button;
};
const buttonLabelled = (renderer: ReactTestRenderer, name: string) => {
  const button = renderer.root.findAllByType('button').find((candidate) => candidate.props['aria-label'] === name);
  if (!button) throw new Error(`Missing labelled button: ${name}`);
  return button;
};

beforeEach(() => {
  capability.enabled = false;
  permissions.backups = true;
  permissions.subscriptions = true;
  appStore.language = 'ar';
  rpc.mockReset();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('backups database client', () => {
  it('uses the wallet activation and subscription-cancellation RPCs', async () => {
    rpc.mockResolvedValue({ data: { ok: true }, error: null });
    await backupsApi.requestAddon();
    await backupsApi.cancelAddon('11111111-1111-4111-8111-111111111111');
    expect(rpc).toHaveBeenNthCalledWith(1, 'app_addon_request', { p_item: 'pitr', p_quantity: 1 });
    expect(rpc).toHaveBeenNthCalledWith(2, 'app_subscription_cancel', { p_id: '11111111-1111-4111-8111-111111111111' });
    await backupsApi.requestRestore(DEFAULT_RESTORE, 'synthetic');
    expect(rpc).toHaveBeenNthCalledWith(3, 'app_backups_request', {
      p_action: 'restore', p_restore_to: DEFAULT_RESTORE, p_note: 'synthetic',
    });
    expect(rpc).not.toHaveBeenCalledWith('app_addon_request', { p_item: 'pitr', p_quantity: 0 });
  });
});

describe('Settings → Backups', () => {
  it('is hidden for everyone while the capability is off', () => {
    const api = fakeApi();
    expect(renderToStaticMarkup(page(api))).toBe('');
    expect(api.status).not.toHaveBeenCalled();
  });

  it('uses document direction and keeps only the restore warning bilingual', () => {
    capability.enabled = true;
    const html = renderToStaticMarkup(page(fakeApi()));
    expect(html).not.toContain('<main dir=');
    expect(html.match(/dir="rtl"/g)).toHaveLength(1);
    expect(html.match(/dir="ltr"/g)).toHaveLength(1);
    expect(html).toContain('تستبدل الاستعادة قاعدة البيانات كاملة بحالتها في تلك الدقيقة.');
    expect(html).toContain('A restore replaces the whole database with its state at that minute. Everything after it is lost. Wassel carries it out only after you confirm in writing. Wallet history after that minute is reconciled by Wassel.');
    expect(html).toContain('تتولى واصل تسوية سجل المحفظة بعد تلك الدقيقة.');
    expect(html).toContain('لم يُحدد السعر بعد');
    expect(html).not.toContain('Price not set yet');
    expect(html).not.toMatch(new RegExp('[\\u0660-\\u0669\\u06F0-\\u06F9]'));
  });

  it('renders English through the app store without mixed-language price states', () => {
    capability.enabled = true;
    appStore.language = 'en';
    const html = renderToStaticMarkup(page(fakeApi()));
    expect(html).toContain('<h1 class="text-2xl font-extrabold text-[#302820] sm:text-[28px]">Backups</h1>');
    expect(html).toContain('Price not set yet');
    expect(html).not.toContain('لم يُحدد السعر بعد');
    expect(html).not.toContain('<main dir=');
  });

  it('formats the monthly price with VAT in Arabic and English', () => {
    capability.enabled = true;
    const priced = { ...baseStatus, monthlyPriceSar: 487.5 };
    const arabic = renderToStaticMarkup(page(fakeApi(priced), priced));
    expect(arabic).toContain('<bdi>\u2067\u2066487.50\u2069\u00a0ر.س\u061c\u2069</bdi> شهرياً + ضريبة القيمة المضافة');
    expect(arabic).not.toContain('a month');
    appStore.language = 'en';
    const english = renderToStaticMarkup(page(fakeApi(priced), priced));
    expect(english).toContain('<bdi>SAR\u00a0487.50</bdi> a month, plus VAT');
    expect(english).not.toContain('شهرياً');
  });

  it('keeps the enable button visible, disabled and explained without subscription permission', async () => {
    capability.enabled = true;
    permissions.subscriptions = false;
    const status = { ...baseStatus, monthlyPriceSar: 150 };
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(page(fakeApi(status), status)); });
    const button = buttonNamed(renderer!, 'طلب تفعيل الخدمة');
    expect(button.props.disabled).toBe(true);
    expect(textOf(renderer!.root)).toContain('يجب أن يطلبها مسؤول تقني يملك صلاحية إدارة الاشتراكات.');
    expect(button.findAllByType('span').some((span) => span.props.className === 'text-base' && textOf(span).includes('طلب تفعيل الخدمة'))).toBe(true);
    expect(buttonNamed(renderer!, 'إرسال طلب الاستعادة').findAllByType('span').some((span) => span.props.className === 'text-base')).toBe(true);
    await act(async () => { renderer!.unmount(); });
  });

  it('keeps the enable button disabled with its missing-price reason', async () => {
    capability.enabled = true;
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(page(fakeApi())); });
    expect(buttonNamed(renderer!, 'طلب تفعيل الخدمة').props.disabled).toBe(true);
    expect(textOf(renderer!.root)).toContain('لم يُحدد السعر بعد');
    await act(async () => { renderer!.unmount(); });
  });

  it('shows the unavailable wallet state in the current language only', () => {
    capability.enabled = true;
    appStore.language = 'en';
    const html = renderToStaticMarkup(page(fakeApi(), { ...baseStatus, addonRequestAvailable: false, monthlyPriceSar: 150 }));
    expect(html).toContain('Not available yet');
    expect(html).not.toContain('غير متاح بعد');
  });

  it('says the add-on must be switched on above the restore picker', () => {
    capability.enabled = true;
    appStore.language = 'en';
    const html = renderToStaticMarkup(page(fakeApi(), { ...baseStatus, monthlyPriceSar: 150 }));
    expect(html).toContain('Point-in-time recovery must be switched on first.');
  });

  it('delays the loading skeleton for 300 ms', async () => {
    capability.enabled = true;
    vi.useFakeTimers();
    const api: BackupsApi = { ...fakeApi(), status: vi.fn(() => new Promise<BackupsStatus>(() => {})) };
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(<MemoryRouter><BackupsPage api={api} now={NOW} /></MemoryRouter>); });
    expect(renderer!.root.findAllByProps({ role: 'status' })).toHaveLength(0);
    await act(async () => { vi.advanceTimersByTime(299); });
    expect(renderer!.root.findAllByProps({ role: 'status' })).toHaveLength(0);
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(renderer!.root.findAllByProps({ role: 'status' })).toHaveLength(1);
    await act(async () => { renderer!.unmount(); });
  });

  it('files activation and period-end cancellation through their wallet RPCs', async () => {
    capability.enabled = true;
    const subscriptionId = '11111111-1111-4111-8111-111111111111';
    const activeStatus: BackupsStatus = { ...baseStatus, addon: 'on', monthlyPriceSar: 130, subscriptionId };
    const api = fakeApi(activeStatus);
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(page(api, activeStatus)); });
    await act(async () => { buttonNamed(renderer!, 'إيقاف الخدمة عند نهاية المدة').props.onClick(); });
    expect(api.cancelAddon).toHaveBeenCalledWith(subscriptionId);
    expect(api.requestAddon).not.toHaveBeenCalled();

    const offApi = fakeApi({ ...baseStatus, monthlyPriceSar: 130 });
    await act(async () => { renderer!.unmount(); });
    await act(async () => { renderer = create(page(offApi, { ...baseStatus, monthlyPriceSar: 130 })); });
    await act(async () => { buttonNamed(renderer!, 'طلب تفعيل الخدمة').props.onClick(); });
    expect(offApi.requestAddon).toHaveBeenCalledWith();
    expect(offApi.cancelAddon).not.toHaveBeenCalled();
    await act(async () => { renderer!.unmount(); });
  });

  it('submits only a restore request to the backups RPC', async () => {
    capability.enabled = true;
    const activeStatus: BackupsStatus = { ...baseStatus, addon: 'on', monthlyPriceSar: 130, subscriptionId: '11111111-1111-4111-8111-111111111111' };
    const api = fakeApi(activeStatus);
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(page(api, activeStatus)); });
    await act(async () => { buttonNamed(renderer!, 'إرسال طلب الاستعادة').props.onClick(); });
    expect(api.requestRestore).toHaveBeenCalledWith(DEFAULT_RESTORE, '');
    expect(api.requestAddon).not.toHaveBeenCalled();
    expect(renderer!.root.findAllByType('input')).toHaveLength(0);
    expect(renderer!.root.findAllByType('select')).toHaveLength(0);
    await act(async () => { renderer!.unmount(); });
  });

  it('shows the in-progress phase and its act-by time in B6.3 format', () => {
    capability.enabled = true;
    appStore.language = 'en';
    const status: BackupsStatus = {
      ...baseStatus, addon: 'on', subscriptionId: '11111111-1111-4111-8111-111111111111',
      requests: [{
        id: '22222222-2222-4222-8222-222222222222', action: 'restore', restore_to: DEFAULT_RESTORE,
        requested_at: '2026-11-12T08:30:00.000Z', requested_by_name: 'owner', state: 'requested',
        progress: 'in_progress', decided_at: null, decided_note: null,
      }],
    };
    const html = renderToStaticMarkup(page(fakeApi(status), status));
    expect(html).toContain('In progress');
    expect(html).toContain('Act by <bdi>Thursday 19 November · 11:00 AM</bdi>');
  });

  it('shows operator reasons under refused and cancelled requests', () => {
    capability.enabled = true;
    appStore.language = 'en';
    const common = {
      action: 'restore' as const, restore_to: DEFAULT_RESTORE, requested_at: '2026-11-12T08:30:00.000Z',
      requested_by_name: 'owner', progress: null, decided_at: '2026-11-12T08:45:00.000Z',
    };
    const status: BackupsStatus = {
      ...baseStatus,
      requests: [
        { ...common, id: '22222222-2222-4222-8222-222222222222', state: 'refused', decided_note: 'Synthetic refusal reason' },
        { ...common, id: '33333333-3333-4333-8333-333333333333', state: 'cancelled', decided_note: 'PITR subscription ended' },
      ],
    };
    const html = renderToStaticMarkup(page(fakeApi(status), status));
    expect(html).toContain('Reason:</span> Synthetic refusal reason');
    expect(html).toContain('Reason:</span> Point-in-time recovery ended before this restore was carried out.');
  });
});

describe('restore time picker', () => {
  it('makes 21:00 untappable at noon and never clamps it to a valid time', async () => {
    const onChange = vi.fn();
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(picker(onChange)); });
    const late = buttonNamed(renderer!, '21:00');
    expect(late.props.disabled).toBe(true);
    late.props.onClick();
    expect(onChange).not.toHaveBeenCalled();
    expect(buttonNamed(renderer!, '09:00').props.disabled).toBe(false);
    await act(async () => { renderer!.unmount(); });
  });

  it('uses now minus one minute as the latest choice and disables both stepper boundaries', async () => {
    const bounds = restoreBounds(NOW);
    expect(new Date(bounds.latest).toISOString()).toBe('2026-11-12T08:59:00.000Z');
    expect(new Date(bounds.earliest).toISOString()).toBe('2026-11-05T09:00:00.000Z');
    const onChange = vi.fn();
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(picker(onChange, '2026-11-12T08:59:00.000Z')); });
    expect(buttonLabelled(renderer!, 'Increase minute').props.disabled).toBe(true);
    expect(buttonLabelled(renderer!, 'Increase hour').props.disabled).toBe(true);
    expect(buttonLabelled(renderer!, 'Decrease minute').props.disabled).toBe(false);
    await act(async () => { renderer!.unmount(); });
    await act(async () => { renderer = create(picker(onChange, '2026-11-05T09:00:00.000Z')); });
    expect(buttonLabelled(renderer!, 'Decrease minute').props.disabled).toBe(true);
    expect(buttonLabelled(renderer!, 'Decrease hour').props.disabled).toBe(true);
    expect(buttonLabelled(renderer!, 'Increase minute').props.disabled).toBe(false);
    expect(buttonNamed(renderer!, '09:00').props.disabled).toBe(true);
    expect(buttonNamed(renderer!, '12:00').props.disabled).toBe(false);
    await act(async () => { renderer!.unmount(); });
  });

  it('lists seven selectable dates newest-first and highlights the matching quick pick', async () => {
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(picker(vi.fn())); });
    expect(buttonNamed(renderer!, 'One hour ago').props['aria-pressed']).toBe(true);
    expect(buttonNamed(renderer!, 'Three hours ago').props['aria-pressed']).toBe(false);
    expect(renderer!.root.findAllByType('h3').some((heading) => textOf(heading) === 'Last 7 days')).toBe(true);
    const group = renderer!.root.findAllByType('div').find((node) => node.props.role === 'group' && node.props['aria-label'] === 'Restore day')!;
    const days = group.findAllByType('button');
    expect(days).toHaveLength(7);
    expect(textOf(days[0]!)).toContain('12 Nov');
    expect(textOf(days.at(-1)!)).toContain('6 Nov');
    await act(async () => { renderer!.unmount(); });
  });

  it('allows every selectable day and visibly adjusts only an out-of-range chosen time', async () => {
    const onChange = vi.fn();
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(picker(onChange, '2026-11-11T18:00:00.000Z')); });
    const dayButtons = () => renderer!.root.findAllByType('div').find((node) => node.props.role === 'group' && node.props['aria-label'] === 'Restore day')!.findAllByType('button');
    expect(dayButtons()[0]!.props.disabled).toBe(false);
    await act(async () => { dayButtons()[0]!.props.onClick(); });
    expect(onChange).toHaveBeenCalledWith('2026-11-12T08:59:00.000Z');
    await act(async () => { renderer!.update(picker(onChange, '2026-11-12T08:59:00.000Z')); });
    expect(textOf(renderer!.root)).toContain('Restore to this minute: Thursday 12 November · 11:59 AM');

    onChange.mockClear();
    await act(async () => { renderer!.update(picker(onChange, '2026-11-11T06:00:00.000Z')); });
    await act(async () => { dayButtons()[0]!.props.onClick(); });
    expect(onChange).toHaveBeenCalledWith('2026-11-12T06:00:00.000Z');
    await act(async () => { renderer!.unmount(); });
  });

  it('omits today at midnight when it has no selectable minute', async () => {
    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(<RestoreTimePicker value="2026-11-11T18:00:00.000Z" onChange={vi.fn()} now={new Date('2026-11-11T21:00:00.000Z')} isAr={false} disabled={false} />);
    });
    const group = renderer!.root.findAllByType('div').find((node) => node.props.role === 'group' && node.props['aria-label'] === 'Restore day')!;
    const days = group.findAllByType('button');
    expect(days).toHaveLength(7);
    expect(textOf(days[0]!)).toContain('11 Nov');
    expect(textOf(days.at(-1)!)).toContain('5 Nov');
    expect(textOf(group)).not.toContain('12 Nov');
    await act(async () => { renderer!.unmount(); });
  });
});

describe('backups design-standard source checks', () => {
  const files = [
    'BackupsPage.tsx', 'RestoreTimePicker.tsx', 'client.ts',
    '../../../lib/isolation/backupsAddon.ts',
  ];
  const allowedColors = new Set([
    '#F8F5E9', '#FFFFFF', '#302820', '#6B4226', '#E8D9C0', '#B8734F',
    '#8E2F22', '#F6DED8', '#2F5634', '#E2ECDF', '#8A7A6C',
  ]);
  for (const file of files) {
    it(`${file} uses no forbidden controls, overlays, colours, emoji or Arabic-Indic digits`, () => {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      const nativeInputTypes = [['da', 'te'].join(''), ['datetime', 'local'].join('-'), ['ti', 'me'].join('')];
      const nativeInputPattern = new RegExp(`type\\s*=\\s*['"](?:${nativeInputTypes.join('|')})['"]`);
      const browserDialogNames = [['con', 'firm'], ['al', 'ert'], ['pro', 'mpt']].map((parts) => parts.join(''));
      const browserDialogPattern = new RegExp(`\\b(?:${['win', 'dow'].join('')}\\.)?(?:${browserDialogNames.join('|')})\\s*\\(`);
      expect(source).not.toMatch(nativeInputPattern);
      expect(source).not.toContain(['<', 'select'].join(''));
      expect(source).not.toMatch(browserDialogPattern);
      expect(source).not.toContain(['fixed', 'inset-0'].join(' '));
      expect(source).not.toMatch(new RegExp('[\\u0660-\\u0669\\u06F0-\\u06F9]'));
      expect(source).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(source).not.toContain(['linear', 'gradient'].join('-'));
      for (const [match] of source.matchAll(/#[0-9A-Fa-f]{6}\b/g)) expect(allowedColors.has(match.toUpperCase())).toBe(true);
    });
  }
});
