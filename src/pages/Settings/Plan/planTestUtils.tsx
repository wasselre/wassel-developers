import { useState, type ReactElement, type ReactNode } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer, type ReactTestRendererJSON } from 'react-test-renderer';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import type { AlertSettings, PlanApi, StatementMonth, StorageHistoryRow, StorageUsage, SubscriptionsData, WalletStatement, WalletSummary, WalletUsage } from './planApi';

export const testEnvironment = {
  language: 'en' as 'en' | 'ar',
  phone: false,
  permissions: {} as Record<string, boolean>,
  services: {} as Record<string, boolean>,
  pages: {} as Record<string, boolean>,
};

const store = {
  get language() { return testEnvironment.language; },
};
function useAppStore<T>(selector: (state: typeof store) => T): T { return selector(store); }
useAppStore.getState = () => store;
export const appStoreModule = { useAppStore };
export const accessModule = {
  useHas: (_kind: string, key: string) => testEnvironment.permissions[key] === true,
  useCan: (_kind: string, key: string) => testEnvironment.permissions[key] === true ? 'all' : 'none',
};
export const servicesModule = { serviceOn: (path: string) => testEnvironment.services[path] === true };
export const permissionModule = { useCanAccessPage: (page: string) => testEnvironment.pages[page] === true };
export const modalModule = {
  default: ({ open, title, children, footer }: { open: boolean; title?: string; children: ReactNode; footer?: ReactNode }) => open ? <section aria-label={title}><h2>{title}</h2>{children}{footer}</section> : null,
};
// Callback seam only; actual SearchPicker search/keyboard/panel semantics have rendered coverage.
export const searchModule = {
  SearchPicker: ({ label, options, value, onChange }: {
    label: string; options: Array<{ value: string; label: string }>; value: string; onChange: (value: string) => void;
  }) => {
    const [open, setOpen] = useState(false);
    return <section><button type="button" aria-expanded={open} onClick={() => setOpen(true)}>{label}: {options.find((option) => option.value === value)?.label}</button>
      {open && options.map((option) => <button type="button" role="option" key={option.value} aria-selected={option.value === value}
        onClick={() => { onChange(option.value); setOpen(false); }}>{option.label}</button>)}</section>;
  },
};
export const overlayModule = {
  Overlay: ({ open, title, children, primary, secondary, closeBlocked }: {
    open: boolean; title: string; children: ReactNode; closeBlocked?: boolean;
    primary?: { label: string; onClick: () => void; busy?: boolean; disabledReason?: string };
    secondary?: { label: string; onClick: () => void; disabledReason?: string };
  }) => open ? <section aria-label={title}><h2>{title}</h2>{children}
    {secondary && <button type="button" disabled={closeBlocked || Boolean(secondary.disabledReason)} onClick={secondary.onClick}>{secondary.label}</button>}
    {primary && <button type="button" disabled={primary.busy || Boolean(primary.disabledReason)} onClick={primary.onClick}>{primary.label}</button>}
  </section> : null,
};
export const confirmModule = {
  default: ({ open, title, message, confirmLabel, cancelLabel, onConfirm, onClose, busy }: { open: boolean; title: string; message: ReactNode; confirmLabel: string; cancelLabel: string; onConfirm: () => void; onClose: () => void; busy?: boolean }) => open ? <section aria-label={title}><h2>{title}</h2><div>{message}</div><button type="button" disabled={busy} onClick={onClose}>{cancelLabel}</button><button type="button" disabled={busy} onClick={onConfirm}>{confirmLabel}</button></section> : null,
};

