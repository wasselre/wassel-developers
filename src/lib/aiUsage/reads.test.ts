import React, { useEffect, type DependencyList, type EffectCallback, type ReactElement } from 'react';
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from 'react-router-dom';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AiUsagePage from '@/pages/Settings/AiUsagePage';
import AiInvoicePage from '@/pages/Settings/AiInvoicePage';
import type {
  AiAction,
  AiEstimate,
  AiFeatureUse,
  AiInvoice,
  AiPayment,
  AiStatement,
  AiUsage,
  AiUsageApi,
} from './client';

/*
 * React 18's test renderer does not reliably replay passive effects merely because an element is
 * wrapped in StrictMode. This opt-in instrumentation delegates every registration to the real hook.
 * Only effects owned by one of the two page components, and only during a controlled initial mount,
 * run setup -> cleanup -> setup on the same hook/ref instances. Later renders use the real hook
 * without replay, so this does not manufacture extra effects on updates.
 */
const effectReplay = vi.hoisted(() => ({ active: false }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  interface Owner {
    type?: unknown;
  }
  interface Internals {
    ReactCurrentOwner?: { current?: Owner | null };
  }
  const internals = (actual as unknown as {
    __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: Internals;
  }).__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
  const instrumentedUseEffect = (effect: EffectCallback, deps?: DependencyList): void => {
    const owner = internals?.ReactCurrentOwner?.current ?? null;
    const isPage = owner?.type === AiUsagePage || owner?.type === AiInvoicePage;
    if (!effectReplay.active || !owner || !isPage) {
      actual.useEffect(effect, deps);
      return;
    }
    actual.useEffect(() => {
      const firstCleanup = effect();
      if (firstCleanup) firstCleanup();
      return effect();
    }, deps);
  };
  return {
    ...actual,
    useEffect: instrumentedUseEffect,
    default: { ...actual, useEffect: instrumentedUseEffect },
  };
});

const store = vi.hoisted(() => ({
  language: 'en' as 'en' | 'ar',
  billingMode: 'ai_postpaid',
  billingModeError: false,
  canPay: true,
  payService: true,
  toasts: [] as { message: string; tone: string }[],
}));

vi.mock('@/stores/appStore', () => {
  interface StoreState {
    language: 'en' | 'ar';
    addToast: (message: string, tone: string) => void;
  }
  const state: StoreState = {
    get language() { return store.language; },
    addToast: (message, tone) => { store.toasts.push({ message, tone }); },
  };
  const useAppStore = <T,>(selector: (value: StoreState) => T): T => selector(state);
  useAppStore.getState = () => state;
  return { useAppStore };
});

vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/billing/pay' ? store.payService : true }));
vi.mock('@/lib/access/useAccess', () => ({ useCan: () => (store.canPay ? 'all' : 'none'), useHas: () => store.canPay }));
vi.mock('@/pages/Settings/components/BackToSettings', () => ({ default: () => null }));

// These Node race tests retain a controlled picker/overlay seam; actual shared controls,
// focus and layout are exercised by the isolated real-component browser driver.
vi.mock('@/components/ui/standard/Button', () => ({ IconButton: ({ label, onClick }: any) => React.createElement('button', { 'aria-label': label, onClick }), Button: ({ children, busy, disabled, disabledReason, result: _result, onResultEnd: _end, icon, tone: _tone, fullWidth: _full, savable: _savable, ...props }: any) => React.createElement('button', { ...props, disabled: busy || disabled || Boolean(disabledReason) }, icon, children) }));
vi.mock('@/components/ui/standard/Field', () => ({
  TextField: ({ label, value, onChange, inputMode, error, disabled, placeholder }: any) => React.createElement('label', null, label, React.createElement('input', { value, inputMode, disabled, placeholder, 'aria-label': label, 'aria-invalid': error ? true : undefined, 'aria-describedby': error ? 'synthetic-field-error' : undefined, onChange: (event: any) => onChange(event.target.value) }), error && React.createElement('span', { id: 'synthetic-field-error', role: 'alert' }, error)),
  Tick: ({ label, checked, onChange, disabled }: any) => React.createElement('label', null, React.createElement('input', { type: 'checkbox', checked, disabled, onChange: (event: any) => onChange(event.target.checked) }), label),
}));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));
vi.mock('@/components/ui/standard/Overlay', () => ({ Overlay: ({ open, title, children, primary, secondary }: any) => !open ? null : React.createElement('div', { role: 'dialog' }, React.createElement('h2', null, title), children,
  primary && React.createElement('button', { disabled: primary.busy, onClick: primary.onClick }, primary.label),
  secondary && React.createElement('button', { disabled: Boolean(secondary.disabledReason), onClick: secondary.onClick }, secondary.label)) }));
vi.mock('@/components/ui/standard/States', () => ({ LoadingShapes: () => React.createElement('p', { role: 'status' }, 'Loading…') }));
vi.mock('@/components/ui/standard/ChoiceButtons', () => ({ ChoiceButtons: ({ label, value, options, onChange }: any) => React.createElement('select', { 'aria-label': label, value, onChange: (event: any) => onChange(event.target.value) }, options.map((option: any) => React.createElement('option', { key: option.value, value: option.value }, option.label))) }));
vi.mock('@/components/ui/standard/SearchPicker', () => ({ SearchPicker: ({ label, value, options, onChange }: any) => React.createElement('select', { 'aria-label': label, value, onChange: (event: any) => onChange(event.target.value) }, options.map((option: any) => React.createElement('option', { key: option.value, value: option.value }, option.label))) }));

type ApiMethod = keyof AiUsageApi;
interface Pending {
  name: ApiMethod;
  args: readonly unknown[];
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  done: boolean;
}

class FakeApi {
  readonly calls: Pending[] = [];

  private defer<T>(name: ApiMethod, args: readonly unknown[]): Promise<T> {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    this.calls.push({
      name,
      args,
      resolve: (value) => resolve(value as T),
      reject,
      done: false,
    });
    return promise;
  }

  readonly api: AiUsageApi = {
    load: (month) => this.defer<AiUsage>('load', [month]),
    billingMode: () => store.billingModeError
      ? Promise.reject(new Error('synthetic billing-mode failure'))
      : Promise.resolve(store.billingMode),
    actions: (month, feature, userId, before, limit) =>
      this.defer<AiAction[]>('actions', [month, feature, userId, before, limit]),
    saveSettings: (ceiling, shares, people, version) =>
      this.defer<AiUsage>('saveSettings', [ceiling, shares, people, version]),
    setFeature: (feature, on) => this.defer<AiUsage>('setFeature', [feature, on]),
    invoice: (id) => this.defer<AiInvoice>('invoice', [id]),
    statement: (month) => this.defer<AiStatement>('statement', [month]),
    estimate: (feature, units) => this.defer<AiEstimate>('estimate', [feature, units]),
    paymentStatus: (id) => this.defer<AiPayment>('paymentStatus', [id]),
    startTopup: (amount) => this.defer<{ payment_id: string; url: string }>('startTopup', [amount]),
    payInvoice: (id) => this.defer<{ payment_id: string; url: string }>('payInvoice', [id]),
    confirmPayment: (id) => this.defer<AiPayment>('confirmPayment', [id]),
  };

  count(name: ApiMethod): number {
    return this.calls.filter((call) => call.name === name).length;
  }

  next(name: ApiMethod, predicate: (call: Pending) => boolean = () => true): Pending {
    const call = this.calls.find((candidate) => candidate.name === name && !candidate.done && predicate(candidate));
    if (!call) {
      throw new Error(`No pending ${name}; calls=${this.calls.map((item) => `${item.name}:${item.done}`).join(',')}`);
    }
    return call;
  }
}

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const feature = (key: string): AiFeatureUse => ({
  key,
  label_en: key,
  label_ar: key,
  state: 'on',
  paused_reason: null,
  paused_at: null,
  retry_at: null,
  blocked: null,
  calls: 0,
  sar: 0,
  failed: 0,
  waiting: 0,
});

const BASE_USAGE: AiUsage = {
  month: '2026-11-01',
  current_month: '2026-11-01',
  is_current: true,
  closed: false,
  time_zone: 'Asia/Riyadh',
  plan: { key: 'base', label_en: 'Base', label_ar: 'Base' },
  allowance_sar: 300,
  ceiling_sar: 300,
  admin_ceiling_sar: 300,
  ceiling_is_allowance: true,
  prepaid_sar: 0,
  used_sar: 0,
  held_sar: 0,
  remaining_sar: 300,
  budget_state: 'open',
  reached_at: null,
  vat_pct: 15,
  over_sar: 0,
  from_credit_sar: 0,
  extra_sar: 0,
  absorbed_sar: 0,
  max_extra_sar: 0,
  waiting: {},
  provider_ceiling_sar: null,
  admins: [{ name_en: 'Synthetic admin', name_ar: 'Synthetic admin' }],
  support: {},
  calls: { billable: 0, failed: 0, unknown: 0, free: 0, refused: 0, priced_late: 0 },
  features: [feature('translation'), feature('client_summary')],
  people: [],
  days: [],
  months: ['2026-11-01', '2026-10-01', '2026-09-01'].map((month) => ({
    month,
    used_sar: 0,
    allowance_sar: 300,
    closed: month !== '2026-11-01',
    extra_sar: 0,
    from_credit_sar: 0,
    absorbed_sar: 0,
    invoice: null,
  })),
  invoice: null,
  open_invoices: [],
  can_manage: true,
  can_pay: false,
  push_on: false,
  topup: { min_sar: 50, max_sar: 20000 },
  settings: { ceiling_sar: null, alert_pcts: [50, 80, 100], alert_user_ids: [], version: 1, people: [] },
};

const usage = (patch: Partial<AiUsage> = {}): AiUsage => ({ ...clone(BASE_USAGE), ...patch });

const invoice = (id: string, number = `SYNTHETIC-INVOICE-${id}`): AiInvoice => ({
  id,
  number,
  month: '2026-11-01',
  status: 'issued',
  issued_at: '2026-11-01T00:00:00Z',
  due_on: '2026-11-30',
  currency: 'SAR',
  net_sar: 90,
  vat_pct: 15,
  vat_sar: 13.5,
  total_sar: 103.5,
  lines: [{
    description_en: 'Synthetic AI use',
    description_ar: 'Synthetic AI use',
    quantity: 1,
    unit_sar: 90,
    net_sar: 90,
  }],
  issuer: {},
  buyer: {},
  connector_status: 'not_connected',
  connector_url: null,
  credit_note_ref: null,
  credit_note_url: null,
  credit_note_at: null,
  paid_at: null,
  paid_method: null,
  statement: null,
  can_pay: true,
});

const action = (label: string, n = 1): AiAction => ({
  id: `${label}-${n}`,
  at: `2026-11-04T10:${String(n % 60).padStart(2, '0')}:00Z`,
  feature: 'translation',
  feature_en: label,
  feature_ar: label,
  user_id: null,
  name_en: null,
  name_ar: null,
  operation: null,
  class: 'billable',
  sar: 0.01,
});

const payment = (status: AiPayment['status']): AiPayment => ({
  id: 'synthetic-payment',
  purpose: 'topup',
  status,
  amount_sar: 50,
  vat_sar: 7.5,
  total_sar: 57.5,
  paid_at: status === 'paid' ? '2026-11-04T12:00:00Z' : null,
  invoice_id: null,
});

