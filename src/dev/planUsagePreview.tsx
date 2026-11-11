import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Modal from '@/components/ui/Modal';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import OverviewTab from '@/pages/Settings/Plan/OverviewTab';
import SubscriptionsTab from '@/pages/Settings/Plan/SubscriptionsTab';
import UsageTab from '@/pages/Settings/Plan/UsageTab';
import StorageTab from '@/pages/Settings/Plan/StorageTab';
import StatementsTab from '@/pages/Settings/Plan/StatementsTab';
import SettingsTab from '@/pages/Settings/Plan/SettingsTab';
import StatementPage from '@/pages/Settings/Plan/StatementPage';
import { PlanButton, PlanEmpty, TextField } from '@/pages/Settings/Plan/planShared';
import type { AlertSettings, PlanApi, StatementMonth, SubscriptionsData, WalletStatement, WalletSummary } from '@/pages/Settings/Plan/planApi';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('Synthetic preview is development-only');

type Scenario = 'normal' | 'shadow' | 'low' | 'owed' | 'grace' | 'read_only' | 'storage_warning' | 'storage_full' | 'empty' | 'error' | 'loading';
type Tab = 'overview' | 'subscriptions' | 'usage' | 'storage' | 'statements' | 'settings' | 'statement';
type Choice<T extends string> = { id: T; en: string; ar: string };

const scenarios: Choice<Scenario>[] = [
  { id: 'normal', en: 'Normal', ar: 'طبيعي' }, { id: 'shadow', en: 'Wallet not switched on', ar: 'المحفظة غير مفعلة' },
  { id: 'low', en: 'Low balance', ar: 'رصيد منخفض' }, { id: 'owed', en: 'Amount owed', ar: 'مبلغ مستحق' },
  { id: 'grace', en: 'Grace period', ar: 'فترة السماح' }, { id: 'read_only', en: 'Read only', ar: 'للقراءة فقط' },
  { id: 'storage_warning', en: 'Storage 80%', ar: 'التخزين 80%' }, { id: 'storage_full', en: 'Storage full', ar: 'التخزين ممتلئ' },
  { id: 'empty', en: 'Empty', ar: 'فارغ' }, { id: 'error', en: 'Read error', ar: 'خطأ قراءة' }, { id: 'loading', en: 'Loading', ar: 'جارٍ التحميل' },
];
const tabs: Choice<Tab>[] = [
  { id: 'overview', en: 'Overview', ar: 'نظرة عامة' }, { id: 'subscriptions', en: 'Subscriptions', ar: 'الاشتراكات' },
  { id: 'usage', en: 'Usage', ar: 'الاستخدام' }, { id: 'storage', en: 'Storage', ar: 'التخزين' },
  { id: 'statements', en: 'Statements', ar: 'كشوف الحساب' }, { id: 'statement', en: 'Statement detail', ar: 'تفاصيل الكشف' },
  { id: 'settings', en: 'Settings', ar: 'الإعدادات' },
];