let activeInput: ReactTestInstance | null = null;
export function resetPlanTestEnvironment(): void {
  activeInput = null;
  testEnvironment.phone = false;
  // Browser-dependent shared UI is modelled here; real layout/focus is exercised by the private rendered driver.
  vi.stubGlobal('window', {
    setTimeout: (callback: () => void, delay: number) => globalThis.setTimeout(callback, delay),
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(timer),
    addEventListener: () => undefined, removeEventListener: () => undefined,
    matchMedia: (query: string) => ({ matches: testEnvironment.phone ? query.includes('max-width') : query.includes('min-width'), addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
  testEnvironment.language = 'en';
  testEnvironment.permissions = {};
  testEnvironment.services = {};
  testEnvironment.pages = {};
}

export const summary: WalletSummary = {
  mode: 'wallet', shadow: false, state: 'active', balance_sar: 1700, included_sar: 280, included_month: '2026-11-01',
  held_sar: 42.5, floor_sar: 200, available_sar: 1737.5, owed_sar: 0, grace_since: null, read_only_on: null,
  runway_days: 17.4, today_spend_sar: 46.25, alarm_sar: 100, low_balance_sar: 200, low: false,
};
export const subscriptions: SubscriptionsData = {
  items: [{ id: 's1', item: 'storage_100', label_ar: 'حزمة تخزين', label_en: 'Storage pack', price_sar: null, quantity: 1, state: 'owed', starts_on: '2026-10-01', renews_on: '2026-12-01', cancel_at_period_end: false }],
  catalogue: [
    { item: 'storage_100', label_ar: 'حزمة تخزين', label_en: 'Storage pack', price_sar: null, self_serve: true },
    { item: 'seats', label_ar: 'مقاعد', label_en: 'Team seats', price_sar: 75, self_serve: true },
  ],
  requests: [{ id: 'r1', item: 'seats', quantity: 2, state: 'open', created_at: '2026-11-10T10:00:00Z', note: null }],
};
export const usage: WalletUsage = {
  month: '2026-11-01',
  by_service: [{ service_key: 'ai', label_ar: 'الذكاء الاصطناعي', label_en: 'AI use', amount_sar: 138.65, quantity: 1840, unit: 'actions' }],
  by_day: [{ day: '2026-11-01', amount_sar: 50.25 }, { day: '2026-11-02', amount_sar: 88.4 }],
};
export const storage: StorageUsage = {
  db_bytes: 3_200_000_000, files_bytes: 24_000_000_000, total_bytes: 27_200_000_000,
  by_bucket: [{ bucket: 'project-files', bytes: 24_000_000_000 }], read_at: '2026-11-11T09:30:00Z', cached: true,
  quota_bytes: 100_000_000_000, used_pct: 27.2, level: 'ok',
};
export const storageHistory: StorageHistoryRow[] = [{ day: '2026-11-10', db_bytes: 3_000_000_000, files_bytes: 20_000_000_000, total_bytes: 23_000_000_000, quota_bytes: 100_000_000_000, used_pct: 23, read_at: '2026-11-10T09:30:00Z' }];
export const statementMonth: StatementMonth = {
  month: '2026-10-01', opening_sar: 1400, topups_sar: 1000, money_in_sar: 1000, money_out_sar: 700,
  charges_by_service: { ai: 590, storage: 110 }, holds_open_sar: 42.5, included_granted_sar: 300,
  included_expired_sar: 20, owed_sar: 0, closing_sar: 1700, closed_at: '2026-11-03T00:00:00Z', frozen: false,
};
export const statement: WalletStatement = {
  ...statementMonth,
  lines: [{ id: 1, kind: 'charge', service_key: 'ai', label_ar: 'الذكاء الاصطناعي', label_en: 'AI use', amount_sar: -590, pocket: 'main', ref: 'test-1', at: '2026-10-31T23:30:00Z', balance_after: 1700 }],
};
export const settings: AlertSettings = {
  low_balance_sar: 200, daily_alarm_sar: null, effective_low_balance_sar: 200, effective_daily_alarm_sar: 100,
  floor_sar: 200, recipients: ['p1'], pause_ai_on_alarm: true,
  people: [{ id: 'p1', name_ar: 'سارة', name_en: 'Sara' }, { id: 'p2', name_ar: 'فهد', name_en: 'Fahad' }],
};

export function makeApi(overrides: Partial<PlanApi> = {}): PlanApi {
  const missing = async (): Promise<never> => { throw new Error('Unexpected API call'); };
  return {
    summary: vi.fn(async () => summary), usage: vi.fn(missing), subscriptions: vi.fn(missing), storage: vi.fn(missing), storageHistory: vi.fn(missing),
    statements: vi.fn(missing), statement: vi.fn(missing), alertSettings: vi.fn(missing), saveAlertSettings: vi.fn(missing),
    startTopup: vi.fn(missing), confirmTopup: vi.fn(missing), requestSubscription: vi.fn(missing), cancelSubscription: vi.fn(missing),
    billingNotices: vi.fn(async () => []), readBillingNotice: vi.fn(async () => undefined),
    ...overrides,
  };
}

export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void } {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

export async function flush(): Promise<void> {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
}

export async function showLoading(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 320));
  });
}

export async function renderPlan(ui: ReactElement, route = '/'): Promise<ReactTestRenderer> {
  let renderer!: ReactTestRenderer;
  const content = route.startsWith('/settings/plan/statement/')
    ? <Routes><Route path="/settings/plan/statement/:month" element={ui} /></Routes>
    : ui;
  await act(async () => {
    renderer = create(<MemoryRouter initialEntries={[route]}>{content}</MemoryRouter>);
    await Promise.resolve();
  });
  await flush();
  return renderer;
}

function readableText(value: string): string { return value.replace(/ /g, ' ').replace(/[\u061c\u2066-\u2069]/g, ''); }
function jsonText(node: ReactTestRendererJSON | string | null): string {
  if (node === null) return '';
  if (typeof node === 'string') return readableText(node);
  return `${node.children?.map(jsonText).join(' ') ?? ''}`;
}
export function instanceText(instance: ReactTestInstance): string { return readableText(instance.children.map((child) => typeof child === 'string' ? child : instanceText(child)).join(' ')); }
export function text(renderer: ReactTestRenderer): string { const tree = renderer.toJSON(); return Array.isArray(tree) ? tree.map(jsonText).join(' ') : jsonText(tree); }
export function button(renderer: ReactTestRenderer, label: string): ReactTestInstance {
  return renderer.root.find((node) => node.type === 'button' && (node.props['aria-label'] === label || instanceText(node).includes(label)));
}
export function input(renderer: ReactTestRenderer, label: string): ReactTestInstance {
  const associated = renderer.root.findAll((node) => node.type === 'label' && instanceText(node) === label).map((node) => node.props.htmlFor);
  return renderer.root.find((node) => node.type === 'input' && (node.props['aria-label'] === label || associated.includes(node.props.id)));
}

export async function click(instance: ReactTestInstance): Promise<void> {
  await act(async () => {
    activeInput?.props.onBlur?.(); activeInput = null;
    instance.props.onClick({ preventDefault() {}, currentTarget: null }); await Promise.resolve();
  });
  await flush();
}
export async function change(instance: ReactTestInstance, value: string | boolean): Promise<void> {
  await act(async () => { activeInput = instance; instance.props.onChange({ target: { value, checked: value } }); await Promise.resolve(); });
  await flush();
}
export function hasButton(renderer: ReactTestRenderer, label: string): boolean {
  return renderer.root.findAll((node) => node.type === 'button' && (node.props['aria-label'] === label || instanceText(node).includes(label))).length > 0;
}