async function settle<T>(call: Pending, value: T): Promise<void> {
  call.done = true;
  await act(async () => {
    call.resolve(value);
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function fail(call: Pending, message: string): Promise<void> {
  call.done = true;
  await act(async () => {
    call.reject(new Error(message));
    await Promise.resolve();
    await Promise.resolve();
  });
}

let navigate: NavigateFunction | null = null;
function Navigator(): null {
  const current = useNavigate();
  useEffect(() => { navigate = current; }, [current]);
  return null;
}

function routerTree(api: AiUsageApi, entry: string): ReactElement {
  return React.createElement(
    MemoryRouter,
    { initialEntries: [entry] },
    React.createElement(Navigator),
    React.createElement(
      Routes,
      null,
      React.createElement(Route, {
        path: '/settings/ai-usage',
        element: React.createElement(AiUsagePage, { api }),
      }),
      React.createElement(Route, {
        path: '/settings/ai-usage/invoice/:id',
        element: React.createElement(AiInvoicePage, { api }),
      }),
    ),
  );
}

const nodeText = (node: ReactTestInstance): string => node.children.map((child) => {
  if (typeof child === 'string' || typeof child === 'number') return String(child);
  return nodeText(child);
}).join('');

class MountedPage {
  private mounted = true;

  constructor(
    readonly fake: FakeApi,
    readonly renderer: ReactTestRenderer,
    private tree: ReactElement,
  ) {}

  text(): string {
    return this.renderer.root
      .findAll((node) => typeof node.type === 'string')
      .flatMap((node) => node.children.filter((child) => typeof child === 'string' || typeof child === 'number'))
      .join(' ');
  }

  hosts(type: string): ReactTestInstance[] {
    return this.renderer.root.findAll((node) => node.type === type);
  }

  button(label: string): ReactTestInstance {
    const found = this.hosts('button').find((node) =>
      nodeText(node).trim() === label || node.props['aria-label'] === label);
    if (!found) throw new Error(`Missing button ${label}; visible=${this.text().slice(-600)}`);
    return found;
  }

  select(label: string): ReactTestInstance {
    const found = this.hosts('select').find((node) => node.props['aria-label'] === label);
    if (!found) throw new Error(`Missing select ${label}`);
    return found;
  }

  ceilingInput(): ReactTestInstance {
    const found = this.hosts('input').find((node) => node.props.inputMode === 'decimal');
    if (!found) throw new Error('Missing ceiling input');
    return found;
  }

  alerts(): ReactTestInstance[] {
    return this.renderer.root.findAll((node) => typeof node.type === 'string' && node.props.role === 'alert');
  }

  async click(label: string): Promise<void> {
    const target = this.button(label);
    const handler = target.props.onClick as (() => void) | undefined;
    await act(async () => {
      handler?.();
      await Promise.resolve();
    });
  }

  async change(target: ReactTestInstance, value: string): Promise<void> {
    const handler = target.props.onChange as ((event: { target: { value: string } }) => void) | undefined;
    if (!handler) throw new Error('The held control has no change handler');
    await act(async () => {
      handler({ target: { value } });
      await Promise.resolve();
    });
  }

  async go(path: string): Promise<void> {
    if (!navigate) throw new Error('Navigator is not mounted');
    await act(async () => {
      navigate?.(path);
      await Promise.resolve();
    });
  }

  async update(tree = this.tree): Promise<void> {
    this.tree = tree;
    await act(async () => {
      this.renderer.update(tree);
      await Promise.resolve();
    });
  }

  async replaceApi(fake: FakeApi, entry: string): Promise<void> {
    await this.update(routerTree(fake.api, entry));
  }

  async unmount(): Promise<void> {
    if (!this.mounted) return;
    this.mounted = false;
    await act(async () => {
      this.renderer.unmount();
      await Promise.resolve();
    });
  }
}

const mounted: MountedPage[] = [];

async function mount(kind: 'usage' | 'invoice', query = '', replay = false): Promise<MountedPage> {
  const fake = new FakeApi();
  const entry = kind === 'invoice' ? '/settings/ai-usage/invoice/A' : `/settings/ai-usage${query}`;
  const tree = routerTree(fake.api, entry);
  effectReplay.active = replay;
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => {
      renderer = create(tree);
      await Promise.resolve();
    });
  } finally {
    effectReplay.active = false;
  }
  const page = new MountedPage(fake, renderer, tree);
  mounted.push(page);
  return page;
}

async function boot(rows: AiAction[] = []): Promise<MountedPage> {
  const page = await mount('usage');
  await settle(page.fake.next('load'), usage());
  await settle(page.fake.next('actions'), rows);
  return page;
}

let printMock: ReturnType<typeof vi.fn>;
let assignMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  store.language = 'en';
  store.billingMode = 'ai_postpaid';
  store.billingModeError = false;
  store.payService = true;
  store.canPay = true;
  store.toasts = [];
  navigate = null;
  effectReplay.active = false;
  printMock = vi.fn();
  assignMock = vi.fn();
  vi.stubGlobal('window', { print: printMock, location: { assign: assignMock }, setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args), clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer) });
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('document', { getElementById: vi.fn(() => null) });
  vi.stubGlobal('fetch', vi.fn(async () => {
    throw new Error('Unexpected network access in the AI billing component tests');
  }));
});

afterEach(async () => {
  effectReplay.active = false;
  for (const page of mounted.splice(0)) await page.unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  store.language = 'en';
  navigate = null;
});