const baseSummary: WalletSummary = {
  mode: 'wallet', shadow: false, state: 'active', balance_sar: 1700, included_sar: 280, included_month: '2026-11-01', held_sar: 42.5,
  floor_sar: 200, available_sar: 1737.5, owed_sar: 0, grace_since: null, read_only_on: null, runway_days: 17.4,
  today_spend_sar: 46.25, alarm_sar: 100, low_balance_sar: 200, low: false, topup_min_sar: 50, topup_max_sar: 1000,
};
function summaryFor(scenario: Scenario): WalletSummary {
  if (scenario === 'shadow') return { ...baseSummary, mode: 'ai_postpaid', shadow: true };
  if (scenario === 'low') return { ...baseSummary, available_sar: 45, balance_sar: 250, low: true, runway_days: 2.1 };
  if (scenario === 'owed') return { ...baseSummary, owed_sar: 125.5 };
  if (scenario === 'grace') return { ...baseSummary, state: 'grace', owed_sar: 125.5, grace_since: '2026-11-08T09:00:00Z', read_only_on: '2026-11-18T09:00:00Z' };
  if (scenario === 'read_only') return { ...baseSummary, state: 'read_only', owed_sar: 125.5, read_only_on: '2026-11-11T00:00:00Z' };
  if (scenario === 'empty') return { ...baseSummary, balance_sar: 0, included_sar: 0, held_sar: 0, available_sar: 0, runway_days: null, today_spend_sar: 0 };
  return baseSummary;
}
const baseSubscriptions: SubscriptionsData = {
  items: [
    { id: 's1', item: 'base', label_ar: 'الباقة الأساسية', label_en: 'Base plan', price_sar: null, quantity: 1, state: 'active', starts_on: '2026-01-01', renews_on: '2026-12-01', cancel_at_period_end: false },
    { id: 's2', item: 'storage_100', label_ar: 'حزمة تخزين 100 غيغابايت', label_en: '100 GB storage pack', price_sar: 100, quantity: 1, state: 'owed', starts_on: '2026-10-01', renews_on: '2026-12-01', cancel_at_period_end: false },
  ],
  catalogue: [
    { item: 'base', label_ar: 'الباقة الأساسية', label_en: 'Base plan', price_sar: null, self_serve: false },
    { item: 'storage_100', label_ar: 'حزمة تخزين 100 غيغابايت', label_en: '100 GB storage pack', price_sar: 100, self_serve: true },
    { item: 'extra_people', label_ar: 'مقاعد إضافية للفريق', label_en: 'Extra team seats', price_sar: 75, self_serve: true },
  ],
  requests: [{ id: 'r1', item: 'extra_people', quantity: 2, state: 'open', created_at: '2026-11-10T10:00:00Z', note: null }],
};
const baseMonth: StatementMonth = {
  month: '2026-10-01', opening_sar: 1400, topups_sar: 1000, money_in_sar: 1300, money_out_sar: 700, charges_by_service: { ai: 590, storage: 110 },
  holds_open_sar: 42.5, included_granted_sar: 300, included_expired_sar: 20, owed_sar: 0, closing_sar: 1700, closed_at: '2026-11-03T00:00:00Z', frozen: false,
};
const baseStatement: WalletStatement = {
  ...baseMonth,
  lines: [
    { id: 1, kind: 'topup', service_key: null, label_ar: null, label_en: null, amount_sar: 1000, pocket: 'main', ref: 'synthetic-1', at: '2026-10-03T10:00:00Z', balance_after: 2400 },
    { id: 2, kind: 'charge', service_key: 'ai', label_ar: 'استخدام الذكاء الاصطناعي', label_en: 'AI use', amount_sar: -590, pocket: 'main', ref: 'synthetic-2', at: '2026-10-31T10:00:00Z', balance_after: 1810 },
    { id: 3, kind: 'charge', service_key: 'storage', label_ar: 'التخزين', label_en: 'Storage', amount_sar: -110, pocket: 'main', ref: 'synthetic-3', at: '2026-10-31T11:00:00Z', balance_after: 1700 },
  ],
};
const baseSettings: AlertSettings = {
  low_balance_sar: 200, daily_alarm_sar: null, effective_low_balance_sar: 200, effective_daily_alarm_sar: 100,
  floor_sar: 200, recipients: ['p1'], pause_ai_on_alarm: true,
  people: [{ id: 'p1', name_ar: 'سارة المالكي', name_en: 'Sara Almalki' }, { id: 'p2', name_ar: 'فهد العتيبي', name_en: 'Fahad Alotaibi' }],
};
function subscriptionsFor(scenario: Scenario): SubscriptionsData {
  return scenario === 'empty' ? { items: [], catalogue: [], requests: [] } : baseSubscriptions;
}
function settingsFor(scenario: Scenario): AlertSettings {
  return scenario === 'empty' ? { ...baseSettings, low_balance_sar: null, recipients: [], people: [], pause_ai_on_alarm: false } : baseSettings;
}

