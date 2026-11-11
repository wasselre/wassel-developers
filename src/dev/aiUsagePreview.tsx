/**
 * Development-only, in-memory preview of the real AI billing pages and client summary card. Every
 * operation is synthetic and local to this tab; resetting a scenario replaces its state. Nothing is
 * read from or written to a backend, and browser-reload persistence is deliberately not claimed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import AiUsagePage from '@/pages/Settings/AiUsagePage';
import AiInvoicePage from '@/pages/Settings/AiInvoicePage';
import ClientContextCard, { type ClientSummaryApi } from '@/pages/Followups/components/ClientContextCard';
import { useAiCostConfirm } from '@/components/AiCostConfirm';
import type { SavedClientSummary } from '@/lib/clientSummary/client';
import type { AiAction, AiBlocked, AiFeatureUse, AiInvoice, AiUsage, AiUsageApi } from '@/lib/aiUsage/client';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('Synthetic preview is development-only');

type Mode = 'open' | 'tight' | 'closed';
type Scenario = 'open' | 'tight' | 'closed' | 'below' | 'equal' | 'above' | 'accrued' | 'provider' | 'waiting' | 'legacy-contact';
type InvoiceVariant = 'issued' | 'void-credit-url' | 'void-credit-ref' | 'void-legacy';
type SummaryScenario = 'existing' | 'budget' | 'hourly' | 'unknown';

interface PreviewState {
  scenario: Scenario;
  ceiling: number | null;
  used: number;
  accruedExtra: number;
  admin: boolean;
  refuseNextSave: boolean;
  alertPcts: number[];
  alertPeople: string[];
  version: number;
  invoiceVariant: InvoiceVariant;
  manualPaused: Record<string, boolean>;
}

const people = [
  { id: 'p1', name_ar: 'سارة المالكي', name_en: 'Sara Almalki' },
  { id: 'p2', name_ar: 'فهد العتيبي', name_en: 'Fahad Alotaibi' },
];
const day = (n: number) => `2026-11-${String(n).padStart(2, '0')}`;
const SCENARIOS: Scenario[] = ['open', 'below', 'equal', 'above', 'accrued', 'provider', 'waiting', 'tight', 'closed', 'legacy-contact'];
const SCENARIO_LABEL: Record<Scenario, { en: string; ar: string }> = {
  open: { en: 'Open, ceiling 600', ar: 'مفتوح، السقف 600' },
  below: { en: 'Ceiling below allowance', ar: 'السقف أقل من المشمول' },
  equal: { en: 'Ceiling equals allowance', ar: 'السقف يساوي المشمول' },
  above: { en: 'Ceiling above allowance', ar: 'السقف فوق المشمول' },
  accrued: { en: 'Prior 600, lowered to 300 with extra due', ar: 'كان 600 ثم خُفض إلى 300 مع رسم مستحق' },
  provider: { en: 'Ceiling 600, provider limit 360', ar: 'السقف 600 وحد المزود 360' },
  waiting: { en: 'Budget waits; raise to resume', ar: 'انتظار للميزانية؛ ارفع السقف للاستئناف' },
  tight: { en: 'Close to the ceiling', ar: 'قريب من السقف' },
  closed: { en: 'At the ceiling; Wassel pause', ar: 'عند السقف؛ إيقاف من جهة وصل' },
  'legacy-contact': { en: 'Malformed legacy support email', ar: 'بريد دعم قديم غير صالح' },
};
const INVOICE_LABEL: Record<InvoiceVariant, { en: string; ar: string }> = {
  issued: { en: 'Issued linked invoice', ar: 'فاتورة صادرة مرتبطة' },
  'void-credit-url': { en: 'Void + credit note ref and URL', ar: 'ملغاة + مرجع ورابط إشعار ائتمان' },
  'void-credit-ref': { en: 'Void + credit note ref only', ar: 'ملغاة + مرجع إشعار ائتمان فقط' },
  'void-legacy': { en: 'Legacy void, credit note missing', ar: 'إلغاء قديم دون إشعار ائتمان' },
};

function scenarioState(scenario: Scenario): PreviewState {
  const base: PreviewState = {
    scenario, ceiling: 600, used: 138.6, accruedExtra: 0, admin: true, refuseNextSave: false,
    alertPcts: [50, 80, 100], alertPeople: [], version: 3, invoiceVariant: 'issued', manualPaused: {},
  };
  if (scenario === 'below') return { ...base, ceiling: 250 };
  if (scenario === 'equal' || scenario === 'accrued' || scenario === 'waiting' || scenario === 'tight' || scenario === 'closed') return {
    ...base, ceiling: null,
    used: scenario === 'accrued' ? 390 : scenario === 'tight' ? 299.7 : scenario === 'waiting' || scenario === 'closed' ? 300.42 : 138.6,
    accruedExtra: scenario === 'accrued' ? 90 : 0,
  };
  if (scenario === 'above') return { ...base, ceiling: 450 };
  return base;
}

function modeOf(state: PreviewState): Mode {
  if (state.scenario === 'tight') return 'tight';
  if (state.scenario === 'closed' || state.scenario === 'waiting' || state.scenario === 'accrued') return 'closed';
  return 'open';
}

function usage(state: PreviewState): AiUsage {
  const mode = modeOf(state);
  const closed = mode === 'closed';
  const allowance = 300;
  const ceiling = state.ceiling ?? allowance;
  const over = Math.max(0, state.used - allowance);
  const extra = state.accruedExtra;
  const absorbed = Math.max(0, over - extra);
  const waiting: Partial<Record<string, number>> = state.scenario === 'waiting' ? { file_tagging: 4, client_summary: 2, studio_writer: 1 } : {};
  const assistantBlocked: AiBlocked | null = mode === 'tight' ? 'budget_tight' : closed ? 'budget_reached' : null;
  const bigBlocked: AiBlocked | null = closed ? 'budget_reached' : null;
  const feature = (key: string, label_ar: string, label_en: string, calls: number, sar: number, failed: number): AiFeatureUse => ({
    key, label_ar, label_en,
    state: state.manualPaused[key] ? 'paused' as const : key === 'file_tagging' && state.scenario === 'closed' ? 'paused' as const : 'on' as const,
    paused_reason: state.manualPaused[key] ? 'manual' as const : key === 'file_tagging' && state.scenario === 'closed' ? 'rejected_key' as const : null,
    paused_at: state.manualPaused[key] || (key === 'file_tagging' && state.scenario === 'closed') ? '2026-11-03T17:00:00Z' : null,
    retry_at: key === 'file_tagging' && state.scenario === 'closed' ? '2026-11-03T19:00:00Z' : null,
    blocked: state.manualPaused[key] || (key === 'file_tagging' && state.scenario === 'closed') ? 'feature_paused' as const : key === 'whatsapp_assistant' ? assistantBlocked : bigBlocked,
    waiting: key === 'file_tagging' ? waiting.file_tagging ?? 0 : key === 'client_summary' ? waiting.client_summary ?? 0 : 0,
    calls, sar, failed,
  });
  const liveInvoice = state.invoiceVariant === 'issued';
  return {
    month: '2026-11-01', current_month: '2026-11-01', is_current: true, closed: false, time_zone: 'Asia/Riyadh',
    plan: { key: 'base', label_ar: 'الباقة الأساسية', label_en: 'Base plan' },
    allowance_sar: allowance, ceiling_sar: ceiling, admin_ceiling_sar: ceiling, ceiling_is_allowance: state.ceiling === null, prepaid_sar: 0,
    used_sar: state.used, held_sar: mode === 'open' ? 1.2 : 0, remaining_sar: Math.max(0, ceiling - state.used - (mode === 'open' ? 1.2 : 0)), budget_state: mode,
    over_sar: over, from_credit_sar: 0, extra_sar: extra, absorbed_sar: absorbed,
    max_extra_sar: Math.max(extra, ceiling - allowance, 0),
    reached_at: mode === 'open' ? null : '2026-11-03T18:20:00Z', vat_pct: 15,
    waiting,
    calls: { billable: 1840, failed: 12, unknown: 0, free: 35, refused: mode === 'open' ? 0 : 9, priced_late: 1 },
    push_on: false, provider_ceiling_sar: state.scenario === 'provider' ? 360 : 360.75,
    admins: [{ name_ar: people[0]!.name_ar, name_en: people[0]!.name_en }],
    support: state.scenario === 'legacy-contact'
      ? { email: { legacy: true }, phone: '+966 11 000 0000' }
      : { email: 'support@example.test', phone: '+966 11 000 0000' },
    features: [
      feature('whatsapp_assistant', 'مساعد واتساب', 'WhatsApp assistant', 1210, closed ? 210.3 : 96.4, 4),
      feature('client_summary', 'ملخص العميل', 'Client summary', 402, 31.9, 0),
      feature('file_tagging', 'قراءة الملفات وتصنيفها', 'File reading and tagging', 228, closed ? 58.2 : 10.3, 8),
      feature('translation', 'الترجمة', 'Translation', 3, 0.003, 0),
    ],
    people: [
      { user_id: 'p1', name_ar: people[0]!.name_ar, name_en: people[0]!.name_en, calls: 520, sar: 44.1 },
      { user_id: 'p2', name_ar: people[1]!.name_ar, name_en: people[1]!.name_en, calls: 380, sar: 31.7 },
      { user_id: null, name_ar: null, name_en: null, calls: 1240, sar: closed ? 224.6 : 62.8 },
    ],
    days: [1, 2, 3].map((n) => ({ day: day(n), calls: 600 + n * 10, sar: (closed ? 100 : 46) + n })),
    months: [
      { month: '2026-11-01', used_sar: state.used, allowance_sar: allowance, closed: false, from_credit_sar: 0, extra_sar: extra, absorbed_sar: absorbed, invoice: null },
      { month: '2026-10-01', used_sar: 450, allowance_sar: allowance, closed: true, from_credit_sar: 0, extra_sar: 150, absorbed_sar: 0,
        invoice: { id: 'inv1', number: 'WD-TEST-202610', status: liveInvoice ? 'issued' : 'void', total_sar: 172.5, due_on: '2026-11-17' } },
      { month: '2026-09-01', used_sar: 380, allowance_sar: allowance, closed: true, from_credit_sar: 80, extra_sar: 0, absorbed_sar: 0, invoice: null },
    ],
    invoice: null,
    open_invoices: liveInvoice ? [{ id: 'inv1', number: 'WD-TEST-202610', status: 'issued', total_sar: 172.5, due_on: '2026-11-17', month: '2026-10-01' }] : [],
    can_manage: state.admin, can_pay: state.admin, topup: { min_sar: 50, max_sar: 20000 },
    settings: state.admin ? { ceiling_sar: state.ceiling, alert_pcts: state.alertPcts, alert_user_ids: state.alertPeople, version: state.version, people } : null,
  };
}

const actions: AiAction[] = Array.from({ length: 6 }, (_, i) => ({
  id: `a${i}`, at: `2026-11-03T1${i}:0${i}:00Z`, feature: i % 2 ? 'client_summary' : 'whatsapp_assistant',
  feature_ar: i % 2 ? 'ملخص العميل' : 'مساعد واتساب', feature_en: i % 2 ? 'Client summary' : 'WhatsApp assistant',
  user_id: i % 3 ? 'p1' : null, name_ar: i % 3 ? people[0]!.name_ar : null, name_en: i % 3 ? people[0]!.name_en : null,
  operation: null, class: i === 4 ? 'failed' : 'billable', sar: i === 4 ? null : 0.07 + i / 100,
}));

const baseInvoice: AiInvoice = {
  id: 'inv1', number: 'WD-TEST-202610', month: '2026-10-01', status: 'issued', issued_at: '2026-11-03T08:00:00Z', due_on: '2026-11-17', currency: 'SAR',
  net_sar: 150, vat_pct: 15, vat_sar: 22.5, total_sar: 172.5,
  lines: [{ description_ar: 'استخدام الذكاء الاصطناعي بعد المشمول في الباقة الأساسية، أكتوبر 2026', description_en: 'AI use beyond the Base plan allowance, October 2026', quantity: 1, unit_sar: 150, net_sar: 150 }],
  issuer: { name_en: 'Sample issuer', name_ar: 'مُصدر تجريبي', address: 'Sample address' },
  buyer: { name_en: 'Test Developer', name_ar: 'شركة الاختبار' },
  connector_status: 'sent', connector_url: 'https://invoices.example.test/tax-1', credit_note_ref: null, credit_note_url: null, credit_note_at: null, paid_at: null, paid_method: null,
  statement: { month: '2026-10-01', allowance_sar: 300, approved_ceiling_sar: 600, used_sar: 450, over_sar: 150, prepaid_sar: 0, extra_sar: 150, absorbed_sar: 0,
    vat_pct: 15, vat_sar: 22.5, total_sar: 172.5, closed: true,
    by_feature: [{ feature: 'whatsapp_assistant', label_ar: 'مساعد واتساب', label_en: 'WhatsApp assistant', calls: 2100, sar: 390 },
      { feature: 'client_summary', label_ar: 'ملخص العميل', label_en: 'Client summary', calls: 600, sar: 60 }] },
  can_pay: true,
};

function invoiceFor(variant: InvoiceVariant): AiInvoice {
  if (variant === 'issued') return baseInvoice;
  return {
    ...baseInvoice, status: 'void', can_pay: false,
    credit_note_ref: variant === 'void-legacy' ? null : 'CN-TEST-1',
    credit_note_url: variant === 'void-credit-url' ? 'https://invoices.example.test/credit-note-1' : null,
    credit_note_at: variant === 'void-legacy' ? null : '2026-11-04T08:00:00Z',
  };
}

function savedSummary(scenario: SummaryScenario, completed = false): SavedClientSummary {
  const isAr = useAppStore.getState().language === 'ar';
  const waiting_for = scenario === 'budget' ? 'budget_reached' : scenario === 'hourly' ? 'hourly_cap' : scenario === 'unknown' ? 'feature_paused' : null;
  return {
    summary: isAr ? 'عميل تجريبي يفضل شقة قريبة من الخدمات. هذه بيانات محلية لاختبار التفاف النص.' : 'A synthetic client prefers an apartment near amenities. This local copy checks text wrapping.',
    covered_until: completed ? '2026-11-04T12:00:00Z' : '2026-11-04T09:00:00Z', generated_at: completed ? '2026-11-04T12:00:00Z' : '2026-11-04T09:00:00Z',
    mode: 'full', stale: !completed && scenario !== 'existing', pending: !completed && scenario !== 'existing', last_error: null,
    waiting_for: completed ? null : waiting_for,
    ask_admins: completed || scenario === 'existing' ? [] : [{ name_ar: people[0]!.name_ar, name_en: people[0]!.name_en }],
  };
}

const TOOL_BUTTON = 'px-2 py-1 border border-sand rounded bg-white';

function EstimatePreview({ api }: { api: AiUsageApi }) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const { confirmCost, costDialog } = useAiCostConfirm(api);
  const [answer, setAnswer] = useState<boolean | null>(null);
  return <section className="card m-6 p-5">
    <button type="button" className={TOOL_BUTTON} onClick={() => {
      setAnswer(null);
      void confirmCost({ feature: 'studio_writer', units: 10, what: { en: 'Read ten synthetic posts and find their types.', ar: 'قراءة عشرة منشورات تجريبية وإيجاد أنواعها.' } }).then(setAnswer);
    }}>{isAr ? 'افتح حوار التكلفة الصغيرة الحقيقي' : 'Open the real tiny-cost dialog'}</button>
    {answer !== null && <span role="status" className="ms-3 text-sm">{answer ? (isAr ? 'تمت المتابعة (تجريبي).' : 'Continued (synthetic).') : (isAr ? 'تم الإلغاء.' : 'Cancelled.')}</span>}
    {costDialog}
  </section>;
}

function Preview() {
  const language = useAppStore((s) => s.language);
  const isAr = language === 'ar';
  const t = (en: string, ar: string) => (isAr ? ar : en);
  useEffect(() => {
    const root = document.documentElement;
    const originalDir = root.getAttribute('dir');
    const originalLang = root.getAttribute('lang');
    root.dir = isAr ? 'rtl' : 'ltr';
    root.lang = isAr ? 'ar' : 'en';
    return () => {
      if (originalDir === null) root.removeAttribute('dir');
      else root.setAttribute('dir', originalDir);
      if (originalLang === null) root.removeAttribute('lang');
      else root.setAttribute('lang', originalLang);
    };
  }, [isAr]);

  const stateRef = useRef<PreviewState>(scenarioState('open'));
  const summaryRef = useRef<{
    scenario: SummaryScenario;
    next: 'normal' | 'complete' | 'fail-then-complete' | 'fail-check-then-complete';
    initialReads: number;
  }>({ scenario: 'existing', next: 'normal', initialReads: 0 });
  const [, setRevision] = useState(0);
  const [summaryKey, setSummaryKey] = useState(0);
  const [scenarioKey, setScenarioKey] = useState(0);
  const [invoiceKey, setInvoiceKey] = useState(0);
  const commit = useCallback((next: PreviewState) => { stateRef.current = next; setRevision((n) => n + 1); }, []);
  const navigate = useNavigate();

  const api = useMemo<AiUsageApi>(() => ({
    load: async () => usage(stateRef.current),
    billingMode: async () => 'ai_postpaid',
    actions: async (_m, feature, _u, before) => (before ? [] : actions.filter((a) => !feature || a.feature === feature)),
    saveSettings: async (ceiling, alertPcts, alertPeople, version) => {
      const current = stateRef.current;
      if (current.refuseNextSave) {
        commit({ ...current, refuseNextSave: false });
        throw new Error('Permission required: AI ceiling and alerts');
      }
      if (version !== current.version) throw new Error('version_mismatch');
      const reopened = (ceiling ?? 300) > current.used;
      const next: PreviewState = {
        ...current, ceiling, alertPcts, alertPeople, version: current.version + 1,
        scenario: reopened && (current.scenario === 'waiting' || current.scenario === 'tight' || current.scenario === 'closed') ? 'open' : current.scenario,
        accruedExtra: reopened ? Math.max(current.accruedExtra, Math.max(0, current.used - 300)) : current.accruedExtra,
      };
      commit(next);
      return usage(next);
    },
    setFeature: async (key, on) => {
      const current = stateRef.current;
      const next = { ...current, manualPaused: { ...current.manualPaused, [key]: !on } };
      commit(next);
      return usage(next);
    },
    invoice: async () => invoiceFor(stateRef.current.invoiceVariant),
    statement: async () => baseInvoice.statement!,
    estimate: async (feature, units) => ({
      feature, label_ar: 'كاتب المحتوى', label_en: 'Content writer', units, basis: 'history', calls_seen: 8,
      per_unit_sar: 0.0003, estimate_sar: 0.003, fits: true, paused: false, remaining_sar: 200,
    }),
    paymentStatus: async () => { throw new Error('not in the preview'); },
    startTopup: async () => { throw new Error('Card payments are switched off in the preview.'); },
    payInvoice: async () => { throw new Error('Card payments are switched off in the preview.'); },
    confirmPayment: async () => { throw new Error('not in the preview'); },
  }), [commit]);

  const summaryApi = useMemo<ClientSummaryApi>(() => ({
    load: async (_clientId, check) => {
      const current = summaryRef.current;
      if (current.initialReads > 0) {
        current.initialReads -= 1;
        return savedSummary(current.scenario);
      }
      if (current.next === 'fail-check-then-complete') {
        if (!check) return savedSummary(current.scenario);
        current.next = 'complete';
        throw new Error('Synthetic transient summary check failure');
      }
      if (current.next === 'fail-then-complete') {
        current.next = 'complete';
        throw new Error('Synthetic transient summary read failure');
      }
      if (current.next === 'complete') {
        current.next = 'normal';
        return savedSummary(current.scenario, true);
      }
      return savedSummary(current.scenario);
    },
    refresh: async () => undefined,
  }), []);

  const chooseScenario = (scenario: Scenario) => {
    commit({ ...scenarioState(scenario), admin: stateRef.current.admin, invoiceVariant: stateRef.current.invoiceVariant });
    setScenarioKey((n) => n + 1);
  };
  const chooseInvoice = (invoiceVariant: InvoiceVariant) => {
    commit({ ...stateRef.current, invoiceVariant });
    setInvoiceKey((n) => n + 1);
    navigate('/settings/ai-usage/invoice/inv1');
  };
  const chooseSummary = (scenario: SummaryScenario) => {
    summaryRef.current = { scenario, next: 'normal', initialReads: 0 };
    setSummaryKey((n) => n + 1);
    navigate('/summary');
  };

  const prepareSummaryPoll = (next: 'complete' | 'fail-then-complete') => {
    summaryRef.current = { scenario: 'budget', next, initialReads: 2 };
    setSummaryKey((n) => n + 1);
    navigate('/summary');
  };

  const prepareSummaryCheckFailure = () => {
    summaryRef.current = { scenario: 'budget', next: 'fail-check-then-complete', initialReads: 1 };
    setSummaryKey((n) => n + 1);
    navigate('/summary');
  };

  return <div className="min-h-screen bg-cream">
    <div className="flex flex-wrap gap-2 p-2 text-xs border-b border-sand bg-white" dir={isAr ? 'rtl' : 'ltr'}>
      <button className={TOOL_BUTTON} onClick={() => useAppStore.setState({ language: isAr ? 'en' : 'ar' })}>{isAr ? 'English' : 'العربية'}</button>
      <button className={TOOL_BUTTON} onClick={() => navigate('/settings/ai-usage')}>{t('AI use', 'استخدام الذكاء الاصطناعي')}</button>
      {SCENARIOS.filter((scenario) => scenario !== stateRef.current.scenario).map((scenario) => <button key={scenario} className={TOOL_BUTTON} onClick={() => { chooseScenario(scenario); navigate('/settings/ai-usage'); }}>{t(SCENARIO_LABEL[scenario].en, SCENARIO_LABEL[scenario].ar)}</button>)}
      <button className={TOOL_BUTTON} onClick={() => { commit({ ...stateRef.current, admin: !stateRef.current.admin }); setScenarioKey((n) => n + 1); }}>{stateRef.current.admin ? t('View as viewer', 'العرض كمشاهد') : t('View as admin', 'العرض كمشرف')}</button>
      <button className={TOOL_BUTTON} onClick={() => { commit({ ...stateRef.current, admin: true, refuseNextSave: true }); setScenarioKey((n) => n + 1); navigate('/settings/ai-usage'); }}>{t('Refuse next save once', 'ارفض الحفظ التالي مرة واحدة')}</button>
      <button className={TOOL_BUTTON} onClick={() => chooseScenario(stateRef.current.scenario)}>{t('Reset this scenario', 'إعادة ضبط هذا السيناريو')}</button>
      {(Object.keys(INVOICE_LABEL) as InvoiceVariant[]).map((variant) => <button key={variant} className={TOOL_BUTTON} onClick={() => chooseInvoice(variant)}>{t(INVOICE_LABEL[variant].en, INVOICE_LABEL[variant].ar)}</button>)}
      {(['existing', 'budget', 'hourly', 'unknown'] as SummaryScenario[]).map((scenario) => <button key={scenario} className={TOOL_BUTTON} onClick={() => chooseSummary(scenario)}>{
        scenario === 'existing' ? t('Summary: existing freshness', 'ملخص: حداثة موجودة')
          : scenario === 'budget' ? t('Summary: budget wait', 'ملخص: انتظار الميزانية')
            : scenario === 'hourly' ? t('Summary: hourly wait', 'ملخص: انتظار الساعة') : t('Summary: unknown wait', 'ملخص: سبب غير معروف')
      }</button>)}
      <button className={TOOL_BUTTON} onClick={() => prepareSummaryPoll('complete')}>{t('Next summary read completes', 'قراءة الملخص التالية تكتمل')}</button>
      <button className={TOOL_BUTTON} onClick={() => prepareSummaryPoll('fail-then-complete')}>{t('Next read fails, retry completes', 'القراءة التالية تفشل ثم تكتمل إعادة المحاولة')}</button>
      <button className={TOOL_BUTTON} onClick={prepareSummaryCheckFailure}>{t('Check fails once; next passive read completes', 'الفحص يفشل مرة واحدة؛ ثم تكتمل القراءة السلبية التالية')}</button>
      <span className="p-1 text-charcoal/60">{t('Synthetic memory only; reset replaces this tab\'s scenario. No reload persistence or backend writes.', 'ذاكرة تجريبية فقط؛ إعادة الضبط تستبدل سيناريو هذا التبويب. لا حفظ بعد إعادة التحميل ولا كتابة في الخادم.')}</span>
    </div>
    <Routes>
      <Route path="/settings/ai-usage" element={<AiUsagePage key={scenarioKey} api={api} />} />
      <Route path="/settings/ai-usage/invoice/:id" element={<AiInvoicePage key={invoiceKey} api={api} />} />
      <Route path="/summary" element={<>
        <div className="p-6 pb-0 max-w-3xl">
          <ClientContextCard key={summaryKey} clientId="synthetic-client" client={{ client_stage: isAr ? 'عميل محتمل' : 'Prospect', client_status: isAr ? 'نشط' : 'Active' }} currentFollowupId="" phones={['+966 50 123 4567']} summaryApi={summaryApi} />
        </div>
        <EstimatePreview api={api} />
      </>} />
    </Routes>
  </div>;
}

createRoot(document.getElementById('root')!).render(<MemoryRouter initialEntries={['/settings/ai-usage']}><Preview /></MemoryRouter>);