describe('actual AI billing pages and read ownership', () => {
  const summarySection = (page: MountedPage, title: string): ReactTestInstance => {
    const section = page.hosts('section').find((candidate) =>
      candidate.findAllByType('h2').some((heading) => nodeText(heading).includes(title)));
    if (!section) throw new Error(`Missing actual summary section ${title}`);
    return section;
  };

  const summaryLines = (section: ReactTestInstance): string[] =>
    [...section.findAllByType('li'), ...section.findAllByType('p')].map((node) => nodeText(node).trim());

  const figureTile = (section: ReactTestInstance, label: string): ReactTestInstance => {
    const hostLabel = section.findAllByType('div').find((node) =>
      node.children.some((child) => typeof child === 'string' && child.trim() === label));
    const tile = hostLabel?.parent;
    if (!hostLabel || !tile || typeof tile.type !== 'string') throw new Error(`Missing actual figure tile ${label}`);
    return tile;
  };

  const summaryMoney = (value: number, arabic: boolean): RegExp =>
    arabic ? new RegExp(`(?:^|[^\\d.])${value}(?:[.,]00)?\\u2069\\u00a0ر\\.س\\u061c`) : new RegExp(`SAR\\u00a0${value}(?:[.,]00)?(?![.,]?\\d)`);

  const hasMonthlyPromise = (lines: string[], value: number, arabic: boolean): boolean => lines.some((line) => {
    return arabic
      ? new RegExp(`يتوقف الذكاء الاصطناعي[\\s\\u00a0]+عند[\\s\\u00a0\\u2066\\u2067]*${value}(?:[.,]00)?\\u2069?[\\s\\u00a0]+ر\\.س\\u061c?\\u2069?[\\s\\u00a0]+كل شهر`).test(line)
      : new RegExp(`\\bAI pauses at[\\s\\u00a0]+SAR[\\s\\u00a0]+${value}(?:[.,]00)?[\\s\\u00a0]+(?:each|every) month\\b`, 'i').test(line);
  });

  const currentCreditUsage = (): AiUsage => usage({
    allowance_sar: 300,
    admin_ceiling_sar: 350,
    ceiling_sar: 450,
    prepaid_sar: 100,
    ceiling_is_allowance: false,
    used_sar: 50,
    remaining_sar: 400,
    budget_state: 'open',
    from_credit_sar: 0,
    extra_sar: 0,
    max_extra_sar: 50,
    provider_ceiling_sar: 360,
    settings: { ceiling_sar: 350, alert_pcts: [50, 80, 100], alert_user_ids: [], version: 1, people: [] },
  });

  it.each([
    { language: 'en' as const, title: 'This month', ceiling: 'Ceiling' },
    { language: 'ar' as const, title: 'هذا الشهر', ceiling: 'السقف' },
  ])('summary distinguishes recurring raw 350 from current 450 including credit in $language', async ({ language, title, ceiling }) => {
    store.language = language;
    const arabic = language === 'ar';
    const page = await mount('usage');
    await settle(page.fake.next('load'), currentCreditUsage());
    await settle(page.fake.next('actions'), []);
    const section = summarySection(page, title);
    const tileText = nodeText(figureTile(section, ceiling));
    expect(tileText).toMatch(summaryMoney(450, arabic));
    expect(tileText).toMatch(summaryMoney(100, arabic));
    expect(tileText).toMatch(arabic ? /يشمل.*رصيد/ : /includes.*credit/i);
    const lines = summaryLines(section);
    expect(lines.some((line) => summaryMoney(360, arabic).test(line) && (arabic ? /وصل/ : /Wassel/).test(line))).toBe(true);
    expect(lines.some((line) => summaryMoney(350, arabic).test(line)
      && (arabic ? /المتكرر|المضبوط/ : /configured|recurring/i).test(line))).toBe(true);
    expect(lines.some((line) => arabic
      ? /الأشهر التالية/.test(line) && /الرصيد المتبقي/.test(line) && /تعتمد|يتوقف/.test(line)
      : /future monthly/i.test(line) && /credit remaining/i.test(line) && /depend/i.test(line))).toBe(true);
    expect(hasMonthlyPromise(lines, 450, arabic)).toBe(false);
    expect(page.fake.calls.map((call) => call.name)).toEqual(['load', 'actions']);
  });

  it.each([
    { language: 'en' as const, title: 'This month', ceiling: 'Ceiling' },
    { language: 'ar' as const, title: 'هذا الشهر', ceiling: 'السقف' },
  ])('summary distinguishes allowance configuration from current empty-ceiling credit budget in $language', async ({ language, title, ceiling }) => {
    store.language = language;
    const arabic = language === 'ar';
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage({
      admin_ceiling_sar: 300, ceiling_sar: 400, prepaid_sar: 100, ceiling_is_allowance: true,
      used_sar: 50, remaining_sar: 350, max_extra_sar: 0, provider_ceiling_sar: 360,
    }));
    await settle(page.fake.next('actions'), []);
    const section = summarySection(page, title);
    const tileText = nodeText(figureTile(section, ceiling));
    expect(tileText).toMatch(summaryMoney(400, arabic));
    expect(tileText).toMatch(summaryMoney(100, arabic));
    expect(tileText).toMatch(arabic ? /يشمل.*رصيد/ : /includes.*credit/i);
    const lines = summaryLines(section);
    expect(lines.some((line) => summaryMoney(300, arabic).test(line)
      && (arabic ? /المتكرر|المضبوط|المشمول/ : /configured|recurring|allowance/i).test(line)
      && summaryMoney(400, arabic).test(line))).toBe(true);
    expect(lines.some((line) => arabic
      ? /الأشهر التالية/.test(line) && /الرصيد المتبقي/.test(line)
      : /future monthly/i.test(line) && /credit remaining/i.test(line) && /depend/i.test(line))).toBe(true);
    expect(hasMonthlyPromise(lines, 400, arabic)).toBe(false);
  });

  it.each([
    { language: 'en' as const, title: 'This month', ceiling: 'Ceiling' },
    { language: 'ar' as const, title: 'هذا الشهر', ceiling: 'السقف' },
  ])('summary keeps credit out of a below-allowance current ceiling in $language', async ({ language, title, ceiling }) => {
    store.language = language;
    const arabic = language === 'ar';
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage({
      admin_ceiling_sar: 250, ceiling_sar: 250, prepaid_sar: 100, ceiling_is_allowance: false,
      used_sar: 50, remaining_sar: 200, max_extra_sar: 0, provider_ceiling_sar: 360,
      settings: { ceiling_sar: 250, alert_pcts: [50, 80, 100], alert_user_ids: [], version: 1, people: [] },
    }));
    await settle(page.fake.next('actions'), []);
    const section = summarySection(page, title);
    const tileText = nodeText(figureTile(section, ceiling));
    expect(tileText).toMatch(summaryMoney(250, arabic));
    expect(tileText).not.toMatch(summaryMoney(100, arabic));
    expect(tileText).not.toMatch(arabic ? /يشمل.*رصيد/ : /includes.*credit/i);
    const lines = summaryLines(section);
    const creditLine = lines.find((line) => summaryMoney(100, arabic).test(line)
      && (arabic ? /الرصيد/.test(line) : /credit/i.test(line)));
    expect(creditLine).toBeDefined();
    expect(creditLine!).toMatch(arabic ? /لا يُضاف|أقل من المشمول|لا يرفع/ : /not added|below the allowance|does not raise/i);
    expect(lines.some((line) => summaryMoney(100, arabic).test(line)
      && !(arabic ? /لا|ليس|لن|غير|دون/.test(line) : /\b(?:not|never|no|without|does not)\b/i.test(line))
      && (arabic ? /يرفع السقف/.test(line) : /raises (?:the ceiling|this month's current budget)/i.test(line)))).toBe(false);
  });

  it.each([
    { language: 'en' as const, title: 'Ceiling and alerts' },
    { language: 'ar' as const, title: 'السقف والتنبيهات' },
  ])('explains a no-credit configured ceiling below the allowance without promising post-allowance use in $language', async ({ language, title }) => {
    store.language = language;
    const arabic = language === 'ar';
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage({
      admin_ceiling_sar: 250, ceiling_sar: 250, prepaid_sar: 0, ceiling_is_allowance: false,
      used_sar: 50, remaining_sar: 200, max_extra_sar: 0,
      settings: { ceiling_sar: 250, alert_pcts: [50, 80, 100], alert_user_ids: [], version: 1, people: [] },
    }));
    await settle(page.fake.next('actions'), []);
    const introduction = summarySection(page, title).findAllByType('p').map((node) => nodeText(node))[0] ?? '';
    expect(introduction).toMatch(summaryMoney(250, arabic));
    expect(introduction).toMatch(summaryMoney(300, arabic));
    expect(introduction).toMatch(arabic ? /أقل من المشمول/ : /below the allowance/i);
    expect(introduction).toMatch(arabic ? /يتوقف الذكاء الاصطناعي عند السقف المضبوط/ : /AI pauses at the configured ceiling/i);
    expect(introduction).not.toMatch(arabic ? /يستمر الاستخدام بعد المشمول/ : /Use beyond the allowance/i);
  });

  it.each([
    { language: 'en' as const, monthLabel: 'Month', title: 'October', used: 'Used', included: 'Included in the plan', beyond: 'Beyond the allowance' },
    { language: 'ar' as const, monthLabel: 'الشهر', title: 'أكتوبر', used: 'المستخدم', included: 'المشمول في الباقة', beyond: 'بعد المشمول' },
  ])('historical summary shows paid credit 25 rather than the current balance 100 in $language', async ({ language, monthLabel, title, used, included, beyond }) => {
    store.language = language;
    const arabic = language === 'ar';
    const page = await mount('usage');
    await settle(page.fake.next('load'), currentCreditUsage());
    await settle(page.fake.next('actions'), []);
    await page.change(page.select(monthLabel), '2026-10-01');
    const historicalLoad = page.fake.next('load');
    expect(historicalLoad.args).toEqual(['2026-10-01']);
    await settle(historicalLoad, usage({
      month: '2026-10-01', is_current: false, closed: true, used_sar: 425, over_sar: 125,
      from_credit_sar: 25, extra_sar: 100, absorbed_sar: 0, prepaid_sar: 100,
      ceiling_sar: null, remaining_sar: null, budget_state: null, max_extra_sar: null,
    }));
    await settle(page.fake.next('actions', (call) => call.args[0] === '2026-10-01'), []);
    const section = summarySection(page, title);
    expect(nodeText(figureTile(section, used))).toMatch(summaryMoney(425, arabic));
    expect(nodeText(figureTile(section, included))).toMatch(summaryMoney(300, arabic));
    expect(nodeText(figureTile(section, beyond))).toMatch(summaryMoney(125, arabic));
    const lines = summaryLines(section);
    expect(lines.some((line) => summaryMoney(100, arabic).test(line)
      && (arabic ? /المفوتر:/.test(line) : /Invoiced:/i.test(line)))).toBe(true);
    const paidCredit = lines.find((line) => summaryMoney(25, arabic).test(line)
      && (arabic ? /دُفع من الرصيد/.test(line) : /Paid from prepaid credit/i.test(line)));
    expect(paidCredit).toBeDefined();
    const creditLines = lines.filter((line) => arabic ? /الرصيد/.test(line) : /credit/i.test(line));
    expect(creditLines.some((line) => summaryMoney(100, arabic).test(line))).toBe(false);
    expect(creditLines.some((line) => arabic ? /الرصيد المتاح|يبقى من شهر لآخر/.test(line) : /Available prepaid|stays from month to month/i.test(line))).toBe(false);
  });

  it('keeps dormant top-up and payment-return copy conditional without starting a payment', async () => {
    const belowAllowance = (prepaid: number): AiUsage => usage({
      admin_ceiling_sar: 250, ceiling_sar: 250, prepaid_sar: prepaid, ceiling_is_allowance: false,
      used_sar: 50, remaining_sar: 200, max_extra_sar: 0, provider_ceiling_sar: 360, can_pay: true,
      settings: { ceiling_sar: 250, alert_pcts: [50, 80, 100], alert_user_ids: [], version: 1, people: [] },
    });
    const page = await mount('usage', '?payment=synthetic-payment');
    await settle(page.fake.next('load'), belowAllowance(100));
    await settle(page.fake.next('actions'), []);
    const topUp = summarySection(page, 'Add AI credit by card');
    const hint = summaryLines(topUp).join(' ');
    expect(hint).toMatch(/at least the allowance|at or above the allowance/i);
    expect(hint).toMatch(/below the allowance[^.]*not added|not added[^.]*below the allowance/i);
    expect(hint).toMatch(/Unused credit remains/i);
    const confirmation = page.fake.next('confirmPayment');
    expect(confirmation.args).toEqual(['synthetic-payment']);
    await settle(confirmation, payment('paid'));
    const refresh = page.fake.next('load');
    expect(refresh.args).toEqual([null]);
    await settle(refresh, belowAllowance(150));
    await settle(page.fake.next('actions'), []);
    const status = page.hosts('p').find((node) => node.props.role === 'status' && /Payment received/.test(nodeText(node)));
    expect(status).toBeDefined();
    expect(nodeText(status!)).toMatch(summaryMoney(50, false));
    expect(nodeText(status!)).toMatch(/credit added/i);
    expect(nodeText(status!)).not.toMatch(/ceiling.*(?:raised|increased)|(?:raised|increased).*ceiling/i);
    const tileText = nodeText(figureTile(summarySection(page, 'This month'), 'Ceiling'));
    expect(tileText).toMatch(summaryMoney(250, false));
    expect(tileText).not.toMatch(summaryMoney(150, false));
    expect(summaryLines(summarySection(page, 'Add AI credit by card')).join(' ')).toMatch(/below the allowance[^.]*not added/i);
    expect(page.fake.count('confirmPayment')).toBe(1);
    expect(page.fake.count('startTopup')).toBe(0);
    expect(page.fake.count('payInvoice')).toBe(0);
  });

  const lowerCreditUsage = (): AiUsage => usage({
    allowance_sar: 300,
    prepaid_sar: 100,
    admin_ceiling_sar: 300,
    ceiling_sar: 400,
    ceiling_is_allowance: false,
    used_sar: 409.5,
    remaining_sar: 0,
    budget_state: 'closed',
    from_credit_sar: 100,
    extra_sar: 9.5,
    max_extra_sar: 300,
    settings: { ceiling_sar: 300, alert_pcts: [50, 80, 100], alert_user_ids: [], version: 1, people: [] },
    provider_ceiling_sar: 360,
  });

  const ceilingSection = (page: MountedPage): ReactTestInstance => {
    const section = page.hosts('section').find((candidate) =>
      candidate.findAllByType('h2').some((heading) => nodeText(heading) === 'Ceiling and alerts'));
    if (!section) throw new Error('Missing editable Ceiling and alerts section');
    return section;
  };

  const ceilingParagraphs = (page: MountedPage): string[] =>
    ceilingSection(page).findAllByType('p').map((node) => nodeText(node).trim());

  it('distinguishes recurring raw 350 from the current credit-inclusive 450 budget and provider coverage', async () => {
    const page = await mount('usage');
    await settle(page.fake.next('load'), lowerCreditUsage());
    await settle(page.fake.next('actions'), []);

    await page.change(page.ceilingInput(), '350');
    const paragraphs = ceilingParagraphs(page);
    const recurring = paragraphs.find((text) => /each month|every month|recurring|configured monthly(?: setting)?/i.test(text) && /SAR\s*350(?:[.,]00)?(?![.,]?\d)/.test(text));
    expect(recurring).toBeDefined();
    const current = paragraphs.find((text) => /this month|current/i.test(text) && /SAR\s*450(?:[.,]00)?(?![.,]?\d)/.test(text)
      && /credit/i.test(text) && /SAR\s*100(?:[.,]00)?(?![.,]?\d)/.test(text));
    expect(current).toBeDefined();
    expect(current).toMatch(/credit/i);
    expect(current).toMatch(/SAR\s*100(?:[.,]00)?(?![.,]?\d)/);
    const provider = paragraphs.find((text) => /Wassel/.test(text) && /SAR\s*360(?:[.,]00)?(?![.,]?\d)/.test(text));
    expect(provider).toBeDefined();
    expect(provider).toMatch(/SAR\s*450(?:[.,]00)?(?![.,]?\d)/);
    expect(paragraphs.some((text) => /enter more than/i.test(text))).toBe(false);
    expect(paragraphs.some((text) => /this month|current/i.test(text) && /pauses?|stops?/i.test(text)
      && /SAR\s*350(?:[.,]00)?(?![.,]?\d)/.test(text) && !/SAR\s*450(?:[.,]00)?(?![.,]?\d)/.test(text))).toBe(false);
    expect(page.fake.calls.map((call) => call.name)).toEqual(['load', 'actions']);
    expect(page.fake.count('saveSettings')).toBe(0);
  });

  it('uses raw 250 without adding credit and keeps below-used guidance while withholding draft provider warning', async () => {
    const page = await mount('usage');
    await settle(page.fake.next('load'), lowerCreditUsage());
    await settle(page.fake.next('actions'), []);

    await page.change(page.ceilingInput(), '250');
    const paragraphs = ceilingParagraphs(page);
    const current = paragraphs.find((text) => /this month|current/i.test(text) && /SAR\s*250(?:[.,]00)?(?![.,]?\d)/.test(text));
    expect(current).toBeDefined();
    expect(current).not.toMatch(/SAR\s*350(?:[.,]00)?(?![.,]?\d)/);
    expect(paragraphs.some((text) => /each month|every month|recurring/i.test(text)
      && /SAR\s*250(?:[.,]00)?(?![.,]?\d)/.test(text))).toBe(true);
    expect(paragraphs.some((text) => /Wassel/.test(text) && /360/.test(text))).toBe(false);
    const belowUsed = paragraphs.find((text) => /is already used this month/.test(text));
    expect(belowUsed).toMatch(/SAR\s*409[.,]50?/);
    expect(belowUsed).toMatch(/enter more than|higher configured ceiling/i);
    expect(belowUsed).toMatch(/SAR\s*250(?:[.,]00)?(?![.,]?\d)/);
    expect(page.fake.count('saveSettings')).toBe(0);
  });

  it('treats an empty recurring ceiling as allowance raw 300 but discloses current credit-inclusive 400', async () => {
    const page = await mount('usage');
    await settle(page.fake.next('load'), lowerCreditUsage());
    await settle(page.fake.next('actions'), []);

    await page.change(page.ceilingInput(), '');
    expect(page.ceilingInput().props.value).toBe('');
    const paragraphs = ceilingParagraphs(page);
    const current = paragraphs.find((text) => /this month|current/i.test(text) && /SAR\s*400(?:[.,]00)?(?![.,]?\d)/.test(text)
      && /credit/i.test(text) && /SAR\s*100(?:[.,]00)?(?![.,]?\d)/.test(text));
    expect(current).toBeDefined();
    expect(current).toMatch(/credit/i);
    expect(current).toMatch(/SAR\s*100(?:[.,]00)?(?![.,]?\d)/);
    const provider = paragraphs.find((text) => /Wassel/.test(text) && /SAR\s*360(?:[.,]00)?(?![.,]?\d)/.test(text));
    expect(provider).toMatch(/SAR\s*400(?:[.,]00)?(?![.,]?\d)/);
    expect(paragraphs.some((text) => /this month|current/i.test(text) && /pauses?|stops?/i.test(text)
      && /SAR\s*300(?:[.,]00)?(?![.,]?\d)/.test(text) && !/SAR\s*400(?:[.,]00)?(?![.,]?\d)/.test(text))).toBe(false);
    expect(page.fake.count('saveSettings')).toBe(0);
  });

  it('bases a prospective postpaid maximum on raw 350 rather than the credit-inclusive current 450', async () => {
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage({
      prepaid_sar: 100,
      admin_ceiling_sar: 300,
      ceiling_sar: 400,
      ceiling_is_allowance: false,
      used_sar: 0,
      remaining_sar: 400,
      budget_state: 'open',
      from_credit_sar: 0,
      extra_sar: 0,
      max_extra_sar: 0,
      provider_ceiling_sar: null,
      settings: { ceiling_sar: null, alert_pcts: [50, 80, 100], alert_user_ids: [], version: 1, people: [] },
    }));
    await settle(page.fake.next('actions'), []);

    await page.change(page.ceilingInput(), '350');
    const paragraphs = ceilingParagraphs(page);
    const maximum = paragraphs.find((text) => /approved maximum|maximum beyond the allowance|postpaid maximum/i.test(text));
    expect(maximum).toBeDefined();
    expect(maximum).toMatch(/SAR\s*50(?:[.,]00)?(?![.,]?\d)/);
    expect(maximum).toMatch(/SAR\s*57[.,]50[\s\S]*with VAT|with VAT[\s\S]*SAR\s*57[.,]50/);
    expect(maximum).not.toMatch(/SAR\s*150(?:[.,]00)?(?![.,]?\d)|SAR\s*172[.,]50/);
    const current = paragraphs.find((text) => /this month|current/i.test(text) && /SAR\s*450(?:[.,]00)?(?![.,]?\d)/.test(text));
    expect(current).toBeDefined();
    expect(current).toMatch(/credit/i);
    expect(page.fake.count('saveSettings')).toBe(0);
  });

  it('saves raw 350 and scopes the authoritative saved provider warning to current 450 without recurring-credit promises', async () => {
    const page = await mount('usage');
    await settle(page.fake.next('load'), { ...lowerCreditUsage(), provider_ceiling_sar: 600 });
    await settle(page.fake.next('actions'), []);
    await page.change(page.ceilingInput(), '350');
    await page.click('Save');
    const write = page.fake.next('saveSettings');
    expect(write.args).toEqual([350, [50, 80, 100], [], 1]);
    await settle(write, usage({
      prepaid_sar: 100,
      admin_ceiling_sar: 350,
      ceiling_sar: 450,
      ceiling_is_allowance: false,
      used_sar: 409.5,
      remaining_sar: 40.5,
      budget_state: 'open',
      from_credit_sar: 100,
      extra_sar: 9.5,
      max_extra_sar: 300,
      provider_ceiling_sar: 360,
      settings: { ceiling_sar: 350, alert_pcts: [50, 80, 100], alert_user_ids: [], version: 2, people: [] },
    }));
    await settle(page.fake.next('actions'), []);

    expect(page.ceilingInput().props.value).toBe('350');
    const status = ceilingSection(page).findAll((node) => node.props.role === 'status')
      .map((node) => nodeText(node)).find((text) => /Saved/.test(text));
    expect(status).toBeDefined();
    expect(status).toMatch(/Wassel/);
    expect(status).toMatch(/SAR\s*360(?:[.,]00)?(?![.,]?\d)/);
    expect(status).toMatch(/SAR\s*450(?:[.,]00)?(?![.,]?\d)/);
    expect(status).not.toMatch(/Saved:\s*AI goes on,\s*up to[\s\S]*450/);
    expect(status).not.toMatch(/AI pauses at\s*SAR\s*450(?:[.,]00)?\s*(?:each|every) month/i);
    const paragraphs = ceilingParagraphs(page);
    const current = paragraphs.find((text) => /this month|current/i.test(text) && /SAR\s*450(?:[.,]00)?(?![.,]?\d)/.test(text)
      && /credit/i.test(text) && /SAR\s*100(?:[.,]00)?(?![.,]?\d)/.test(text));
    expect(current).toBeDefined();
    expect(current).toMatch(/credit/i);
    expect(current).toMatch(/SAR\s*100(?:[.,]00)?(?![.,]?\d)/);
    expect(current).toMatch(/SAR\s*450(?:[.,]00)?(?![.,]?\d)/);
    expect(current).toMatch(/configured monthly setting/i);
    expect(current).toMatch(/SAR\s*350(?:[.,]00)?(?![.,]?\d)/);
    expect(current).toMatch(/future monthly budgets depend on the credit remaining after use/i);
    expect(page.fake.count('saveSettings')).toBe(1);
    expect(page.fake.count('startTopup')).toBe(0);
    expect(page.fake.count('payInvoice')).toBe(0);
  });

  it('retains correct raw-350 draft guidance after a refused save without retrying or sending effective 450', async () => {
    const page = await mount('usage');
    await settle(page.fake.next('load'), lowerCreditUsage());
    await settle(page.fake.next('actions'), []);
    await page.change(page.ceilingInput(), '350');
    await page.click('Save');
    const write = page.fake.next('saveSettings');
    expect(write.args).toEqual([350, [50, 80, 100], [], 1]);
    await fail(write, 'Authoritative version_mismatch');

    const alert = ceilingSection(page).findAll((node) => node.props.role === 'alert')
      .map((node) => nodeText(node)).find((text) => text.trim().length > 0);
    expect(alert).toBeDefined();
    expect(alert).toMatch(/not saved|changed|refresh|version|permission|try again/i);
    expect(page.ceilingInput().props['aria-invalid']).toBeUndefined();
    expect(page.ceilingInput().props['aria-describedby']).toBeUndefined();
    expect(page.ceilingInput().props.value).toBe('350');
    const paragraphs = ceilingParagraphs(page);
    const current = paragraphs.find((text) => /this month|current/i.test(text) && /SAR\s*450(?:[.,]00)?(?![.,]?\d)/.test(text)
      && /credit/i.test(text) && /SAR\s*100(?:[.,]00)?(?![.,]?\d)/.test(text));
    expect(current).toBeDefined();
    expect(current).toMatch(/credit/i);
    expect(current).toMatch(/SAR\s*100(?:[.,]00)?(?![.,]?\d)/);
    const provider = paragraphs.find((text) => /Wassel/.test(text) && /SAR\s*360(?:[.,]00)?(?![.,]?\d)/.test(text));
    expect(provider).toMatch(/SAR\s*450(?:[.,]00)?(?![.,]?\d)/);
    expect(ceilingSection(page).findAll((node) => node.props.role === 'status')
      .some((node) => /Saved|AI goes on/.test(nodeText(node)))).toBe(false);
    expect(page.fake.count('saveSettings')).toBe(1);
    expect(page.fake.calls.filter((call) => call.name === 'saveSettings').every((call) => call.args[0] === 350)).toBe(true);
  });

  it('explains a typed provider-short ceiling and its approved extra without promising an unconditional pause', async () => {
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage({ provider_ceiling_sar: 360 }));
    await settle(page.fake.next('actions'), []);

    await page.change(page.ceilingInput(), '400');
    const paragraphs = page.hosts('p').map((node) => nodeText(node).trim());
    const providerAdvice = paragraphs.find((text) => text.includes('Until Wassel raises its limit'));
    expect(providerAdvice).toMatch(/AI pauses at about[\s\S]*?360(?:[.,]00)?/);
    expect(providerAdvice).toContain('For future use, once Wassel raises it, AI pauses at');
    expect(providerAdvice).toMatch(/once Wassel raises it, AI pauses at[\s\S]*?400(?:[.,]00)?/);
    const approvedExtra = paragraphs.find((text) => text.includes("This month's approved maximum beyond the allowance"));
    expect(approvedExtra).toMatch(/would be[\s\S]*?100(?:[.,]00)?[\s\S]*?115(?:[.,]00)?[\s\S]*?with VAT/);
    expect(paragraphs.some((text) => /For future use, AI pauses at/.test(text))).toBe(false);
    expect(page.fake.calls.map((call) => call.name)).toEqual(['load', 'actions']);
    expect(page.fake.count('saveSettings')).toBe(0);
  });

  it('keeps below-used guidance visible with provider and approved-extra advice for a typed ceiling', async () => {
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage({ provider_ceiling_sar: 360, used_sar: 500 }));
    await settle(page.fake.next('actions'), []);

    await page.change(page.ceilingInput(), '400');
    const paragraphs = page.hosts('p').map((node) => nodeText(node).trim());
    expect(paragraphs.find((text) => text.includes('Until Wassel raises its limit')))
      .toMatch(/AI pauses at about[\s\S]*?360(?:[.,]00)?/);
    expect(paragraphs.find((text) => text.includes("This month's approved maximum beyond the allowance")))
      .toMatch(/would be[\s\S]*?100(?:[.,]00)?[\s\S]*?115(?:[.,]00)?[\s\S]*?with VAT/);
    const belowUsed = paragraphs.find((text) => text.includes('is already used this month'));
    expect(belowUsed).toMatch(/500(?:[.,]00)?[\s\S]*?is already used this month/);
    expect(belowUsed).toContain("If you save, enter more than that for AI to go on, subject to Wassel's provider limit.");
  });

  it('qualifies below-used guidance by the provider limit in Arabic', async () => {
    store.language = 'ar';
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage({ provider_ceiling_sar: 360, used_sar: 500 }));
    await settle(page.fake.next('actions'), []);

    await page.change(page.ceilingInput(), '400');
    const paragraphs = page.hosts('p').map((node) => nodeText(node).trim());
    const belowUsed = paragraphs.find((text) => text.includes('استُخدم بالفعل') && text.includes('ليستمر الذكاء الاصطناعي'));
    expect(belowUsed).toBeDefined();
    expect(belowUsed).toContain('خاضعاً لحدّ وصل لدى المزود');
    expect(paragraphs.some((text) => text.includes('حتى ترفع وصل حدّها'))).toBe(true);
    expect(page.fake.count('saveSettings')).toBe(0);
  });

  it('shows only range advice for an invalid typed ceiling and refuses an attempted save', async () => {
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage({ provider_ceiling_sar: 360 }));
    await settle(page.fake.next('actions'), []);

    await page.change(page.ceilingInput(), '10000001');
    const draftAdvice = page.hosts('p')
      .filter((node) => node.props['aria-live'] === 'polite')
      .map((node) => nodeText(node).trim());
    expect(draftAdvice).toEqual(['Enter SAR\u00a00 to 10,000,000, to the halala, or leave it empty.']);
    expect(draftAdvice.join(' ')).not.toContain('Until Wassel raises its limit');
    expect(draftAdvice.join(' ')).not.toContain('approved maximum');
    expect(draftAdvice.join(' ')).not.toContain('already used this month');
    expect(page.ceilingInput().props['aria-invalid']).toBe(true);
    expect(page.ceilingInput().props['aria-describedby']).toBe('synthetic-field-error');
    expect(page.hosts('p').some((node) => node.props.id === 'ai-ceiling-range')).toBe(true);

    await page.click('Save');
    expect(page.fake.count('saveSettings')).toBe(0);
    expect(page.ceilingInput().props['aria-invalid']).toBe(true);
    expect(page.ceilingInput().props['aria-describedby']).toBe('synthetic-field-error');
  });

  it('keeps the last healthy action rows clear throughout both pending stages of Refresh', async () => {
    const page = await boot([action('LAST-HEALTHY-ACTION')]);
    await page.click('Refresh');
    page.fake.next('load');
    expect(page.text()).toContain('LAST-HEALTHY-ACTION');
    expect(page.text()).toContain('Refreshing AI actions… The visible list is the last successful read.');
    expect(page.text()).not.toContain('could not be read');
    expect(page.alerts()).toHaveLength(0);

    await settle(page.fake.next('load'), usage());
    page.fake.next('actions');
    expect(page.text()).toContain('LAST-HEALTHY-ACTION');
    expect(page.text()).toContain('Refreshing AI actions… The visible list is the last successful read.');
    expect(page.text()).not.toContain('could not be read');
    expect(page.alerts()).toHaveLength(0);

    await settle(page.fake.next('actions'), [action('RECOVERED-ACTION')]);
    expect(page.text()).toContain('RECOVERED-ACTION');
    expect(page.text()).not.toContain('LAST-HEALTHY-ACTION');
    expect(page.text()).not.toContain('could not be read');
    expect(page.alerts()).toHaveLength(0);
  });

  it('does not start another read or payment when a manual payment recheck finishes after unmount', async () => {
    const page = await mount('usage', '?payment=synthetic-payment');
    await settle(page.fake.next('load'), usage());
    await settle(page.fake.next('actions'), []);
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await fail(page.fake.next('confirmPayment'), 'synthetic payment confirmation failure');
    expect(diagnostic).toHaveBeenCalled();

    const recheck = page.hosts('button').find((node) => {
      const label = nodeText(node).trim();
      return label.includes('Try again') || /Check.*payment/i.test(label);
    });
    expect(recheck).toBeDefined();
    const handler = recheck?.props.onClick as (() => void) | undefined;
    expect(handler).toBeTypeOf('function');
    await act(async () => {
      handler?.();
      await Promise.resolve();
    });
    expect(page.fake.count('confirmPayment')).toBe(2);
    const manualConfirmation = page.fake.next('confirmPayment');
    expect(manualConfirmation.args).toEqual(['synthetic-payment']);
    const loadCount = page.fake.count('load');

    await page.unmount();
    await settle(manualConfirmation, payment('paid'));
    expect(page.fake.count('load')).toBe(loadCount);
    expect(page.fake.count('startTopup')).toBe(0);
    expect(page.fake.count('payInvoice')).toBe(0);
  });

  it('keeps invoice A, Print and Pay out of B while B is pending and after B fails', async () => {
    const page = await mount('invoice');
    await settle(page.fake.next('invoice'), invoice('A'));
    expect(page.text()).toContain('SYNTHETIC-INVOICE-A');

    await page.go('/settings/ai-usage/invoice/B');
    expect(page.text()).not.toContain('SYNTHETIC-INVOICE-A');
    expect(page.hosts('button').some((node) => nodeText(node).includes('Print'))).toBe(false);
    expect(page.hosts('button').some((node) => nodeText(node).includes('Pay by card'))).toBe(false);

    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await fail(page.fake.next('invoice'), 'synthetic invoice network fault');
    expect(diagnostic).toHaveBeenCalled();
    expect(page.text()).not.toContain('SYNTHETIC-INVOICE-A');
    expect(page.text()).toContain('The invoice could not be read');
    expect(page.alerts()).toHaveLength(1);
    expect(page.hosts('button').some((node) => nodeText(node).includes('Print'))).toBe(false);
    expect(page.hosts('button').some((node) => nodeText(node).includes('Pay by card'))).toBe(false);
    expect(page.fake.count('payInvoice')).toBe(0);
  });

  it('lets B win over late A and confines Print and Pay to visible B', async () => {
    const page = await mount('invoice');
    const oldA = page.fake.next('invoice');
    await page.go('/settings/ai-usage/invoice/B');
    await settle(page.fake.next('invoice', (call) => call.args[0] === 'B'), invoice('B'));
    await settle(oldA, invoice('A'));

    expect(page.text()).toContain('SYNTHETIC-INVOICE-B');
    expect(page.text()).not.toContain('SYNTHETIC-INVOICE-A');
    await page.click('Print');
    expect(printMock).toHaveBeenCalledTimes(1);
    await page.click('Pay by card');
    const paying = page.fake.next('payInvoice');
    expect(paying.args).toEqual(['B']);
    await settle(paying, { payment_id: 'synthetic-card-payment', url: 'https://pay.invalid/B' });
    expect(assignMock).toHaveBeenCalledWith('https://pay.invalid/B');
    expect(page.text()).toContain('SYNTHETIC-INVOICE-B');
  });

  it('retries an initial invoice failure using the routed invoice id', async () => {
    const page = await mount('invoice');
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await fail(page.fake.next('invoice'), 'synthetic invoice failure');
    expect(diagnostic).toHaveBeenCalled();
    expect(page.alerts()).toHaveLength(1);
    expect(page.text()).not.toContain('synthetic invoice failure');

    await page.click('Try again');
    const retry = page.fake.next('invoice');
    expect(retry.args).toEqual(['A']);
    await settle(retry, invoice('A'));
    expect(page.text()).toContain('SYNTHETIC-INVOICE-A');
    expect(page.alerts()).toHaveLength(0);
  });

  it('shows loading rather than unavailable, localizes an actions failure, and really retries it', async () => {
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage());
    expect(page.text()).toContain('Loading AI actions…');
    expect(page.text()).not.toContain('No AI actions.');
    expect(page.text()).not.toContain('The AI actions could not be read');
    expect(page.alerts()).toHaveLength(0);

    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await fail(page.fake.next('actions'), 'synthetic action-list network fault');
    expect(diagnostic).toHaveBeenCalled();
    expect(page.text()).toContain('The AI actions could not be read');
    expect(page.text()).not.toContain('No AI actions.');
    expect(page.text()).not.toContain('synthetic action-list network fault');

    await page.click('Try again');
    await settle(page.fake.next('load'), usage());
    await settle(page.fake.next('actions'), [action('RECOVERED-ACTION')]);
    expect(page.text()).toContain('RECOVERED-ACTION');
    expect(page.text()).not.toContain('The AI actions could not be read');
  });

  it('drops old month rows immediately and rejects an older month summary and actions', async () => {
    const page = await boot([action('INITIAL-NOVEMBER')]);
    const novemberMonth = page.select('Month');
    await page.change(novemberMonth, '2026-10-01');
    const octoberLoad = page.fake.next('load');
    expect(octoberLoad.args).toEqual(['2026-10-01']);
    expect(page.text()).not.toContain('INITIAL-NOVEMBER');
    expect(page.text()).toContain('Loading…');

    await settle(octoberLoad, usage({ month: '2026-10-01', is_current: false, used_sar: 55 }));
    const octoberActions = page.fake.next('actions');
    expect(octoberActions.args[0]).toBe('2026-10-01');
    await page.change(page.select('Month'), '2026-09-01');
    const septemberLoad = page.fake.next('load');
    expect(septemberLoad.args).toEqual(['2026-09-01']);
    expect(page.text()).not.toContain('INITIAL-NOVEMBER');

    await settle(septemberLoad, usage({ month: '2026-09-01', is_current: false, used_sar: 77 }));
    const septemberActions = page.fake.next('actions', (call) => call.args[0] === '2026-09-01');
    expect(septemberActions.args[0]).toBe('2026-09-01');
    await settle(septemberActions, [action('CURRENT-SEPTEMBER')]);
    await settle(octoberActions, [action('STALE-OCTOBER')]);

    expect(page.select('Month').props.value).toBe('2026-09-01');
    expect(page.text()).toContain('CURRENT-SEPTEMBER');
    expect(page.text()).not.toContain('STALE-OCTOBER');
    expect(page.text()).not.toContain('55');
  });

  it('does not let actions from an old feature filter replace the current filter', async () => {
    const page = await boot();
    const heldFilter = page.select('Feature');
    await page.change(heldFilter, 'translation');
    await settle(page.fake.next('load'), usage());
    const oldActions = page.fake.next('actions');
    expect(oldActions.args.slice(0, 2)).toEqual(['2026-11-01', 'translation']);

    await page.change(page.select('Feature'), 'client_summary');
    await settle(page.fake.next('load'), usage());
    const currentActions = page.fake.next('actions', (call) => call.args[1] === 'client_summary');
    expect(currentActions.args.slice(0, 2)).toEqual(['2026-11-01', 'client_summary']);
    await settle(currentActions, [action('CURRENT-SUMMARY')]);
    await settle(oldActions, [action('STALE-TRANSLATION')]);

    expect(page.select('Feature').props.value).toBe('client_summary');
    expect(page.text()).toContain('CURRENT-SUMMARY');
    expect(page.text()).not.toContain('STALE-TRANSLATION');
  });

  it('cannot append a late Show more page after the query changes', async () => {
    const rows = Array.from({ length: 50 }, (_, n) => action('INITIAL', n));
    const page = await boot(rows);
    await page.click('Show more');
    const oldPage = page.fake.next('actions');
    expect(oldPage.args[3]).toMatchObject({ id: 'INITIAL-49' });

    await page.change(page.select('Month'), '2026-10-01');
    await settle(page.fake.next('load'), usage({ month: '2026-10-01', is_current: false }));
    await settle(page.fake.next('actions', (call) => call.args[0] === '2026-10-01' && call.args[3] === null), [action('CURRENT-OCTOBER')]);
    await settle(oldPage, [action('STALE-PAGE')]);

    expect(page.text()).toContain('CURRENT-OCTOBER');
    expect(page.text()).not.toContain('STALE-PAGE');
  });

  it('deduplicates two Show more handler calls in one act before rerender', async () => {
    const rows = Array.from({ length: 50 }, (_, n) => action('INITIAL', n));
    const page = await boot(rows);
    const showMore = page.button('Show more');
    const handler = showMore.props.onClick as () => void;
    await act(async () => {
      handler();
      handler();
      await Promise.resolve();
    });

    expect(page.fake.count('actions')).toBe(2);
    const pending = page.fake.calls.filter((call) => call.name === 'actions' && !call.done);
    expect(pending).toHaveLength(1);
    await settle(pending[0]!, [action('NEXT-PAGE')]);
    expect((page.text().match(/NEXT-PAGE/g) ?? [])).toHaveLength(1);
    expect(page.fake.count('actions')).toBe(2);
  });

  it.each([
    { language: 'en' as const, monthLabel: 'Month', featureLabel: 'Feature', retry: 'Try again' },
    { language: 'ar' as const, monthLabel: 'الشهر', featureLabel: 'الميزة', retry: 'إعادة المحاولة' },
  ])('keeps the Month and Feature host identities through scoped failures and retries in $language', async ({ language, monthLabel, featureLabel, retry }) => {
    store.language = language;
    const page = await boot();
    const originalMonth = page.select(monthLabel);
    const originalFeature = page.select(featureLabel);
    const expectSameHosts = (): void => {
      expect(page.select(monthLabel)).toBe(originalMonth);
      expect(page.select(featureLabel)).toBe(originalFeature);
    };
    // These assertions cover React host reconciliation only; native focus remains independently browser-verified.

    await page.change(page.select(monthLabel), '2026-10-01');
    expectSameHosts();
    const octoberLoad = page.fake.next('load', (call) => call.args[0] === '2026-10-01');
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await fail(octoberLoad, 'synthetic scoped identity diagnostics');
    expect(diagnostic).toHaveBeenCalled();
    expectSameHosts();
    expect(page.select(monthLabel).props.value).toBe('2026-10-01');
    expect(page.text()).not.toContain('synthetic scoped identity diagnostics');

    await page.click(retry);
    expectSameHosts();
    await settle(page.fake.next('load', (call) => call.args[0] === '2026-10-01'), usage({
      month: '2026-10-01',
      is_current: false,
      used_sar: 125,
    }));
    expectSameHosts();
    await settle(page.fake.next('actions', (call) => call.args[0] === '2026-10-01'), [action('IDENTITY-OCTOBER')]);
    expectSameHosts();
    expect(page.text()).toContain('IDENTITY-OCTOBER');

    await page.change(page.select(featureLabel), 'client_summary');
    expectSameHosts();
    await settle(page.fake.next('load', (call) => call.args[0] === '2026-10-01'), usage({
      month: '2026-10-01',
      is_current: false,
      used_sar: 125,
    }));
    expectSameHosts();
    const filteredActions = page.fake.next('actions', (call) =>
      call.args[0] === '2026-10-01' && call.args[1] === 'client_summary');
    await fail(filteredActions, 'synthetic filtered identity diagnostics');
    expectSameHosts();
    expect(page.text()).not.toContain('synthetic filtered identity diagnostics');

    await page.click(retry);
    expectSameHosts();
    await settle(page.fake.next('load', (call) => call.args[0] === '2026-10-01'), usage({
      month: '2026-10-01',
      is_current: false,
      used_sar: 125,
    }));
    expectSameHosts();
    const recoveredActions = page.fake.next('actions', (call) =>
      call.args[0] === '2026-10-01' && call.args[1] === 'client_summary');
    expect(recoveredActions.args).toEqual(['2026-10-01', 'client_summary', null, null, 50]);
    await settle(recoveredActions, [action('IDENTITY-RECOVERED')]);
    expectSameHosts();
    expect(page.select(monthLabel).props.value).toBe('2026-10-01');
    expect(page.select(featureLabel).props.value).toBe('client_summary');
    expect(page.text()).toContain('IDENTITY-RECOVERED');
  });

  it('keeps October read-only and saves the ceiling only after opening the current month', async () => {
    const page = await boot();
    await page.change(page.select('Month'), '2026-10-01');
    const octoberLoad = page.fake.next('load');
    expect(octoberLoad.args).toEqual(['2026-10-01']);
    await settle(octoberLoad, usage({
      month: '2026-10-01',
      is_current: false,
      used_sar: 125,
      ceiling_sar: null,
      remaining_sar: null,
      budget_state: null,
      max_extra_sar: null,
    }));
    const octoberActions = page.fake.next('actions');
    await settle(octoberActions, [action('HISTORICAL-OCTOBER')]);

    expect(page.select('Month').props.value).toBe('2026-10-01');
    expect(page.hosts('h2').some((node) => nodeText(node).includes('October'))).toBe(true);
    expect(page.text()).toContain('125');
    expect(page.text()).toContain('HISTORICAL-OCTOBER');
    expect(page.hosts('input').some((node) => node.props.inputMode === 'decimal')).toBe(false);
    expect(page.hosts('button').some((node) => nodeText(node).trim() === 'Save')).toBe(false);
    expect(page.hosts('p').some((node) => {
      const text = nodeText(node);
      return /current month/i.test(text) && /ceiling|alert/i.test(text);
    })).toBe(true);
    expect(page.fake.count('saveSettings')).toBe(0);

    await page.click('Open current month');
    expect(page.fake.count('saveSettings')).toBe(0);
    const currentLoad = page.fake.next('load');
    expect(currentLoad.args).toEqual([null]);
    await settle(currentLoad, usage({
      used_sar: 500,
      provider_ceiling_sar: 360,
      extra_sar: 200,
      max_extra_sar: 200,
      ceiling_sar: 500,
      admin_ceiling_sar: 500,
      ceiling_is_allowance: false,
      remaining_sar: 0,
      budget_state: 'closed',
      settings: { ceiling_sar: 500, alert_pcts: [50, 80, 100], alert_user_ids: [], version: 2, people: [] },
    }));
    await settle(page.fake.next('actions'), [action('CURRENT-NOVEMBER')]);

    expect(page.select('Month').props.value).toBe('2026-11-01');
    expect(page.hosts('h2').map((node) => nodeText(node))).toContain('This month');
    expect(page.text()).not.toContain('125');
    expect(page.text()).toContain('CURRENT-NOVEMBER');

    await page.change(page.ceilingInput(), '400');
    const paragraphs = page.hosts('p').map((node) => nodeText(node).trim());
    expect(paragraphs.find((text) => text.includes('Until Wassel raises its limit')))
      .toMatch(/AI pauses at about[\s\S]*?360(?:[.,]00)?/);
    expect(paragraphs.find((text) => text.includes('is already used this month')))
      .toMatch(/500(?:[.,]00)?[\s\S]*?is already used this month/);
    expect(paragraphs.find((text) => text.includes('Already incurred beyond the allowance')))
      .toMatch(/200(?:[.,]00)?/);
    expect(paragraphs.find((text) => text.includes("This month's approved maximum beyond the allowance")))
      .toMatch(/would be[\s\S]*?200(?:[.,]00)?[\s\S]*?230(?:[.,]00)?[\s\S]*?with VAT/);

    await page.change(page.ceilingInput(), '600');
    await page.click('Save');
    const write = page.fake.next('saveSettings');
    expect(write.args).toEqual([600, [50, 80, 100], [], 2]);
    await settle(write, usage({
      used_sar: 500,
      provider_ceiling_sar: 360,
      extra_sar: 200,
      max_extra_sar: 300,
      ceiling_sar: 600,
      admin_ceiling_sar: 600,
      ceiling_is_allowance: false,
      remaining_sar: 100,
      budget_state: 'open',
      settings: { ceiling_sar: 600, alert_pcts: [50, 80, 100], alert_user_ids: [], version: 3, people: [] },
    }));
    await settle(page.fake.next('actions'), [action('CURRENT-AFTER-SAVE')]);

    expect(page.select('Month').props.value).toBe('2026-11-01');
    expect(page.ceilingInput().props.value).toBe('600');
    expect(page.text()).toContain('Saved.');
    expect(page.text()).toContain('Until Wassel raises its limit');
    expect(page.text()).toContain('CURRENT-AFTER-SAVE');
    expect(page.fake.count('saveSettings')).toBe(1);
  });

  it('keeps accepted ceiling writes authoritative over older reads and older post-write refreshes', async () => {
    const page = await boot();
    await page.click('Refresh');
    const olderRead = page.fake.next('load');
    await page.change(page.ceilingInput(), '600');
    await page.click('Save');
    const saved600 = usage({
      ceiling_sar: 600,
      admin_ceiling_sar: 600,
      ceiling_is_allowance: false,
      remaining_sar: 600,
      max_extra_sar: 300,
      settings: { ceiling_sar: 600, alert_pcts: [50, 80, 100], alert_user_ids: [], version: 2, people: [] },
    });
    const write600 = page.fake.next('saveSettings');
    expect(write600.args).toEqual([600, [50, 80, 100], [], 1]);
    await settle(write600, saved600);
    const refresh600 = page.fake.next('actions');
    expect(page.ceilingInput().props.value).toBe('600');
    expect(page.text()).toContain('600');
    expect(page.text()).toContain('345');

    await settle(olderRead, usage());
    expect(page.ceilingInput().props.value).toBe('600');
    expect(page.text()).toContain('345');

    await page.change(page.ceilingInput(), '900');
    await page.click('Save');
    const write900 = page.fake.next('saveSettings');
    expect(write900.args).toEqual([900, [50, 80, 100], [], 2]);
    const saved900 = usage({
      ceiling_sar: 900,
      admin_ceiling_sar: 900,
      ceiling_is_allowance: false,
      remaining_sar: 900,
      max_extra_sar: 600,
      settings: { ceiling_sar: 900, alert_pcts: [50, 80, 100], alert_user_ids: [], version: 3, people: [] },
    });
    await settle(write900, saved900);
    const refresh900 = page.fake.next('actions', (call) => call !== refresh600);
    await settle(refresh600, [action('STALE-AFTER-600')]);
    expect(page.ceilingInput().props.value).toBe('900');
    expect(page.text()).toContain('900');
    expect(page.text()).toContain('690');
    expect(page.fake.count('load')).toBe(2);
    await settle(refresh900, []);
  });

  it('replays every usage page mount effect and ignores the obsolete load completion', async () => {
    const page = await mount('usage', '', true);
    const loads = page.fake.calls.filter((call) => call.name === 'load' && !call.done);
    expect(loads.length).toBeGreaterThanOrEqual(2);
    const latest = loads[loads.length - 1]!;
    await settle(latest, usage({ used_sar: 66 }));
    await settle(page.fake.next('actions'), [action('REPLAY-LATEST-ACTION')]);
    for (const old of loads.filter((call) => !call.done)) await settle(old, usage({ used_sar: 11 }));
    expect(page.text()).toContain('66');
    expect(page.text()).toContain('REPLAY-LATEST-ACTION');
    expect(page.text()).not.toContain('11');
  });

  it('replays every invoice page mount effect and keeps the latest invoice visible', async () => {
    const page = await mount('invoice', '', true);
    const reads = page.fake.calls.filter((call) => call.name === 'invoice' && !call.done);
    expect(reads.length).toBeGreaterThanOrEqual(2);
    const latest = reads[reads.length - 1]!;
    await settle(latest, invoice('A', 'REPLAY-LATEST-INVOICE'));
    for (const old of reads.filter((call) => !call.done)) await settle(old, invoice('A', 'REPLAY-OBSOLETE-INVOICE'));
    expect(page.text()).toContain('REPLAY-LATEST-INVOICE');
    expect(page.text()).not.toContain('REPLAY-OBSOLETE-INVOICE');
  });

  it('rejects an old month summary after a captured live month handler selects September', async () => {
    const page = await boot([action('INITIAL-NOVEMBER')]);
    const onChange = page.select('Month').props.onChange as (event: { target: { value: string } }) => void;
    await act(async () => {
      onChange({ target: { value: '2026-10-01' } });
      await Promise.resolve();
    });
    const octoberLoad = page.fake.next('load');
    expect(octoberLoad.args).toEqual(['2026-10-01']);
    expect(page.text()).not.toContain('INITIAL-NOVEMBER');

    await act(async () => {
      onChange({ target: { value: '2026-09-01' } });
      await Promise.resolve();
    });
    const septemberLoad = page.fake.next('load', (call) => call.args[0] === '2026-09-01');
    expect(septemberLoad.args).toEqual(['2026-09-01']);
    await settle(septemberLoad, usage({ month: '2026-09-01', is_current: false, used_sar: 77 }));
    const septemberActions = page.fake.next('actions', (call) => call.args[0] === '2026-09-01');
    expect(septemberActions.args[0]).toBe('2026-09-01');
    await settle(septemberActions, [action('CURRENT-SEPTEMBER')]);
    await settle(octoberLoad, usage({ month: '2026-10-01', is_current: false, used_sar: 55 }));

    expect(page.select('Month').props.value).toBe('2026-09-01');
    expect(page.text()).toContain('CURRENT-SEPTEMBER');
    expect(page.text()).toContain('77');
    expect(page.text()).not.toContain('55');
    expect(page.fake.calls.filter((call) => call.name === 'actions')).toHaveLength(2);
  });

  it.each([
    { language: 'en' as const, payService: true, message: 'The wallet is empty. Top it up on Plan and usage; waiting work resumes by itself.', link: 'Plan and usage' },
    { language: 'en' as const, payService: false, message: 'The wallet is empty. Ask Wassel to top up the wallet. Waiting work resumes by itself.', link: null },
    { language: 'ar' as const, payService: true, message: 'المحفظة فارغة. اشحنها من الباقة والاستخدام؛ تُستأنف الأعمال المنتظرة تلقائيًا.', link: 'الباقة والاستخدام' },
    { language: 'ar' as const, payService: false, message: 'المحفظة فارغة. اطلب من وصل شحن المحفظة. تُستأنف الأعمال المنتظرة تلقائيًا.', link: null },
  ])('shows wallet budget waits without ceiling controls in $language with payService=$payService', async ({ language, payService, message, link }) => {
    store.language = language;
    store.billingMode = 'wallet';
    store.payService = payService;
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage({
      budget_state: 'closed', remaining_sar: 0, can_pay: true,
      features: [{ ...feature('client_summary'), blocked: 'budget_reached', waiting: 1 }],
    }));
    await settle(page.fake.next('actions'), []);
    for (const part of (link ? message.split(link) : [message])) expect(page.text()).toContain(part.trim());
    expect(page.text()).not.toContain('raise the ceiling');
    expect(page.text()).not.toContain('رفع السقف');
    expect(page.hosts('input').some((node) => node.props.inputMode === 'decimal')).toBe(false);
    expect(page.hosts('button').some((node) => /Raise the ceiling|رفع السقف/.test(nodeText(node)))).toBe(false);
    expect(page.hosts('button').some((node) => node.props['aria-label'] === 'Change the ceiling' || node.props['aria-label'] === 'تعديل السقف')).toBe(false);
    expect(page.text()).not.toContain('Add AI credit by card');
    expect(page.text()).not.toContain('إضافة رصيد ذكاء اصطناعي بالبطاقة');
    const planLinks = page.hosts('a').filter((node) => node.props.href === '/settings/plan');
    expect(planLinks).toHaveLength(link ? 2 : 0);
    if (link) expect(page.text()).toContain(link);
  });

  it('routes a low wallet (budget_tight) through the wallet wording, never the ceiling', async () => {
    store.billingMode = 'wallet';
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage({
      budget_state: 'tight', remaining_sar: 3, can_pay: true,
      features: [
        { ...feature('whatsapp_assistant'), blocked: 'budget_tight', waiting: 0 },
        { ...feature('client_summary'), blocked: 'budget_tight', waiting: 2 },
      ],
    }));
    await settle(page.fake.next('actions'), []);
    expect(page.text()).toContain('Some AI work is waiting: the wallet balance is low');
    expect(page.text()).toContain('The wallet balance is low. Top it up on');
    expect(page.text()).toContain('; waiting work resumes by itself.');
    expect(page.text()).toContain('Plan and usage');
    expect(page.text()).not.toMatch(/ceiling/i);
    expect(page.text()).not.toContain('Left this month');
    expect(page.text()).not.toContain('too little is left this month');
    expect(page.text()).toContain('Available in the wallet');
    expect(page.text()).toContain('Chats go to your team until the wallet is topped up.');
  });

  it('tells a person who cannot pay to ask an admin, with no top-up link', async () => {
    store.billingMode = 'wallet';
    store.canPay = false;
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage({
      budget_state: 'closed', remaining_sar: 0,
      features: [{ ...feature('client_summary'), blocked: 'budget_reached', waiting: 1 }],
    }));
    await settle(page.fake.next('actions'), []);
    expect(page.text()).toContain('The wallet is empty. Ask an admin to top it up. Waiting work resumes by itself.');
    expect(page.hosts('a').filter((node) => node.props.href === '/settings/plan')).toHaveLength(0);
  });

  it('says when billing details cannot be read and retries on request', async () => {
    store.billingModeError = true;
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage({}));
    await settle(page.fake.next('actions'), []);
    expect(page.text()).toContain('Billing details could not be read, so the ceiling settings are hidden.');
    store.billingModeError = false;
    await page.click('Try again');
    expect(page.text()).not.toContain('Billing details could not be read');
  });

  it('keeps postpaid ceiling controls and saves wallet alerts without changing a ceiling', async () => {
    const postpaidPage = await mount('usage');
    await settle(postpaidPage.fake.next('load'), usage({ budget_state: 'closed', remaining_sar: 0, can_pay: true }));
    await settle(postpaidPage.fake.next('actions'), []);
    expect(postpaidPage.button('Raise the ceiling')).toBeDefined();
    expect(postpaidPage.button('Change')).toBeDefined();
    expect(postpaidPage.ceilingInput()).toBeDefined();
    expect(postpaidPage.text()).toContain('Add AI credit by card');
    expect(postpaidPage.text()).not.toContain('The wallet is empty');

    store.billingMode = 'wallet';
    const walletPage = await mount('usage');
    await settle(walletPage.fake.next('load'), usage({ budget_state: 'closed', remaining_sar: 0 }));
    await settle(walletPage.fake.next('actions'), []);
    await walletPage.click('Save');
    const write = walletPage.fake.next('saveSettings');
    expect(write.args).toEqual([null, [50, 80, 100], [], 1]);
    await settle(write, usage({ budget_state: 'closed', remaining_sar: 0, settings: { ceiling_sar: null, alert_pcts: [50, 80, 100], alert_user_ids: [], version: 2, people: [] } }));
    await settle(walletPage.fake.next('actions'), []);
    expect(walletPage.text()).toContain('Saved.');
  });

  it('keeps budget wording neutral when the billing mode cannot be read', async () => {
    store.billingModeError = true;
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage({ budget_state: 'closed', remaining_sar: 0 }));
    await settle(page.fake.next('actions'), []);
    expect(diagnostic).toHaveBeenCalled();
    expect(page.text()).toContain('AI work is waiting for billing');
    expect(page.text()).toContain('Some AI work is waiting. It resumes when billing allows it.');
    expect(page.text()).not.toContain('synthetic billing-mode failure');
    expect(page.hosts('button').some((node) => nodeText(node).includes('Raise the ceiling'))).toBe(false);
    expect(page.hosts('input').some((node) => node.props.inputMode === 'decimal')).toBe(false);
  });

  it('shows hidden features with calls or cost, including in the action filter, but not unused unbuilt ones', async () => {
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage({
      features: [
        { ...feature('transcription'), shown: false, calls: 2 },
        { ...feature('file_tagging'), shown: false, sar: 0.25 },
        { ...feature('brochure_design'), shown: false },
      ],
    }));
    await settle(page.fake.next('actions'), []);
    expect(page.text()).toContain('transcription');
    expect(page.text()).toContain('file_tagging');
    expect(page.text()).not.toContain('brochure_design');
    const options = page.select('Feature').findAllByType('option').map(nodeText);
    expect(options).toEqual(expect.arrayContaining(['transcription', 'file_tagging']));
    expect(options).not.toContain('brochure_design');
  });

  it('shows the plan message without a switch or queue for unavailable features in English and Arabic', async () => {
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage({
      support: { email: 'support@example.test' },
      features: [
        { ...feature('client_summary'), in_plan: false, waiting: 3 },
        { ...feature('image_design'), in_plan: false, state: 'paused', paused_reason: 'manual', paused_at: '2026-11-04T12:00:00Z' },
        { ...feature('translation'), in_plan: true },
        feature('project_details'),
        { ...feature('brochure_design'), in_plan: false, shown: false },
      ],
    }));
    await settle(page.fake.next('actions'), []);
    const featureRow = (key: string) => page.hosts('li').find((row) => {
      const label = row.findAllByType('span')[0];
      return label !== undefined && nodeText(label) === key;
    });
    for (const key of ['client_summary', 'image_design']) {
      const row = featureRow(key);
      expect(row).toBeDefined();
      expect(nodeText(row!)).toContain('Not in your plan. Ask Wassel at support@example.test.');
      expect(nodeText(row!)).not.toContain('In the queue');
      expect(row!.findAllByType('button')).toHaveLength(0);
      expect(row!.findAllByType('span').some((span) => span.props.style?.backgroundColor === '#E8D9C0' && span.props.style?.color === '#302820')).toBe(true);
    }
    expect(featureRow('brochure_design')).toBeUndefined();
    expect(page.button('Pause translation')).toBeDefined();
    expect(page.button('Pause project_details')).toBeDefined();
    expect(page.hosts('button').some((button) => /^(?:Pause|Resume) (?:client_summary|image_design)$/.test(String(button.props['aria-label'] ?? '')))).toBe(false);

    store.language = 'ar';
    await page.update(routerTree(page.fake.api, '/settings/ai-usage'));
    for (const key of ['client_summary', 'image_design']) {
      const row = featureRow(key);
      expect(row).toBeDefined();
      expect(nodeText(row!)).toContain('ليست ضمن باقتك. تواصل مع وصل');
      expect(row!.findAllByType('button')).toHaveLength(0);
    }
  });

  it('gives a viewer an admin request for an off-plan paused feature, never its old Resume control', async () => {
    const page = await mount('usage');
    await settle(page.fake.next('load'), usage({
      can_manage: false,
      settings: null,
      features: [{ ...feature('image_design'), in_plan: false, state: 'paused', paused_reason: 'manual', paused_at: '2026-11-04T12:00:00Z' }],
    }));
    await settle(page.fake.next('actions'), []);
    expect(page.text()).toContain('Not in your plan. Ask an admin.');
    expect(page.text()).not.toContain('Paused by an admin');
    expect(page.hosts('button').some((button) => /Resume|Pause/.test(String(button.props['aria-label'] ?? nodeText(button))))).toBe(false);
  });

  it('shows a safe retryable feature-change failure without raw provider details', async () => {
    const page = await boot();
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await page.click('Pause translation');
    await fail(page.fake.next('setFeature'), 'raw private SQL diagnostics');
    expect(page.alerts().map(nodeText).join(' ')).toContain('The feature could not be changed. Try again.');
    expect(page.text()).not.toContain('raw private SQL diagnostics');
    expect(store.toasts.some((toast) => toast.message.includes('raw private SQL diagnostics'))).toBe(false);
    expect(diagnostic).toHaveBeenCalled();
  });

  it('reloads the current feature filter when an older all-feature pause commits', async () => {
    const page = await boot([action('OLD-SCOPE-ALL')]);
    await page.click('Pause translation');
    const pause = page.fake.next('setFeature');
    expect(pause.args).toEqual(['translation', false]);

    await page.change(page.select('Feature'), 'client_summary');
    const prePauseLoad = page.fake.next('load', (call) => call.args[0] === null);
    const paused = usage({
      features: [
        { ...feature('translation'), state: 'paused', paused_reason: 'manual', paused_at: '2026-11-04T12:00:00Z' },
        feature('client_summary'),
      ],
    });
    await settle(pause, paused);
    await settle(prePauseLoad, usage({
      features: [{ ...feature('translation'), calls: 1 }, feature('client_summary')],
    }));

    const reconciledLoad = page.fake.next('load', (call) => call !== prePauseLoad && call.args[0] === null);
    await settle(reconciledLoad, paused);
    const currentActions = page.fake.next('actions', (call) =>
      call.args[0] === '2026-11-01' && call.args[1] === 'client_summary');
    expect(currentActions.args).toEqual(['2026-11-01', 'client_summary', null, null, 50]);
    await settle(currentActions, [{ ...action('CURRENT-FILTERED'), feature: 'client_summary' }]);

    expect(page.select('Feature').props.value).toBe('client_summary');
    const translationRow = page.hosts('li').find((row) => {
      const firstSpan = row.findAllByType('span')[0];
      return firstSpan !== undefined && nodeText(firstSpan) === 'translation';
    });
    expect(translationRow).toBeDefined();
    expect(nodeText(translationRow!)).toContain('Paused by an admin');
    expect(translationRow!.findAllByType('span').some((span) => nodeText(span) === 'On')).toBe(false);
    expect(page.text()).toContain('CURRENT-FILTERED');
    expect(page.text()).not.toContain('OLD-SCOPE-ALL');
  });

  it('keeps an accepted manual pause authoritative over an older unpaused refresh', async () => {
    const page = await boot();
    await page.click('Refresh');
    const oldRefresh = page.fake.next('load');
    await page.click('Pause translation');
    const pause = page.fake.next('setFeature');
    expect(pause.args).toEqual(['translation', false]);
    const paused = usage({
      features: [
        { ...feature('translation'), state: 'paused', paused_reason: 'manual', paused_at: '2026-11-04T12:00:00Z' },
        feature('client_summary'),
      ],
    });
    await settle(pause, paused);
    expect(page.text()).toContain('Paused by an admin');
    expect(page.fake.next('actions').done).toBe(false);
    await settle(oldRefresh, usage());
    expect(page.text()).toContain('Paused by an admin');
    await settle(page.fake.next('actions'), []);
    expect(page.text()).toContain('Paused by an admin');
  });

  it('confirms an arriving synthetic payment once and refreshes only the current October query', async () => {
    const page = await mount('usage', '?payment=synthetic-payment');
    await settle(page.fake.next('load'), usage());
    await settle(page.fake.next('actions'), []);
    expect(page.fake.count('confirmPayment')).toBe(1);
    expect(page.fake.next('confirmPayment').args).toEqual(['synthetic-payment']);

    await page.change(page.select('Month'), '2026-10-01');
    const octoberLoad = page.fake.next('load');
    expect(octoberLoad.args).toEqual(['2026-10-01']);
    await settle(octoberLoad, usage({ month: '2026-10-01', is_current: false }));
    await settle(page.fake.next('actions'), []);
    await settle(page.fake.next('confirmPayment'), payment('paid'));
    expect(page.fake.count('confirmPayment')).toBe(1);
    const issuedLoads = page.fake.calls.filter((call) => call.name === 'load').slice(1);
    expect(issuedLoads.length).toBeGreaterThanOrEqual(2);
    expect(issuedLoads.every((call) => call.args[0] === '2026-10-01')).toBe(true);
    expect(page.text()).toContain('Payment received');

    await settle(page.fake.next('load'), usage({ month: '2026-10-01', is_current: false }));
    await settle(page.fake.next('actions'), []);
    await page.change(page.select('Feature'), 'translation');
    const filteredLoad = page.fake.next('load');
    expect(filteredLoad.args).toEqual(['2026-10-01']);
    await settle(filteredLoad, usage({ month: '2026-10-01', is_current: false }));
    const filteredActions = page.fake.next('actions');
    expect(filteredActions.args.slice(0, 2)).toEqual(['2026-10-01', 'translation']);
    await settle(filteredActions, []);
    expect(page.fake.count('confirmPayment')).toBe(1);
  });

  it('translates an existing read failure in place without issuing another API read', async () => {
    const page = await mount('usage');
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await fail(page.fake.next('load'), 'synthetic raw read diagnostics');
    expect(diagnostic).toHaveBeenCalled();
    const englishAlert = nodeText(page.alerts()[0]!);
    store.language = 'ar';
    await page.update(routerTree(page.fake.api, '/settings/ai-usage'));
    const arabicAlert = nodeText(page.alerts()[0]!);
    expect(arabicAlert).not.toBe(englishAlert);
    expect(arabicAlert).toMatch(/[\u0600-\u06FF]/);
    expect(page.button('إعادة المحاولة')).toBeDefined();
    expect(page.fake.count('load')).toBe(1);
    expect(page.fake.count('actions')).toBe(0);
    expect(page.text()).not.toContain('synthetic raw read diagnostics');
  });

  it('retries a failed payment confirmation for the same id without automatic reconfirmation', async () => {
    const page = await mount('usage', '?payment=synthetic-payment');
    await settle(page.fake.next('load'), usage());
    await settle(page.fake.next('actions'), []);
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await fail(page.fake.next('confirmPayment'), 'synthetic raw payment diagnostics');
    expect(diagnostic).toHaveBeenCalled();
    const failureAlert = page.alerts().find((alert) => /payment/i.test(nodeText(alert)));
    expect(failureAlert).toBeDefined();
    expect(page.text()).not.toContain('synthetic raw payment diagnostics');
    expect(page.fake.count('paymentStatus')).toBe(0);

    const retry = page.hosts('button').find((button) => {
      const accessibleName = String(button.props['aria-label'] ?? nodeText(button));
      return /Retry|Check.*payment/i.test(accessibleName);
    });
    expect(retry).toBeDefined();
    await act(async () => {
      (retry!.props.onClick as () => void)();
      await Promise.resolve();
    });
    expect(page.fake.count('confirmPayment')).toBe(2);
    expect(page.fake.next('confirmPayment').args).toEqual(['synthetic-payment']);

    await page.change(page.select('Month'), '2026-10-01');
    await settle(page.fake.next('load'), usage({ month: '2026-10-01', is_current: false }));
    await settle(page.fake.next('actions'), []);
    await page.change(page.select('Feature'), 'translation');
    await settle(page.fake.next('load'), usage({ month: '2026-10-01', is_current: false }));
    await settle(page.fake.next('actions'), []);
    expect(page.fake.count('confirmPayment')).toBe(2);

    await settle(page.fake.next('confirmPayment'), payment('paid'));
    expect(page.text()).toContain('Payment received');
    expect(page.text()).not.toContain('synthetic raw payment diagnostics');
    await settle(page.fake.next('load'), usage({ month: '2026-10-01', is_current: false }));
    await settle(page.fake.next('actions'), []);
    expect(page.fake.count('confirmPayment')).toBe(2);
  });

  it('retains the same invoice copy on an api-driven reread failure and retries that id', async () => {
    const page = await mount('invoice');
    await settle(page.fake.next('invoice'), invoice('A'));
    const replacement = new FakeApi();
    await page.replaceApi(replacement, '/settings/ai-usage/invoice/A');
    expect(replacement.next('invoice').args).toEqual(['A']);
    expect(page.text()).toContain('SYNTHETIC-INVOICE-A');
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await fail(replacement.next('invoice'), 'synthetic retained invoice diagnostics');
    expect(diagnostic).toHaveBeenCalled();
    expect(page.text()).toContain('SYNTHETIC-INVOICE-A');
    expect(page.text()).toContain('The invoice could not be read');
    expect(page.text()).not.toContain('synthetic retained invoice diagnostics');
    await page.click('Try again');
    const retry = replacement.next('invoice');
    expect(retry.args).toEqual(['A']);
    await settle(retry, invoice('A'));
    expect(page.text()).toContain('SYNTHETIC-INVOICE-A');
    expect(page.alerts()).toHaveLength(0);
  });

  it('ignores an old summary completing after unmount without starting actions', async () => {
    const page = await mount('usage');
    const oldSummary = page.fake.next('load');
    await page.unmount();
    await settle(oldSummary, usage());
    expect(page.fake.count('actions')).toBe(0);
  });
});