function makePreviewApi(scenario: Scenario): PlanApi {
  let subscriptions = subscriptionsFor(scenario);
  let settings = settingsFor(scenario);
  let addedStorage = 0;
  const respond = <T,>(data: T): Promise<T> => {
    if (scenario === 'loading') return new Promise<T>(() => undefined);
    if (scenario === 'error') return Promise.reject(new Error('Synthetic read failure'));
    return Promise.resolve(data);
  };
  return {
    summary: () => respond(summaryFor(scenario)),
    usage: (month) => respond({ month: month ?? '2026-11-01', by_service: scenario === 'empty' ? [] : [
      { service_key: 'ai', label_ar: 'الرسائل', label_en: 'Messages', amount_sar: 138.65, quantity: 1840, unit: 'message' },
      { service_key: 'storage', label_ar: 'التخزين', label_en: 'Storage', amount_sar: 100, quantity: 1, unit: 'month' },
    ], by_day: scenario === 'empty' ? [] : [1, 2, 3, 4, 5].map((day) => ({ day: `2026-11-${String(day).padStart(2, '0')}`, amount_sar: day * 12.35 })) }),
    subscriptions: () => respond(subscriptions),
    storage: (refresh) => {
      const totalBytes = scenario === 'empty' ? 0 : scenario === 'storage_warning' ? 85_200_000_000 : scenario === 'storage_full' ? 105_200_000_000 : 27_200_000_000;
      const quotaBytes = scenario === 'empty' ? 0 : 100_000_000_000 + addedStorage;
      return respond({
        db_bytes: scenario === 'empty' ? 0 : 3_200_000_000, files_bytes: scenario === 'empty' ? 0 : scenario === 'storage_warning' ? 82_000_000_000 : scenario === 'storage_full' ? 102_000_000_000 : 24_000_000_000,
        total_bytes: totalBytes,
        by_bucket: scenario === 'empty' ? [] : [{ bucket: 'project-files', bytes: 14_000_000_000 }, { bucket: 'customer-documents', bytes: 10_000_000_000 }, { bucket: 'internal-files', bytes: 500_000_000 }],
        read_at: '2026-11-11T09:30:00Z', cached: !refresh, quota_bytes: quotaBytes,
        used_pct: totalBytes / Math.max(1, quotaBytes) * 100, level: scenario === 'storage_full' ? 'full' : scenario === 'storage_warning' ? 'warn80' : 'ok',
      });
    },
    storageHistory: () => respond(scenario === 'empty' ? [] : Array.from({ length: 30 }, (_, index) => ({
      day: `2026-10-${String(index + 1).padStart(2, '0')}`, db_bytes: 3_000_000_000 + index * 4_000_000,
      files_bytes: 20_000_000_000 + index * 90_000_000, total_bytes: 23_000_000_000 + index * 94_000_000,
      quota_bytes: 100_000_000_000, used_pct: 23 + index * 0.094, read_at: '2026-11-11T09:30:00Z',
    }))),
    statements: () => respond({ months: scenario === 'empty' ? [] : [baseMonth], topups: scenario === 'empty' ? [] : [{ payment_id: 'payment-1', net_sar: 1000, vat_sar: 150, gross_sar: 1150, paid_at: '2026-11-03T10:00:00Z', method: 'transfer', bank_ref: null, tax_export_status: 'pending' }] }),
    statement: () => respond(baseStatement),
    alertSettings: () => respond(settings),
    saveAlertSettings: async (input) => {
      settings = { ...settings, low_balance_sar: input.p_low, daily_alarm_sar: input.p_alarm, floor_sar: input.p_floor, recipients: input.p_recipients, pause_ai_on_alarm: input.p_pause_ai };
      return settings;
    },
    startTopup: async () => { throw new Error('Card payments are switched off in this synthetic preview.'); },
    confirmTopup: async () => { throw new Error('Card payments are switched off in this synthetic preview.'); },
    requestSubscription: async (item, quantity) => {
      if (item.toLowerCase().includes('storage')) {
        const request = subscriptions.requests.find((entry) => entry.item === item && ['requested', 'in_progress', 'pending', 'open', 'approved'].includes(entry.state));
        if (request) return { already: true, ...request };
        addedStorage += 100_000_000_000;
        const pack = subscriptions.catalogue.find((entry) => entry.item === item);
        subscriptions = { ...subscriptions, items: [...subscriptions.items, { id: `activated-${Date.now()}`, item, label_ar: pack?.label_ar ?? 'حزمة تخزين', label_en: pack?.label_en ?? 'Storage pack', price_sar: pack?.price_sar ?? null, quantity, state: 'active', starts_on: '2026-11-11', renews_on: '2026-12-01', cancel_at_period_end: false }] };
        return { ok: true, item, quantity, state: 'active', activated: true };
      }
      subscriptions = { ...subscriptions, requests: [{ id: `request-${Date.now()}`, item, quantity, state: 'open', created_at: new Date().toISOString(), note: null }, ...subscriptions.requests] };
      return { ok: true };
    },
    cancelSubscription: async (id) => {
      subscriptions = { ...subscriptions, items: subscriptions.items.map((item) => item.id === id ? { ...item, cancel_at_period_end: true } : item) };
      return { ok: true };
    },
    billingNotices: () => respond([]),
    readBillingNotice: async () => undefined,
  };
}

function Frame({ scenario, tab, kind }: { scenario: Scenario; tab: Tab; kind: 'phone' | 'desktop' }) {
  const api = useMemo(() => makePreviewApi(scenario), [scenario]);
  const language = useAppStore((state) => state.language);
  const isAr = language === 'ar';
  return <section className={`${kind === 'phone' ? 'w-[390px] max-w-full rounded-[28px]' : 'min-w-0 flex-1 rounded-2xl'} shrink-0 overflow-hidden border border-brand-earth/20 bg-brand-cream`}>
    <div className="border-b border-brand-earth/20 bg-white px-4 py-2 text-base font-bold text-brand-earth">{kind === 'phone' ? (isAr ? 'هاتف · 390px' : 'Phone · 390px') : (isAr ? 'سطح المكتب' : 'Desktop')}</div>
    <MemoryRouter initialEntries={['/settings/plan/statement/2026-10']}>
      <Routes><Route path="/settings/plan/statement/:month" element={<>
        {tab === 'overview' && <div className="p-4"><OverviewTab api={api} /></div>}
        {tab === 'subscriptions' && <div className="p-4"><SubscriptionsTab api={api} /></div>}
        {tab === 'usage' && <div className="p-4"><UsageTab api={api} /></div>}
        {tab === 'storage' && <div className="p-4"><StorageTab api={api} /></div>}
        {tab === 'statements' && <div className="p-4"><StatementsTab api={api} /></div>}
        {tab === 'settings' && <div className="p-4"><SettingsTab api={api} /></div>}
        {tab === 'statement' && <StatementPage api={api} />}
      </>} /></Routes>
    </MemoryRouter>
  </section>;
}

function Preview() {
  const isAr = useAppStore((state) => state.language === 'ar');
  const [scenario, setScenario] = useState<Scenario>('normal');
  const [tab, setTab] = useState<Tab>('overview');
  const [scenarioOpen, setScenarioOpen] = useState(false);
  const [scenarioQuery, setScenarioQuery] = useState('');
  useEffect(() => {
    useAccessStore.setState({ status: 'ready', me: { is_owner: true, workspaces: [] } as never });
  }, []);
  useEffect(() => { document.documentElement.dir = isAr ? 'rtl' : 'ltr'; document.documentElement.lang = isAr ? 'ar' : 'en'; }, [isAr]);
  const currentScenario = scenarios.find((item) => item.id === scenario) ?? scenarios[0]!;
  const visibleScenarios = scenarios.filter((item) => `${item.en} ${item.ar}`.toLocaleLowerCase().includes(scenarioQuery.trim().toLocaleLowerCase()));
  const choiceClass = (selected: boolean) => `min-h-11 rounded-full border px-4 py-2 text-base font-bold ${selected ? 'border-brand-copper bg-brand-shade text-brand-cream' : 'border-brand-earth/20 bg-white text-brand-earth'}`;
  return <main className="min-h-screen bg-brand-cream p-4 font-tajawal text-brand-shade sm:p-6" dir={isAr ? 'rtl' : 'ltr'}>
    <h1 className="text-2xl font-bold text-brand-earth sm:text-[28px]">{isAr ? 'معاينة الباقة والاستخدام' : 'Plan and usage preview'}</h1>
    <p className="my-2 text-base leading-7 text-brand-earth">{isAr ? 'بيانات تجريبية في الذاكرة فقط. لا اتصال بقاعدة بيانات أو خدمة دفع.' : 'Synthetic in-memory data only. No database or payment service is contacted.'}</p>
    <section className="mb-4 grid gap-4 rounded-2xl border border-brand-earth/20 bg-white p-4">
      <fieldset><legend className="mb-2 text-base font-bold text-brand-earth">{isAr ? 'اللغة' : 'Language'}</legend><div className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={isAr} onClick={() => useAppStore.setState({ language: 'ar' })} className={choiceClass(isAr)}>العربية</button>
        <button type="button" aria-pressed={!isAr} onClick={() => useAppStore.setState({ language: 'en' })} className={choiceClass(!isAr)}>English</button>
      </div></fieldset>
      <fieldset><legend className="mb-2 text-base font-bold text-brand-earth">{isAr ? 'القسم' : 'Section'}</legend><div className="flex flex-wrap gap-2">{tabs.map((item) => <button key={item.id} type="button" aria-pressed={tab === item.id} onClick={() => setTab(item.id)} className={choiceClass(tab === item.id)}>{isAr ? item.ar : item.en}</button>)}</div></fieldset>
      <div><span className="mb-2 block text-base font-bold text-brand-earth">{isAr ? 'الحالة' : 'State'}</span><PlanButton tone="secondary" onClick={() => setScenarioOpen(true)}>{isAr ? currentScenario.ar : currentScenario.en}</PlanButton></div>
    </section>
    <div className="flex flex-wrap items-start gap-4"><Frame key={`phone-${scenario}-${tab}`} scenario={scenario} tab={tab} kind="phone" /><Frame key={`desktop-${scenario}-${tab}`} scenario={scenario} tab={tab} kind="desktop" /></div>
    <Modal open={scenarioOpen} onClose={() => { setScenarioOpen(false); setScenarioQuery(''); }} title={isAr ? 'حالة المعاينة' : 'Preview state'}>
      <div className="mb-4"><TextField label={isAr ? 'ابحث في الحالات' : 'Search states'} value={scenarioQuery} onChange={setScenarioQuery} type="search" inputMode="search" autoFocus /></div>
      {!visibleScenarios.length ? <PlanEmpty action={<PlanButton onClick={() => setScenarioQuery('')}>{isAr ? 'مسح البحث' : 'Clear search'}</PlanButton>}>{isAr ? 'لا توجد حالات تطابق البحث.' : 'No states match this search.'}</PlanEmpty> : <div className="grid gap-2">{visibleScenarios.map((item) => <button key={item.id} type="button" aria-pressed={scenario === item.id} onClick={() => { setScenario(item.id); setScenarioOpen(false); setScenarioQuery(''); }} className={choiceClass(scenario === item.id)}>{isAr ? item.ar : item.en}</button>)}</div>}
    </Modal>
  </main>;
}

useAppStore.setState({ language: 'ar' });
createRoot(document.getElementById('root')!).render(<Preview />);
