/**
 * Settings → AI use (docs/ai-billing.md). What the company's AI cost this month in riyals,
 * against its plan allowance and the ceiling its admins set; by feature, person and day; each
 * AI action and its cost; the statements and invoices; and, for admins, the ceiling and alerts.
 * It names features, never suppliers or models. The database decides what each person sees.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowUp, CreditCard, FileText, Pause, Play, RefreshCw, Save } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { serviceOn } from '@/lib/services';
import { dayText } from '@/lib/commerce/format';
import { formatRiyadhDateTime } from '@/lib/dateFormat';
import BackToSettings from './components/BackToSettings';
import { Button, AiPicker, ReadFailure } from './Plan/aiDesign';
import { Panel, PlanEmpty as Empty } from './Plan/planShared';
import { TextField, Tick } from '@/components/ui/standard/Field';
import { PageTop } from '@/components/ui/standard/PageTop';
import { LoadingShapes } from '@/components/ui/standard/States';
import { Overlay } from '@/components/ui/standard/Overlay';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { draftStorageKey, readDraft, writeDraft, removeDraft } from '@/components/ui/standard/drafts';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import {
  aiReadError, aiSar, aiSaveRefusal, aiSupportContact, aiUsageApi, blockedText, canResume, classText, countText, featurePlanText, featureVisible, monthText, pauseText, reportAiReadError, usedShare,
  type AiAction, type AiFeatureUse, type AiUsage, type AiUsageApi, type AiPayment,
} from '@/lib/aiUsage/client';
import { AiReadController, type AiReadTicket } from '@/lib/aiUsage/reads';
import WalletBudgetNotice from '@/lib/aiUsage/WalletBudgetNotice';

const SHARES = [25, 50, 80, 90, 100];
const PAGE = 50;
const DANGER_TEXT_STYLE = { color: '#8E2F22' };
const DANGER_NOTICE_STYLE = { ...DANGER_TEXT_STYLE, backgroundColor: '#F6DED8', borderColor: 'rgba(107,66,38,0.14)' };
const EARTH_TEXT_STYLE = { color: '#6B4226' };
const PLAN_STATUS_STYLE = { color: '#302820', backgroundColor: '#E8D9C0' };
const withVat = (v: number, vatPct: number) => Math.round(v * (1 + vatPct / 100) * 100) / 100;
/** Pausing these hands work to people at once, so the page asks first. */
const ASK_BEFORE_PAUSE = new Set(['whatsapp_assistant']);
type ActionsRead = { scope: string; status: 'loading' | 'success' | 'error'; items: AiAction[]; more: boolean; error: unknown; stale: boolean };
const emptyActions: ActionsRead = { scope: '', status: 'loading', items: [], more: false, error: null, stale: false };

export default function AiUsagePage({ api = aiUsageApi }: { api?: AiUsageApi }) {
  const narrow = useNarrowScreen();
  const identity = useAppStore((state) => state.authUid);
  const isAr = useAppStore((s) => s.language === 'ar');
  const addToast = useAppStore((s) => s.addToast);
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const money = (v: unknown) => aiSar(v, isAr);
  const count = (n: number | null | undefined) => countText(n, isAr);
  const [params, setParams] = useSearchParams();
  const [month, setMonth] = useState<string | null>(null);
  const [cachedData, setData] = useState<AiUsage | null>(null);
  const [billingMode, setBillingMode] = useState<string | null>(null);
  const [billingModeFailed, setBillingModeFailed] = useState(false);
  const [billingModeTry, setBillingModeTry] = useState(0);
  const [dataScope, setDataScope] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [errorScope, setErrorScope] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [featureFailure, setFeatureFailure] = useState<{ key: string; on: boolean } | null>(null);
  const [actionsSnapshot, setActionsRead] = useState<ActionsRead>(emptyActions);
  const [moreBusy, setMoreBusy] = useState(false);
  const [featureFilter, setFeatureFilter] = useState('');
  const [payment, setPayment] = useState<AiPayment | null>(null);
  const [paymentFailure, setPaymentFailure] = useState<{ id: string; error: unknown } | null>(null);
  const [askPause, setAskPause] = useState<string | null>(null);
  const lastAsked = useRef<string | null>(null);
  const ceilingInput = useRef<HTMLInputElement | null>(null);
  const readsRef = useRef<AiReadController | null>(null);
  if (!readsRef.current) readsRef.current = new AiReadController();
  const reads = readsRef.current;
  const readTicket = useRef<AiReadTicket | null>(null);
  const queryRef = useRef<string | null>(null);
  const loadRef = useRef<() => Promise<unknown>>(async () => undefined);
  const paymentRun = useRef(0);
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const requestedScope = `${month ?? ''}|${featureFilter}`;
  const requestedScopeRef = useRef(requestedScope);
  requestedScopeRef.current = requestedScope;
  const apiRef = useRef(api);
  apiRef.current = api;
  // Retained data is useful only under the query that produced it, including before effects run.
  const data = cachedData && dataScope === requestedScope ? cachedData : null;
  const visibleError = errorScope === requestedScope ? error : null;
  const actionsRead = actionsSnapshot.scope === requestedScope
    ? actionsSnapshot : { ...emptyActions, scope: requestedScope };
  useEffect(() => {
    reads.activate();
    return () => { paymentRun.current += 1; reads.dispose(); };
  }, [reads]);
  useEffect(() => {
    let active = true;
    void api.billingMode().then((mode) => {
      if (!active) return;
      setBillingMode(mode);
      setBillingModeFailed(false);
    }).catch((e: unknown) => {
      if (!active) return;
      reportAiReadError('billing mode', e);
      setBillingMode(null);
      setBillingModeFailed(true);
    });
    return () => { active = false; };
  }, [api, billingModeTry]);

  // The confirmation takes the focus; afterwards it goes back to that feature's button.
  useEffect(() => {
    if (askPause) {
      lastAsked.current = askPause;
      // The shared overlay focuses its visible safe secondary action.
      return;
    }
    const back = lastAsked.current;
    lastAsked.current = null;
    if (back) (document.getElementById(`ai-pause-${back}`) ?? document.getElementById(`ai-resume-${back}`))?.focus();
  }, [askPause, data]);

  const load = useCallback(async () => {
    const scope = requestedScope;
    const sameQuery = queryRef.current === scope;
    const ticket = reads.begin(scope);
    readTicket.current = ticket;
    setErrorScope(scope);
    setMoreBusy(false);
    setActionsRead((previous) => ({
      scope, status: sameQuery && previous.error ? 'error' : 'loading', items: sameQuery ? previous.items : [], more: sameQuery ? previous.more : false,
      error: sameQuery ? previous.error : null, stale: sameQuery && previous.items.length > 0,
    }));
    try {
      const u = await api.load(month);
      if (!reads.owns(ticket)) return;
      queryRef.current = scope;
      setData(u);
      setDataScope(scope);
      setError(null);
      try {
        const list = await api.actions(u.month, featureFilter || null, null, null, PAGE);
        if (!reads.owns(ticket)) return;
        setActionsRead({ scope, status: 'success', items: list, more: list.length === PAGE, error: null, stale: false });
        return true;
      } catch (e) {
        if (!reads.owns(ticket)) return;
        reportAiReadError(`actions ${scope}`, e);
        setActionsRead((previous) => ({ ...previous, status: 'error', error: e, stale: previous.items.length > 0 }));
        return false;
      }
    } catch (e) {
      if (!reads.owns(ticket)) return;
      reportAiReadError(`usage ${scope}`, e);
      setError(e);
      setErrorScope(scope);
      setActionsRead((previous) => ({ ...previous, status: 'error', error: e }));
      return false;
    }
  }, [api, month, featureFilter, reads]);
  useEffect(() => { void load(); }, [load]);
  loadRef.current = load;

  // A committed write wins over every read that started before it; the write itself is never cancelled.
  const acceptMutation = (u: AiUsage) => {
    const scope = requestedScope;
    const current = readTicket.current;
    if (!current || !reads.owns(current)) return;
    // An old-query write commits globally: supersede pre-commit reads and refresh the latest query.
    if (requestedScopeRef.current !== scope || (month !== null && u.month !== month)) {
      reads.invalidate();
      void loadRef.current();
      return;
    }
    if (apiRef.current !== api) return;
    const ticket = reads.begin(scope);
    readTicket.current = ticket;
    queryRef.current = scope;
    setMoreBusy(false);
    setData(u);
    setDataScope(scope);
    setError(null);
    setErrorScope(scope);
    setActionsRead((previous) => ({
      scope, status: 'loading', items: previous.scope === scope ? previous.items : [],
      more: previous.scope === scope ? previous.more : false, error: null,
      stale: previous.scope === scope && previous.items.length > 0,
    }));
    // The mutation response is authoritative; only the separate, read-only action list needs refreshing.
    void (async () => {
      try {
        const list = await api.actions(u.month, featureFilter || null, null, null, PAGE);
        if (!reads.owns(ticket)) return;
        setActionsRead({ scope, status: 'success', items: list, more: list.length === PAGE, error: null, stale: false });
      } catch (e) {
        if (!reads.owns(ticket)) return;
        reportAiReadError(`actions after save ${scope}`, e);
        setActionsRead((previous) => ({ ...previous, status: 'error', error: e, stale: previous.items.length > 0 }));
      }
    })();
  };

  // Back from the payment page: the server reads the payment from the provider, never the browser.
  const paymentId = params.get('payment');
  const checkPayment = useCallback(async (id: string) => {
    const run = ++paymentRun.current;
    setPaymentFailure(null);
    try {
      const p = serviceOn('/api/ai-billing/confirm') ? await api.confirmPayment(id) : await api.paymentStatus(id);
      if (paymentRun.current !== run) return;
      setPayment(p);
      // Always refresh the query current at completion, not the query on arrival.
      void loadRef.current();
    } catch (e) {
      if (paymentRun.current !== run) return;
      reportAiReadError(`payment ${id}`, e);
      setPaymentFailure({ id, error: e });
    } finally {
      if (paymentRun.current === run) {
        const current = paramsRef.current;
        if (current.get('payment') === id) {
          const next = new URLSearchParams(current);
          next.delete('payment');
          setParams(next, { replace: true });
        }
      }
    }
  }, [api, setParams]);
  useEffect(() => {
    if (!paymentId) return;
    void checkPayment(paymentId);
    return () => { paymentRun.current += 1; };
    // Only the id on arrival matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentId]);

  const loadMore = async () => {
    const ticket = readTicket.current;
    if (!data || !actionsRead.items.length || !ticket || !reads.beginMore(ticket)) return;
    setMoreBusy(true);
    const before = actionsRead.items[actionsRead.items.length - 1] ?? null;
    try {
      const next = await api.actions(data.month, featureFilter || null, null, before, PAGE);
      if (!reads.owns(ticket)) return;
      setActionsRead((previous) => {
        if (!reads.owns(ticket) || previous.scope !== ticket.scope) return previous;
        const seen = new Set(previous.items.map((item) => item.id));
        return { scope: ticket.scope, status: 'success', items: [...previous.items, ...next.filter((item) => !seen.has(item.id))], more: next.length === PAGE, error: null, stale: false };
      });
    } catch (e) {
      if (!reads.owns(ticket)) return;
      reportAiReadError(`more actions ${ticket.scope}`, e);
      setActionsRead((previous) => ({ ...previous, status: 'error', error: e, stale: previous.items.length > 0 }));
      addToast(aiReadError(e, isAr, 'actions'), 'error');
    } finally {
      reads.endMore(ticket);
      if (reads.owns(ticket)) setMoreBusy(false);
    }
  };

  const setFeature = async (key: string, on: boolean) => {
    if (busy) return false;
    setBusy(true);
    try { acceptMutation(await api.setFeature(key, on)); setFeatureFailure(null); setAskPause(null); return true; }
    catch (e) { reportAiReadError('feature change', e); setFeatureFailure({ key, on }); return false; }
    finally { setBusy(false); }
  };

  // The banner's button takes the admin straight to the ceiling.
  const raiseCeiling = () => {
    const input = ceilingInput.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: 'center' });
  };

  const share = data ? usedShare(data) : null;
  const maxDay = useMemo(() => Math.max(1, ...(data?.days ?? []).map((day) => Number(day.sar))), [data]);

  const monthControls = cachedData ? <div className="mb-4 flex max-w-full flex-wrap items-end gap-3">
    <AiPicker label={t('Month', 'الشهر')} value={month ?? cachedData.current_month} onChange={(value) => setMonth(value === cachedData.current_month ? null : value)}
      options={[cachedData.current_month, ...cachedData.months.map((m) => m.month).filter((m) => m !== cachedData.current_month)].map((m) => ({ value: m, label: monthText(m, isAr), keywords: `${m} ${monthText(m, false)} ${monthText(m, true)}` }))} />
    <Button tone="secondary" onClick={() => void load()} label={t('Refresh', 'تحديث')}><RefreshCw size={20} aria-hidden />{t('Refresh', 'تحديث')}</Button>
  </div> : null;
  const featureFilterControl = cachedData ? <AiPicker label={t('Feature', 'الميزة')} value={featureFilter} onChange={setFeatureFilter}
    options={[{ value: '', label: t('All features', 'كل الميزات') }, ...cachedData.features.filter(featureVisible).map((f) => ({ value: f.key, label: isAr ? f.label_ar : f.label_en, keywords: `${f.label_ar} ${f.label_en}` }))]} /> : null;
  const planName = data ? (isAr ? data.plan.label_ar ?? data.plan.key : data.plan.label_en ?? data.plan.key) : null;
  const header = <><PageTop phone={narrow} title={t('AI use', 'استخدام الذكاء الاصطناعي')}
    subtitle={data && planName ? t(`${planName} includes ${money(data.allowance_sar)} of AI a month. AI use is priced in riyals per action.`, `تشمل ${planName} ما قيمته ${money(data.allowance_sar)} شهرياً من الذكاء الاصطناعي. يُسعَّر استخدام الذكاء الاصطناعي بالريال لكل عملية.`) : undefined} />{monthControls}</>;


  if (!data) {
    return <div className="p-4 pb-24 sm:p-6 sm:pb-24 max-w-5xl min-w-0 font-tajawal" dir={isAr ? 'rtl' : 'ltr'}>
      <BackToSettings />
      {header}
      {paymentFailure && <div role="alert" className="text-base text-(--standard-danger) mb-3"><p className="mb-3">{aiReadError(paymentFailure.error, isAr, 'payment')}</p><Button tone="secondary" onClick={() => void checkPayment(paymentFailure.id)}><RefreshCw size={20} />{t('Check this payment again', 'تحقق من هذا الدفع مرة أخرى')}</Button></div>}
      {visibleError !== null ? <ReadFailure message={aiReadError(visibleError, isAr, 'usage')} retry={load} /> : <LoadingShapes variant="record-body" />}
      <Panel key="ai-actions" title={t('Each AI action', 'كل عملية ذكاء اصطناعي')} actions={featureFilterControl}>
        {visibleError !== null
          ? <p role="alert" className="text-base text-(--standard-danger)">{aiReadError(visibleError, isAr, 'actions')}</p>
          : <p role="status" className="text-base text-charcoal/70">{t('Loading AI actions…', 'جارٍ تحميل عمليات الذكاء الاصطناعي…')}</p>}
      </Panel>
    </div>;
  }

  const waitingTotal = Object.values(data.waiting ?? {}).reduce<number>((sum, n) => sum + (n ?? 0), 0);
  const featureName = (key: string) => {
    const f = data.features.find((x) => x.key === key);
    return f ? (isAr ? f.label_ar : f.label_en) : key;
  };
  const manage = data.can_manage && data.is_current;
  const wallet = billingMode === 'wallet';
  const postpaid = billingMode === 'ai_postpaid';
  const state = data.is_current ? data.budget_state : null;
  const currentAppliedCredit = data.is_current
    && Number(data.admin_ceiling_sar) >= Number(data.allowance_sar) && data.prepaid_sar > 0;
  const ceilingNote = Number(data.ceiling_sar) === Number(data.allowance_sar) ? t('equal to the allowance', 'يساوي المشمول')
    : currentAppliedCredit ? t(`includes ${money(data.prepaid_sar)} of credit`, `يشمل رصيداً قدره ${money(data.prepaid_sar)}`) : undefined;
  const unknownCalls = (data.calls.unknown ?? 0) + (data.calls.priced_late ?? 0);
  const featureLabel = (f: AiFeatureUse) => (isAr ? f.label_ar : f.label_en);
  // What waits for budget now, named, so "close to the ceiling" says which work stopped.
  const waitingFeatures = data.features.filter((f) => f.state === 'on' && (f.blocked === 'budget_reached' || f.blocked === 'budget_tight'));
  const assistantWaits = waitingFeatures.some((f) => f.key === 'whatsapp_assistant');
  const otherWaiting = waitingFeatures.filter((f) => f.key !== 'whatsapp_assistant').map(featureLabel);
  const contact = aiSupportContact(data.support);
  const adminNames = (data.admins ?? []).map((a) => (isAr ? a.name_ar || a.name_en : a.name_en || a.name_ar)).filter(Boolean);
  const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
  const providerShort = data.is_current && data.provider_ceiling_sar !== null && data.provider_ceiling_sar !== undefined
    && Number(data.ceiling_sar) > Number(data.provider_ceiling_sar);
  const spendCapPauses = data.features.filter((f) => f.state === 'paused' && f.paused_kind === 'spend_cap');
  const spendCapRetryTimes = spendCapPauses.map((f) => f.retry_at).filter((at): at is string => Boolean(at)).sort();
  const spendCapRetryAt = spendCapRetryTimes[spendCapRetryTimes.length - 1] ?? null;
  const spendCapRetryTime = spendCapRetryAt ? new Date(spendCapRetryAt).getTime() : NaN;
  const spendCapStarting = Number.isFinite(spendCapRetryTime) && spendCapRetryTime <= Date.now();
  const spendCapRetryText = formatRiyadhDateTime(spendCapRetryAt, isAr);

  const featureState = (f: AiFeatureUse) => {
    if (f.in_plan === false) return <span className="inline-flex min-h-7 items-center rounded-full px-3 text-base font-bold" style={PLAN_STATUS_STYLE}>{featurePlanText(f.in_plan, isAr, data.can_manage, contact)}</span>;
    if (f.state === 'paused') {
      if (f.paused_kind === 'spend_cap') return <span style={DANGER_TEXT_STYLE}>{t('Paused: see above', 'متوقفة: انظر أعلاه')}</span>;
      return f.paused_reason === 'manual'
        ? <span style={DANGER_TEXT_STYLE}>{t('Paused by an admin', 'أوقفها أحد المشرفين')}</span>
        : <span style={DANGER_TEXT_STYLE}>{t('Paused', 'متوقفة')}: {pauseText(f.paused_reason, isAr, contact || undefined)}.</span>;
    }
    if (wallet && (f.blocked === 'budget_reached' || f.blocked === 'budget_tight')) {
      return <span style={EARTH_TEXT_STYLE}>
        {f.key === 'whatsapp_assistant' && <>{t('Chats go to your team until the wallet is topped up.', 'تتحوّل المحادثات إلى فريقك حتى تُشحن المحفظة.')} </>}
        <WalletBudgetNotice isAr={isAr} low={f.blocked === 'budget_tight'} />
      </span>;
    }
    if (f.blocked && f.blocked !== 'feature_paused') return <span style={EARTH_TEXT_STYLE}>{blockedText(f.blocked, isAr, f.key)}</span>;
    if (data.is_current && f.calls === 0) return <span className="text-charcoal/70">{t('Not used this month', 'لم تُستخدم هذا الشهر')}</span>;
    return <span className="text-(--standard-success)">{t('On', 'تعمل')}</span>;
  };
  const featureControl = (f: AiFeatureUse) => {
    if (f.in_plan === false || !manage) return null;
    if (f.state === 'paused') {
      return canResume(f.paused_reason)
        ? <Button id={`ai-resume-${f.key}`} tone="secondary" disabled={busy} label={t(`Resume ${featureLabel(f)}`, `استئناف ${featureLabel(f)}`)}
            onClick={() => void setFeature(f.key, true)}><Play size={20} />{t('Resume', 'استئناف')}</Button>
        : null;
    }
    return <Button id={`ai-pause-${f.key}`} tone="secondary" disabled={busy} label={t(`Pause ${featureLabel(f)}`, `إيقاف ${featureLabel(f)}`)} onClick={() => (ASK_BEFORE_PAUSE.has(f.key) ? setAskPause(f.key) : void setFeature(f.key, false))}>
      <Pause size={20} />{t('Pause', 'إيقاف')}
    </Button>;
  };

  return (
    <div className="p-4 pb-24 sm:p-6 sm:pb-24 max-w-5xl min-w-0 font-tajawal" dir={isAr ? 'rtl' : 'ltr'}>
      <BackToSettings />
      {header}

      {visibleError !== null && <ReadFailure message={aiReadError(visibleError, isAr, 'usage')} retry={load} dismiss={() => setError(null)} />}
      {paymentFailure && <div role="alert" className="text-base bg-(--standard-danger-surface) border border-(--standard-danger-surface) text-(--standard-danger) rounded-xl px-4 py-3 mb-4"><p className="mb-3">{aiReadError(paymentFailure.error, isAr, 'payment')}</p><Button tone="secondary" onClick={() => void checkPayment(paymentFailure.id)}><RefreshCw size={20} />{t('Check this payment again', 'تحقق من هذا الدفع مرة أخرى')}</Button></div>}
      {payment && <p role="status" className={`text-base rounded-xl px-4 py-3 mb-4 border ${payment.status === 'paid' ? 'bg-(--standard-success-surface) border-(--standard-success-surface) text-(--standard-success)' : 'bg-(--standard-sand) border-(--standard-border) text-(--standard-earth)'}`}>
        {payment.status === 'paid'
          ? (payment.purpose === 'topup'
            ? t(`Payment received: ${money(payment.amount_sar)} of AI credit added; unused credit remains until it is used.`, `تم الدفع: أُضيف ${money(payment.amount_sar)} إلى رصيد الذكاء الاصطناعي؛ ويبقى الرصيد غير المستخدم حتى يُستخدم.`)
            : t('Payment received: the invoice is paid.', 'تم الدفع: سُدّدت الفاتورة.'))
          : payment.status === 'failed' ? t('The payment did not go through. Nothing was charged.', 'لم تتم عملية الدفع، ولم يُخصم شيء.')
            : t('The payment is not confirmed yet. Refresh in a minute.', 'لم يتأكد الدفع بعد. حدّث الصفحة بعد دقيقة.')}
      </p>}

      {spendCapPauses.length > 0 && <div role="status" className="rounded-xl border px-4 py-3 mb-4 text-base" style={DANGER_NOTICE_STYLE}>
        <p className="font-bold">{t('AI is paused: Wassel\'s provider spending limit', 'توقف الذكاء الاصطناعي: حدّ الإنفاق لدى مزوّد وصل')}</p>
        <p className="mt-1">
          {data.can_manage
            ? t('AI is paused for a reason on Wassel\'s side: Wassel\'s AI provider account reached its monthly spending limit. Contact Wassel', 'الذكاء الاصطناعي متوقف لسبب من جهة وصل: بلغ حساب وصل لدى مزوّد الذكاء الاصطناعي حدّ الإنفاق الشهري. تواصل مع وصل')
            : t('AI is paused for a reason on Wassel\'s side: Wassel\'s AI provider account reached its monthly spending limit. Ask an admin to contact Wassel.', 'الذكاء الاصطناعي متوقف لسبب من جهة وصل: بلغ حساب وصل لدى مزوّد الذكاء الاصطناعي حدّ الإنفاق الشهري. اطلب من أحد المشرفين التواصل مع وصل.')}
          {data.can_manage && contact ? <> {t('at', 'على')} <bdi dir="ltr">{contact}</bdi></> : null}
          {data.can_manage ? '.' : null}
        </p>
        <p className="mt-1">{spendCapStarting
          ? t('Starting again.', 'يعود للعمل الآن.')
          : spendCapRetryText
            ? <>{t('It starts again by itself on ', 'يعود تلقائيًا يوم ')}<bdi>{spendCapRetryText}</bdi>{t(' (Riyadh time).', ' بتوقيت الرياض.')}</>
            : t('Wassel will restart it after raising the spending limit.', 'تعيده وصل للعمل بعد رفع حدّ الإنفاق.')}</p>
      </div>}

      {(state === 'closed' || state === 'tight') && <div role="status" className={`rounded-xl border px-4 py-3 mb-4 text-base ${state === 'closed' ? 'bg-(--standard-danger-surface) border-(--standard-danger-surface) text-(--standard-danger)' : 'bg-(--standard-sand) border-(--standard-border) text-(--standard-earth)'}`}>
        <p className="font-bold">{wallet && state === 'closed'
          ? t('AI has paused: the wallet is empty', 'توقف الذكاء الاصطناعي: المحفظة فارغة')
          : wallet
            ? t('Some AI work is waiting: the wallet balance is low', 'بعض أعمال الذكاء الاصطناعي تنتظر: رصيد المحفظة منخفض')
          : !postpaid
            ? t('AI work is waiting for billing', 'أعمال الذكاء الاصطناعي تنتظر الفوترة')
            : state === 'closed'
              ? t('AI has paused: this month\'s ceiling is reached', 'توقف الذكاء الاصطناعي: بلغ الاستخدام سقف هذا الشهر')
              : t('AI is close to this month\'s ceiling: some tasks wait', 'اقترب استخدام الذكاء الاصطناعي من سقف هذا الشهر: بعض المهام تنتظر')}</p>
        <p className="mt-1">{wallet
          ? <WalletBudgetNotice isAr={isAr} low={state !== 'closed'} />
          : !postpaid
            ? t('Some AI work is waiting. It resumes when billing allows it.', 'بعض أعمال الذكاء الاصطناعي تنتظر. تستأنف عندما تسمح الفوترة بذلك.')
            : state === 'closed'
              ? t('The WhatsApp assistant hands chats to your team, and background reading waits in its queue until the ceiling is raised or the next month starts.',
                'يحوّل مساعد واتساب المحادثات إلى فريقك، وتنتظر القراءة الآلية في قائمتها حتى يُرفع السقف أو يبدأ الشهر التالي.')
              : t(`${money(data.remaining_sar)} is left.`
                  + (assistantWaits ? ' The WhatsApp assistant\'s replies no longer fit, so its chats go to your team.' : '')
                  + (otherWaiting.length ? ` Waiting: ${otherWaiting.join(', ')}.` : '')
                  + (assistantWaits || otherWaiting.length ? ' Small tasks go on.' : ' Tasks that need more than that wait; small ones go on.')
                  + ' Everything resumes when the ceiling is raised or the month ends.',
                `المتبقي ${money(data.remaining_sar)}.`
                  + (assistantWaits ? ' لم يعد المتبقي يكفي ردود مساعد واتساب، فتتحوّل محادثاته إلى فريقك.' : '')
                  + (otherWaiting.length ? ` تنتظر: ${otherWaiting.join('، ')}.` : '')
                  + (assistantWaits || otherWaiting.length ? ' تستمر المهام الصغيرة.' : ' تنتظر المهام التي تحتاج أكثر منه، وتستمر الصغيرة.')
                  + ' يعود كل شيء حين يُرفع السقف أو ينتهي الشهر.')}</p>
        {postpaid && (data.can_manage && data.settings
          ? <div className="mt-2"><Button onClick={raiseCeiling}><ArrowUp size={20} />{t('Raise the ceiling', 'رفع السقف')}</Button></div>
          : <p className="mt-1">{adminNames.length
            ? t(`Ask ${adminNames.join(', ')} to raise the ceiling.`, `اطلب من ${adminNames.join('، ')} رفع السقف.`)
            : t('An admin who manages AI use can raise the ceiling.', 'يمكن لمن يدير استخدام الذكاء الاصطناعي رفع السقف.')}</p>)}
      </div>}

      <Panel title={data.is_current ? t('This month', 'هذا الشهر') : monthText(data.month, isAr)}>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-4">
          <Figure label={t('Used', 'المستخدم')} value={money(data.used_sar)} strong wide />
          <Figure label={t('Included in the plan', 'المشمول في الباقة')} value={money(data.allowance_sar)} />
          {data.is_current && !wallet && <Figure label={t('Ceiling', 'السقف')} value={money(data.ceiling_sar)} note={ceilingNote}
            action={postpaid && data.can_manage && data.settings ? <button type="button" className="inline-flex min-h-11 min-w-11 items-center justify-center text-base font-bold text-(--standard-earth) standard-link" aria-label={t('Change the ceiling', 'تعديل السقف')} onClick={raiseCeiling}>{t('Change', 'تعديل')}</button> : undefined} />}
          {data.is_current && <Figure label={wallet ? t('Available in the wallet', 'المتاح في المحفظة') : t('Left this month', 'المتبقي هذا الشهر')} value={money(data.remaining_sar)} />}
          {!data.is_current && <Figure label={t('Beyond the allowance', 'بعد المشمول')} value={money(data.over_sar)} />}
        </div>
        {share !== null && !wallet && <div className="mb-3">
          <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(share)}
            aria-label={t('Share of the ceiling used', 'نسبة المستخدم من السقف')} className="h-2.5 rounded-full bg-sand/40 overflow-hidden">
            <div className={`h-full rounded-full ${state === 'closed' || share >= 100 ? 'bg-(--standard-danger)' : state === 'tight' || share >= 80 ? 'bg-(--standard-sand)0' : 'bg-copper'}`} style={{ width: `${share}%` }} />
          </div>
          <p className="text-sm text-charcoal/70 mt-1">{t(`${Math.floor(share)}% of the ceiling`, `${Math.floor(share)}٪ من السقف`)}</p>
        </div>}
        <ul className="text-lg text-charcoal/70 space-y-1 leading-relaxed">
          {postpaid && state === 'open' && <li>{t('At the ceiling AI pauses: the WhatsApp assistant hands chats to your team, and background reading waits until the ceiling is raised or the next month starts.',
            'عند السقف يتوقف الذكاء الاصطناعي: يحوّل مساعد واتساب المحادثات إلى فريقك، وتنتظر القراءة الآلية حتى يُرفع السقف أو يبدأ الشهر التالي.')}</li>}
          {postpaid && data.is_current && Number(data.admin_ceiling_sar) < Number(data.allowance_sar) && <li className="text-(--standard-earth)">{t(
            `The ceiling (${money(data.admin_ceiling_sar)}) is below the plan's allowance (${money(data.allowance_sar)}): AI pauses at ${money(data.admin_ceiling_sar)}.`,
            `السقف (${money(data.admin_ceiling_sar)}) أقل من المشمول في الباقة (${money(data.allowance_sar)}): يتوقف الذكاء الاصطناعي عند ${money(data.admin_ceiling_sar)}.`)}</li>}
          {postpaid && providerShort && <li style={EARTH_TEXT_STYLE}>{t(
            `Until Wassel raises its limit, AI pauses at about ${money(Math.floor(Number(data.provider_ceiling_sar)))}, not ${money(data.ceiling_sar)}: contact Wassel${contact ? ` at ${contact} before relying on this ceiling.` : '.'}`,
            `حتى ترفع وصل حدّها، يتوقف الذكاء الاصطناعي عند نحو ${money(Math.floor(Number(data.provider_ceiling_sar)))} لا عند ${money(data.ceiling_sar)}: تواصل مع وصل${contact ? ` على \u2068${contact}\u2069 قبل الاعتماد على هذا السقف.` : '.'}`)}</li>}
          {postpaid && providerShort && <li className="text-(--standard-earth)">{currentAppliedCredit
            ? t(`Once Wassel raises its limit, this month's current budget is ${money(data.ceiling_sar)}, including ${money(data.prepaid_sar)} of available credit. The configured recurring ceiling is ${money(data.admin_ceiling_sar)} before credit; future monthly budgets depend on the credit remaining after use.`, `بعد أن ترفع وصل حدّها، تكون ميزانية هذا الشهر الحالية ${money(data.ceiling_sar)}، بما فيها الرصيد المتاح ${money(data.prepaid_sar)}. السقف الشهري المتكرر المضبوط هو ${money(data.admin_ceiling_sar)} قبل الرصيد؛ وتعتمد ميزانيات الأشهر التالية على الرصيد المتبقي بعد الاستخدام.`)
            : t(`For future use, once Wassel raises it, AI pauses at ${money(data.ceiling_sar)} each month.`, `للاستخدام المستقبلي، بعد أن ترفعها وصل، يتوقف الذكاء الاصطناعي عند ${money(data.ceiling_sar)} كل شهر.`)}</li>}
          {data.is_current && data.held_sar > 0 && <li>{t(`${money(data.held_sar)} is set aside for AI tasks running now; what they do not use comes back.`,
            `محجوز لمهام الذكاء الاصطناعي الجارية الآن: ${money(data.held_sar)}، ويعود ما لا تستخدمه.`)}</li>}
          {data.from_credit_sar > 0 && <li>{data.closed
            ? t(`Paid from prepaid credit: ${money(data.from_credit_sar)}.`, `دُفع من الرصيد المدفوع مسبقاً: ${money(data.from_credit_sar)}.`)
            : t(`Paid from prepaid credit so far: ${money(data.from_credit_sar)}.`, `يُدفع من الرصيد المدفوع مسبقاً حتى الآن: ${money(data.from_credit_sar)}.`)}</li>}
          {data.extra_sar > 0 && <li>{data.closed
            ? t(`Invoiced: ${money(data.extra_sar)}, plus ${data.vat_pct}% VAT.`, `المفوتر: ${money(data.extra_sar)}، تضاف إليه ضريبة القيمة المضافة ${data.vat_pct}٪.`)
            : t(`To be invoiced at month end so far: ${money(data.extra_sar)}, plus ${data.vat_pct}% VAT.`, `يُفوتر آخر الشهر حتى الآن: ${money(data.extra_sar)}، تضاف إليه ضريبة القيمة المضافة ${data.vat_pct}٪.`)}</li>}
          {data.is_current && !wallet && Number(data.max_extra_sar) > 0 && <li>{t(
            `At most ${money(data.max_extra_sar)} beyond the allowance can be invoiced this month (${money(withVat(Number(data.max_extra_sar), data.vat_pct))} with VAT), based on the highest ceiling approved this month. Lowering the ceiling controls new work; running or late-reported calls can still settle up to that retained approval.`,
            `يمكن أن يُفوتَر هذا الشهر بحدٍّ أقصى ${money(data.max_extra_sar)} فوق المشمول (${money(withVat(Number(data.max_extra_sar), data.vat_pct))} مع ضريبة القيمة المضافة)، وفق أعلى سقف اعتُمد هذا الشهر. خفض السقف يحدّ من المهام الجديدة؛ أما المهام الجارية أو التي يتأخر تسجيل تكلفتها، فقد تُحتسب ضمن أعلى سقف اعتُمد هذا الشهر.`)}</li>}
          {data.absorbed_sar > 0 && <li>{wallet ? t(`Not charged: ${money(data.absorbed_sar)} of AI actions that went past what the wallet could cover.`,
            `غير محتسب: ${money(data.absorbed_sar)} من عمليات تجاوزت ما يغطيه رصيد المحفظة.`) : t(`Not charged: ${money(data.absorbed_sar)} of AI actions that went past the approved ceiling.`,
            `غير محتسب: ${money(data.absorbed_sar)} من عمليات تجاوزت السقف المعتمد.`)}</li>}
          {postpaid && data.is_current && data.prepaid_sar > 0 && <li>{currentAppliedCredit
            ? t(`Available prepaid AI credit: ${money(data.prepaid_sar)}. It raises this month's current budget. Unused credit remains until it is used, and future monthly budgets depend on the credit remaining after use.`,
              `الرصيد المتاح المدفوع مسبقاً للذكاء الاصطناعي: ${money(data.prepaid_sar)}. يرفع ميزانية هذا الشهر الحالية، ويبقى الرصيد غير المستخدم حتى يُستخدم؛ وتعتمد ميزانيات الأشهر التالية على الرصيد المتبقي بعد الاستخدام.`)
            : t(`Available prepaid AI credit: ${money(data.prepaid_sar)}. It is not added while the configured ceiling (${money(data.admin_ceiling_sar)}) is below the allowance (${money(data.allowance_sar)}); unused credit remains until it is used.`,
              `الرصيد المتاح المدفوع مسبقاً للذكاء الاصطناعي: ${money(data.prepaid_sar)}. لا يُضاف ما دام السقف المضبوط (${money(data.admin_ceiling_sar)}) أقل من المشمول (${money(data.allowance_sar)})؛ ويبقى الرصيد غير المستخدم حتى يُستخدم.`)}</li>}
          {data.is_current && <li>{t('Unused allowance does not carry over to the next month.', 'لا ينتقل ما لم يُستخدم من المشمول إلى الشهر التالي.')}</li>}
          {waitingTotal > 0 && <li>{t(`${count(waitingTotal)} ${waitingTotal === 1 ? "item waits in its feature's queue" : "items wait in their features' queues"}.`, `عناصر تنتظر في قوائمها: ${count(waitingTotal)}.`)}</li>}
          <li>{t(`AI actions not charged: failed ${count(data.calls.failed)} · cost not known at the time ${count(unknownCalls)} · Wassel's own work ${count(data.calls.free)}.`,
            `عمليات غير محتسبة: فاشلة ${count(data.calls.failed)} · لم تُعرف تكلفتها وقتها ${count(unknownCalls)} · من عمل وصل ${count(data.calls.free)}.`)}</li>
        </ul>
      </Panel>

      <Panel title={t('By feature', 'حسب الميزة')}>
        {!data.features.some(featureVisible) ? <Empty>{t('No AI use this month.', 'لا استخدام للذكاء الاصطناعي هذا الشهر.')}</Empty> : (
          <ul className="divide-y divide-sand/30">{data.features.filter(featureVisible).map((f) => <li key={f.key}
            className="py-2.5 grid gap-1 sm:grid-cols-[minmax(0,13rem)_9rem_7rem_minmax(0,1fr)] sm:items-center sm:gap-4">
            <span className="text-base font-bold text-chocolate">{isAr ? f.label_ar : f.label_en}</span>
            <span className="text-base text-charcoal/80">{t('Actions', 'العمليات')}: {count(f.calls)}
              {f.failed ? <span className="text-sm text-charcoal/70">{t(` · failed ${count(f.failed)}`, ` · فاشلة ${count(f.failed)}`)}</span> : null}</span>
            <span className="text-base whitespace-nowrap">{money(f.sar)}</span>
            <span className="text-sm flex flex-wrap items-center gap-x-3 gap-y-1">
              {featureState(f)}
              {f.waiting > 0 && f.in_plan !== false && <span style={EARTH_TEXT_STYLE}>{t(`In the queue: ${count(f.waiting)}`, `في قائمة الانتظار: ${count(f.waiting)}`)}</span>}
              {featureControl(f)}
            </span>
          </li>)}</ul>
        )}
      </Panel>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <Panel title={t('By person', 'حسب الشخص')}>
          {!data.people.length ? <Empty>{t('Nobody yet.', 'لا أحد بعد.')}</Empty> : (
            <ul className="text-base divide-y divide-sand/30">{data.people.map((p) => <li key={p.user_id ?? 'system'} className="flex flex-wrap justify-between py-1.5 gap-x-3">
              <span className="min-w-0 truncate">{p.user_id ? (isAr ? p.name_ar || p.name_en : p.name_en || p.name_ar) || t('Former member', 'عضو سابق') : t('Automatic work', 'عمل آلي')}</span>
              <span className="text-sm text-charcoal/80 whitespace-nowrap">{money(p.sar)} · {t('actions', 'العمليات')}: {count(p.calls)}</span>
            </li>)}</ul>
          )}
        </Panel>
        <Panel title={t('By day', 'حسب اليوم')}>
          {!data.days.length ? <Empty>{t('No AI use this month.', 'لا استخدام للذكاء الاصطناعي هذا الشهر.')}</Empty> : (
            <ul className="space-y-1">{data.days.map((d) => <li key={d.day} className="flex items-center gap-2 text-sm">
              <span className="w-24 shrink-0 text-charcoal/70 whitespace-nowrap">{dayText(d.day, isAr)}</span>
              <span className="flex-1 h-2 rounded bg-sand/30 overflow-hidden"><span className="block h-full bg-copper/70" style={{ width: `${(Number(d.sar) / maxDay) * 100}%` }} /></span>
              <span className="w-24 shrink-0 text-end whitespace-nowrap">{money(d.sar)}</span>
            </li>)}</ul>
          )}
        </Panel>
      </div>

      <Panel key="ai-actions" title={t('Each AI action', 'كل عملية ذكاء اصطناعي')} actions={featureFilterControl}>
        {actionsRead.status === 'loading' && !actionsRead.items.length
          ? <p role="status" className="text-base text-charcoal/70">{t('Loading AI actions…', 'جارٍ تحميل عمليات الذكاء الاصطناعي…')}</p>
          : actionsRead.status === 'error' && !actionsRead.items.length
            ? <ReadFailure message={aiReadError(actionsRead.error, isAr, 'actions')} retry={load} />
            : actionsRead.status === 'success' && !actionsRead.items.length ? <Empty>{t('No AI actions.', 'لا عمليات.')}</Empty> : <>
          {actionsRead.status === 'loading' && <p role="status" className="text-base text-charcoal/70 mb-3">{t('Refreshing AI actions… The visible list is the last successful read.', 'جارٍ تحديث عمليات الذكاء الاصطناعي… القائمة الظاهرة هي آخر قراءة ناجحة.')}</p>}
          {actionsRead.status === 'error' && <ReadFailure message={aiReadError(actionsRead.error, isAr, 'actions')} retry={load} />}
          <ul className="text-base divide-y divide-sand/30">{actionsRead.items.map((a) => <li key={a.id} className="py-1.5 flex flex-wrap justify-between gap-2">
            <span className="min-w-0">
              <span className="font-bold text-chocolate">{isAr ? a.feature_ar ?? featureName(a.feature) : a.feature_en ?? featureName(a.feature)}</span>
              <span className="text-sm text-charcoal/70 ms-2 whitespace-nowrap">{new Date(a.at).toLocaleString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { timeZone: data.time_zone, dateStyle: 'medium', timeStyle: 'short' })}</span>
              {a.user_id && <span className="text-sm text-charcoal/70 ms-2">{isAr ? a.name_ar || a.name_en : a.name_en || a.name_ar}</span>}
            </span>
            <span className="text-base whitespace-nowrap">{a.class === 'billable' ? money(a.sar) : <span className="text-charcoal/70">{classText(a.class, isAr)}</span>}</span>
          </li>)}</ul>
          {actionsRead.more && <div className="mt-3"><Button tone="secondary" disabled={moreBusy || actionsRead.status === 'loading'} onClick={() => void loadMore()}>{moreBusy ? t('Loading…', 'جارٍ التحميل…') : t('Show more', 'عرض المزيد')}</Button></div>}
        </>}
      </Panel>

      <Panel title={t('Statements and invoices', 'الكشوف والفواتير')}
        hint={wallet
          ? t('Each month closes into a statement. AI use beyond the included credit is paid from the wallet.',
            'يُغلق كل شهر بكشف. يُدفع استخدام الذكاء الاصطناعي بعد الرصيد المشمول من المحفظة.')
          : t('Each month closes into a statement. Use beyond the allowance is paid from prepaid credit first; the rest is invoiced with VAT, up to the approved ceiling.',
            'يُغلق كل شهر بكشف. يُدفع ما بعد المشمول من الرصيد المدفوع مسبقاً أولاً، ويُفوتر الباقي مع ضريبة القيمة المضافة حتى السقف المعتمد.')}>
        {!data.months.length ? <Empty>{t('No months yet.', 'لا أشهر بعد.')}</Empty> : (
          <ul className="text-base divide-y divide-sand/30">{data.months.map((m) => <li key={m.month} className="py-2 flex flex-wrap items-center justify-between gap-2">
            <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="font-bold text-chocolate">{monthText(m.month, isAr)}</span>
              <span aria-hidden="true" className="text-charcoal/40">·</span>
              <span className="text-sm text-charcoal/70 whitespace-nowrap">{t('Used', 'المستخدم')}: <bdi>{money(m.used_sar)}</bdi></span>
              {m.from_credit_sar > 0 && <span className="text-sm text-charcoal/70 whitespace-nowrap">· {t('From credit', 'من الرصيد')}: <bdi>{money(m.from_credit_sar)}</bdi></span>}
              {!m.closed && <span className="text-sm text-charcoal/70">· {t('open', 'مفتوح')}</span>}
            </span>
            {m.invoice ? <span className="flex flex-wrap items-center gap-2">
              <Link to={`/settings/ai-usage/invoice/${m.invoice.id}`} className="text-(--standard-earth) font-bold standard-link inline-flex min-h-11 items-center gap-2">
                <FileText size={20} /><bdi>{m.invoice.number}</bdi></Link>
              <span className="text-sm whitespace-nowrap"><bdi>{money(m.invoice.total_sar)}</bdi> · {m.invoice.status === 'paid'
                ? t('paid', 'مدفوعة') : String(m.invoice.due_on) < today
                ? <span className="text-(--standard-danger) font-bold">{t(`overdue since ${dayText(m.invoice.due_on, false)}`, `متأخرة منذ ${dayText(m.invoice.due_on, true)}`)}</span>
                : t(`due ${dayText(m.invoice.due_on, false)}`, `تستحق في ${dayText(m.invoice.due_on, true)}`)}</span>
            </span> : m.closed && m.extra_sar > 0 ? <span className="text-sm text-(--standard-earth)">{t('Invoice being reissued', 'الفاتورة قيد الإصدار من جديد')}</span>
            : m.closed ? <span className="text-sm text-charcoal/70">{m.from_credit_sar > 0
              ? t('Paid from credit: nothing more to pay', 'دُفع من الرصيد: لا شيء آخر للدفع')
              : Number(m.used_sar) > Number(m.allowance_sar) ? t('Nothing to pay', 'لا شيء للدفع')
                : t('Within the allowance: nothing to pay', 'ضمن المشمول: لا شيء للدفع')}</span> : null}
          </li>)}</ul>
        )}
      </Panel>

      <Overlay open={Boolean(askPause)} onClose={() => { if (!busy) setAskPause(null); }} title={t('Pause the assistant', 'إيقاف المساعد')} closeBlocked={busy}
        primary={{ label: t('Pause the assistant', 'إيقاف المساعد'), tone: 'danger', busy, onClick: async () => { if (askPause) await setFeature(askPause, false); } }}
        secondary={{ initialFocus: true, label: t('Keep it on', 'إبقاؤه يعمل'), onClick: () => setAskPause(null), disabledReason: busy ? t('Wait for the change to finish.', 'انتظر حتى يكتمل التغيير.') : undefined }}>
        <p className="text-lg">{t('Pausing it hands every WhatsApp chat to your team.', 'إيقافه يحوّل كل محادثات واتساب إلى فريقك.')}</p>
        {featureFailure && <FailureBanner message={t('The feature could not be changed. Try again.', 'تعذّر تغيير الميزة. أعد المحاولة.')} attempt={1} onClose={() => setFeatureFailure(null)} onRetry={async () => { if (!await setFeature(featureFailure.key, featureFailure.on)) throw new UserFacingError(t('The feature could not be changed. Try again.', 'تعذّر تغيير الميزة. أعد المحاولة.')); }} />}
      </Overlay>
      {featureFailure && !askPause && <ReadFailure message={t('The feature could not be changed. Try again.', 'تعذّر تغيير الميزة. أعد المحاولة.')} retry={() => setFeature(featureFailure.key, featureFailure.on)} dismiss={() => setFeatureFailure(null)} />}
      {postpaid && data.can_pay && serviceOn('/api/ai-billing/pay') && <TopUp api={api} data={data} isAr={isAr} />}
      {billingModeFailed && data.can_manage && <p role="status" className="text-base mb-4" style={EARTH_TEXT_STYLE}>
        {t('Billing details could not be read, so the ceiling settings are hidden.', 'تعذّرت قراءة بيانات الفوترة، لذلك أُخفيت إعدادات السقف.')}{' '}
        <Button tone="secondary" onClick={() => setBillingModeTry((n) => n + 1)}>{t('Try again', 'أعد المحاولة')}</Button>
      </p>}
      {data.can_manage && data.is_current && data.settings && <CeilingAndAlerts key={identity ?? 'signed-out'} api={api} data={data} isAr={isAr} billingMode={billingMode} onSaved={acceptMutation} inputRef={ceilingInput} />}
      {data.can_manage && !data.is_current && data.settings && <div id="ai-ceiling"><Panel title={postpaid ? t('Ceiling and alerts', 'السقف والتنبيهات') : t('Alerts', 'التنبيهات')}>
        <p className="text-lg text-charcoal/70 mb-4 leading-relaxed">{postpaid
          ? t('Ceilings and alerts affect current and future usage. Open the current month to edit them with its current use, charges, and provider coverage in view. This past month remains read-only.', 'يؤثر السقف والتنبيهات في الاستخدام الحالي والمستقبلي. افتح الشهر الحالي لتعديلهما مع الاطلاع على استخدامه ورسومه وتغطية المزود الحالية. يبقى هذا الشهر الماضي للقراءة فقط.')
          : t('Alerts affect current and future usage. Open the current month to edit them. This past month remains read-only.', 'تؤثر التنبيهات في الاستخدام الحالي والمستقبلي. افتح الشهر الحالي لتعديلها. يبقى هذا الشهر الماضي للقراءة فقط.')}</p>
        <Button tone="secondary" onClick={() => setMonth(null)}>{t('Open current month', 'فتح الشهر الحالي')}</Button>
      </Panel></div>}
    </div>
  );
}

function Figure({ label, value, note, strong, wide, action }: { label: string; value: string; note?: string; strong?: boolean; wide?: boolean; action?: ReactNode }) {
  return <div className={`min-w-0${wide ? ' col-span-2 sm:col-span-1' : ''}`}>
    <div className="text-base text-charcoal/70 flex items-center gap-2">{label}{action}</div>
    <div className={`${strong ? 'text-xl sm:text-2xl text-chocolate' : 'text-lg text-charcoal'} font-bold break-words`}>{value}</div>
    {note && <div className="text-sm text-charcoal/70">{note}</div>}
  </div>;
}

function TopUp({ api, data, isAr }: { api: AiUsageApi; data: AiUsage; isAr: boolean }) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const money = (v: unknown) => aiSar(v, isAr);
  const [amount, setAmount] = useState(String(Math.max(data.topup.min_sar, 100)));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const value = Number(amount);
  const valid = Number.isFinite(value) && value >= data.topup.min_sar && value <= data.topup.max_sar;
  const go = async (invoiceId?: string) => {
    if (busy || (!invoiceId && !valid)) return false;
    setBusy(true); setFailure(null);
    try { window.location.assign((await (invoiceId ? api.payInvoice(invoiceId) : api.startTopup(value))).url); return true; }
    catch { setFailure(invoiceId ?? 'topup'); setBusy(false); return false; }
  };
  return <Panel title={t('Add AI credit by card', 'إضافة رصيد ذكاء اصطناعي بالبطاقة')}
    hint={t(`Credit is added to this month's current budget when the configured ceiling is at least the allowance; below the allowance it is not added. Unused credit remains until it is used. VAT of ${data.vat_pct}% is added at payment.`,
      `يُضاف الرصيد إلى ميزانية هذا الشهر الحالية عندما يكون السقف المضبوط مساوياً للمشمول أو أعلى منه؛ أما إذا كان أقل من المشمول فلا يُضاف. ويبقى الرصيد غير المستخدم حتى يُستخدم. تُضاف ضريبة القيمة المضافة ${data.vat_pct}٪ عند الدفع.`)}>
    {failure && <ReadFailure message={t('The payment could not start. Your entry is still here; try again.', 'تعذّر بدء الدفع. ما أدخلته ما زال هنا؛ أعد المحاولة.')} retry={() => go(failure === 'topup' ? undefined : failure)} dismiss={() => setFailure(null)} />}
    <div className="flex flex-wrap items-end gap-3 mb-4">
      <div className="w-full sm:w-64"><TextField label={t('Amount (SAR, before VAT)', 'المبلغ (ر.س، قبل الضريبة)')} value={amount} disabled={busy} inputMode="decimal" dir="ltr" onChange={setAmount} hint={t(`From SAR\u00a0${data.topup.min_sar} to ${data.topup.max_sar}.`, `من ${data.topup.min_sar} إلى ${data.topup.max_sar}\u00a0ر.س\u061c.`)} /></div>
      <Button busy={busy} disabledReason={!valid ? t(`Enter an amount from SAR\u00a0${data.topup.min_sar} to ${data.topup.max_sar}.`, `أدخل مبلغاً من ${data.topup.min_sar} إلى ${data.topup.max_sar}\u00a0ر.س\u061c.`) : undefined} onClick={() => void go()}><CreditCard size={20} />{t('Pay by card', 'الدفع بالبطاقة')}</Button>
    </div>
    {data.open_invoices.length > 0 && <ul className="text-base space-y-2">{data.open_invoices.map((i) => <li key={i.id} className="flex flex-wrap items-center gap-3">
      <span>{t('Invoice', 'فاتورة')} <bdi>{i.number}</bdi>: <bdi>{money(i.total_sar)}</bdi></span>
      <Button tone="secondary" disabled={busy} onClick={() => void go(i.id)}><CreditCard size={20} />{t('Pay this invoice by card', 'دفع هذه الفاتورة بالبطاقة')}</Button>
    </li>)}</ul>}
  </Panel>;
}

function CeilingAndAlerts({ api, data, isAr, billingMode, onSaved, inputRef }: {
  api: AiUsageApi; data: AiUsage; isAr: boolean; billingMode: string | null; onSaved: (u: AiUsage) => void; inputRef: Ref<HTMLInputElement>;
}) {
  const narrow = useNarrowScreen();
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const money = (v: unknown) => aiSar(v, isAr);
  const editCeiling = billingMode === 'ai_postpaid';
  const settings = data.settings!;
  const authUid = useAppStore((state) => state.authUid), draftKey = draftStorageKey(authUid, 'ai-ceiling-alerts');
  const dirty = useRef(false), initialized = useRef(''), mounted = useRef(true);
  const currentActor = () => mounted.current && useAppStore.getState().authUid === authUid;
  useEffect(() => () => { mounted.current = false; }, []);
  const [ceiling, setCeiling] = useState(settings.ceiling_sar === null ? '' : String(settings.ceiling_sar));
  const [shares, setShares] = useState<number[]>(settings.alert_pcts);
  const [people, setPeople] = useState<string[]>(settings.alert_user_ids);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [savedFlash, setSavedFlash] = useState(false);
  const [saveAttempt, setSaveAttempt] = useState(0);
  useEffect(() => {
    if (dirty.current && initialized.current === draftKey) return;
    const draft = initialized.current !== draftKey && authUid ? readDraft<{ ceiling: string; shares: number[]; people: string[] }>(draftKey, null)?.value : null;
    initialized.current = draftKey;
    if (draft && typeof draft.ceiling === 'string' && Array.isArray(draft.shares) && draft.shares.every((share) => SHARES.includes(share)) && Array.isArray(draft.people) && draft.people.every((person) => typeof person === 'string')) {
      dirty.current = true; setCeiling(draft.ceiling); setShares(draft.shares); setPeople(draft.people); return;
    }
    setCeiling(settings.ceiling_sar === null ? '' : String(settings.ceiling_sar));
    setShares(settings.alert_pcts); setPeople(settings.alert_user_ids);
  }, [settings, authUid, draftKey]);
  useEffect(() => { if (authUid && dirty.current) writeDraft(draftKey, { ceiling, shares, people }, null); }, [authUid, draftKey, ceiling, shares, people]);
  const changed = () => { dirty.current = true; setNotice(''); setSavedFlash(false); };
  // The saved setting is recurring and raw; only this month's preview includes available credit.
  const typed = ceiling.trim() === '' ? data.allowance_sar : Number(ceiling);
  const allowance = data.allowance_sar;
  const availableCredit = Number(data.prepaid_sar ?? 0);
  const typedCurrentBudget = typed >= allowance ? typed + availableCredit : typed;
  const contact = aiSupportContact(data.support);
  const providerAt = data.provider_ceiling_sar !== null && data.provider_ceiling_sar !== undefined ? Math.floor(Number(data.provider_ceiling_sar)) : null;
  const providerNote = (value: number, coverage = providerAt) => coverage !== null && value > coverage
    ? t(`Until Wassel raises its limit, AI pauses at about ${money(coverage)}, not ${money(value)}: contact Wassel${contact ? ` at ${contact} before relying on this ceiling.` : '.'}`,
      `حتى ترفع وصل حدّها، يتوقف الذكاء الاصطناعي عند نحو ${money(coverage)} لا عند ${money(value)}: تواصل مع وصل${contact ? ` على \u2068${contact}\u2069 قبل الاعتماد على هذا السقف.` : '.'}`)
    : '';
  const providerAdvice = (value: number, credit = 0, coverage = providerAt) => {
    const note = providerNote(value, coverage);
    if (!note) return '';
    if (credit > 0) return note;
    return `${note} ${t(`For future use, once Wassel raises it, AI pauses at ${money(value)} each month.`, `للاستخدام المستقبلي، بعد أن ترفعها وصل، يتوقف الذكاء الاصطناعي عند ${money(value)} كل شهر.`)}`;
  };
  const typedValid = Number.isFinite(typed) && typed >= 0 && typed <= 10_000_000 && typed === Math.round(typed * 100) / 100;
  const typedRange = typedValid ? '' : t('Enter SAR\u00a00 to 10,000,000, to the halala, or leave it empty.', 'أدخل من 0 إلى 10,000,000\u00a0ر.س\u061c، حتى الهللة، أو اتركه فارغاً.');
  const typedMaximum = typedValid && typed > allowance ? Math.max(Number(data.max_extra_sar ?? 0), typed - allowance) : 0;
  const providerUncovered = typedValid && providerNote(typedCurrentBudget) !== '';
  const belowUsedAdvice = typedValid && data.is_current && typedCurrentBudget < data.used_sar
    ? availableCredit > 0
      ? t(`${money(data.used_sar)} is already used this month, but this month's current budget would be ${money(typedCurrentBudget)}. Choose a higher configured ceiling so the current budget covers what is used; saving does not override provider limits, holds, or feature pauses.`, `استُخدم بالفعل ${money(data.used_sar)} هذا الشهر، بينما سيكون سقف هذا الشهر الحالي ${money(typedCurrentBudget)}. اختر سقفاً شهرياً مضبوطاً أعلى ليغطي السقف الحالي ما استُخدم؛ ولا يتجاوز الحفظ حدود المزود أو المبالغ المحجوزة أو إيقاف الميزات.`)
      : providerUncovered
        ? t(`${money(data.used_sar)} is already used this month. If you save, enter more than that for AI to go on, subject to Wassel's provider limit.`, `استُخدم بالفعل ${money(data.used_sar)} هذا الشهر. إذا حفظت، أدخل أكثر من ذلك ليستمر الذكاء الاصطناعي، مع بقاء ذلك خاضعاً لحدّ وصل لدى المزود.`)
        : t(`${money(data.used_sar)} is already used this month. If you save, enter more than that for AI to go on.`, `استُخدم بالفعل ${money(data.used_sar)} هذا الشهر. إذا حفظت، أدخل أكثر من ذلك ليستمر الذكاء الاصطناعي.`)
    : '';
  const advice = !typedValid ? null
    : typed < allowance
        ? availableCredit > 0
          ? t(`If you save, ${providerUncovered ? 'once Wassel raises it, ' : ''}AI pauses at ${money(typed)} each month, before the allowance (${money(allowance)}) is used up. Available prepaid credit is not added while the configured ceiling is below the allowance.`,
            `إذا حفظت، ${providerUncovered ? 'بعد أن ترفعها وصل، ' : ''}يتوقف الذكاء الاصطناعي عند ${money(typed)} كل شهر، قبل استهلاك المشمول (${money(allowance)}). لا يُضاف الرصيد المدفوع مسبقاً المتاح ما دام السقف المضبوط أقل من المشمول.`)
          : t(`If you save, ${providerUncovered ? 'once Wassel raises it, ' : ''}AI pauses at ${money(typed)} each month, before the allowance (${money(allowance)}) is used up.`,
            `إذا حفظت، ${providerUncovered ? 'بعد أن ترفعها وصل، ' : ''}يتوقف الذكاء الاصطناعي عند ${money(typed)} كل شهر، قبل استهلاك المشمول (${money(allowance)}).`)
        : typed > allowance
          ? availableCredit > 0
            ? t(`If you save, the configured monthly setting is ${money(typed)} before prepaid credit. ${providerUncovered ? 'Once Wassel raises its limit, ' : ''}Available credit raises this month's current budget to ${money(typedCurrentBudget)}, including ${money(availableCredit)} of available credit. Future monthly budgets depend on the credit remaining after use. This month's approved maximum beyond the allowance would be ${money(typedMaximum)} (${money(withVat(typedMaximum, data.vat_pct))} with VAT), based on the configured ceiling rather than credit and including anything already incurred.`,
              `إذا حفظت، يكون السقف الشهري المضبوط ${money(typed)} قبل الرصيد المدفوع مسبقاً. ${providerUncovered ? 'بعد أن ترفع وصل حدّها، ' : ''}يرفع الرصيد المتاح سقف هذا الشهر الحالي إلى ${money(typedCurrentBudget)}، بما فيه الرصيد المتاح ${money(availableCredit)}. يتوقف سقف الأشهر التالية على الرصيد المتبقي بعد الاستخدام. وسيكون الحد الأقصى المعتمد لهذا الشهر فوق المشمول ${money(typedMaximum)} (${money(withVat(typedMaximum, data.vat_pct))} مع الضريبة)، استناداً إلى السقف المضبوط لا إلى الرصيد، وبما في ذلك ما تكبّد بالفعل.`)
            : t(`If you save, ${providerUncovered ? 'once Wassel raises it, ' : ''}AI pauses at ${money(typed)} each month. This month's approved maximum beyond the allowance would be ${money(typedMaximum)} (${money(withVat(typedMaximum, data.vat_pct))} with VAT), including anything already incurred.`,
              `إذا حفظت، ${providerUncovered ? 'بعد أن ترفعها وصل، ' : ''}يتوقف الذكاء الاصطناعي عند ${money(typed)} كل شهر. وسيكون الحد الأقصى المعتمد لهذا الشهر فوق المشمول ${money(typedMaximum)} (${money(withVat(typedMaximum, data.vat_pct))} مع الضريبة)، بما في ذلك ما تكبّد بالفعل.`)
          : availableCredit > 0
            ? t(`If you save, the configured monthly setting is the allowance (${money(allowance)}) before prepaid credit. ${providerUncovered ? 'Once Wassel raises its limit, ' : ''}Available credit raises this month's current budget to ${money(typedCurrentBudget)}, including ${money(availableCredit)} of available credit. Future monthly budgets depend on the credit remaining after use.`,
              `إذا حفظت، يكون السقف الشهري المضبوط هو المشمول (${money(allowance)}) قبل الرصيد المدفوع مسبقاً. ${providerUncovered ? 'بعد أن ترفع وصل حدّها، ' : ''}يرفع الرصيد المتاح سقف هذا الشهر الحالي إلى ${money(typedCurrentBudget)}، بما فيه الرصيد المتاح ${money(availableCredit)}. يتوقف سقف الأشهر التالية على الرصيد المتبقي بعد الاستخدام.`)
            : t(`If you save, ${providerUncovered ? 'once Wassel raises it, ' : ''}AI pauses at the allowance each month.`, `إذا حفظت، ${providerUncovered ? 'بعد أن ترفعها وصل، ' : ''}يتوقف الذكاء الاصطناعي عند المشمول كل شهر.`);
  const typedProviderNote = typedValid ? providerAdvice(typedCurrentBudget, typed >= allowance ? availableCredit : 0) : '';
  const save = async () => {
    if (busy || !currentActor()) return false;
    setBusy(true); setSaveAttempt((attempt) => attempt + 1); setNotice('');
    try {
      const value = editCeiling && ceiling.trim() !== '' ? Number(ceiling) : null;
      if (value !== null && !Number.isFinite(value)) throw new Error(t('Enter the ceiling in riyals, or leave it empty.', 'أدخل السقف بالريال، أو اتركه فارغاً.'));
      if (value !== null && value < 0) throw new Error(t('Enter 0 or more, or leave it empty.', 'أدخل صفرًا أو أكثر، أو اتركه فارغًا.'));
      if (value !== null && value !== Math.round(value * 100) / 100) throw new Error(t('Use at most 2 decimals (halalas).', 'استخدم منزلتين عشريتين بحد أقصى (الهللات).'));
      if (value !== null && value > 10_000_000) throw new Error(t('The ceiling can be at most SAR\u00a010,000,000.', 'أقصى سقف 10,000,000\u00a0ر.س\u061c.'));
      const saved = await api.saveSettings(value, shares, people, settings.version);
      if (!currentActor()) return false;
      dirty.current = false; removeDraft(draftKey); setSavedFlash(true); setError('');
      onSaved(saved);
      // A ceiling above what Wassel's provider limit covers is not promised: the admin is told to contact Wassel.
      const savedProviderAt = saved.provider_ceiling_sar !== null && saved.provider_ceiling_sar !== undefined ? Math.floor(Number(saved.provider_ceiling_sar)) : null;
      const savedCredit = Number(saved.admin_ceiling_sar) >= Number(saved.allowance_sar) ? Number(saved.prepaid_sar ?? 0) : 0;
      const limitNote = editCeiling ? providerAdvice(Number(saved.ceiling_sar), savedCredit, savedProviderAt) : '';
      setNotice(limitNote ? `${t('Saved.', 'تم الحفظ.')} ${limitNote}`
        : editCeiling && saved.budget_state === 'open' && data.budget_state !== 'open'
          ? t(`Saved: the budget allows new AI work up to ${money(saved.ceiling_sar)}; feature pauses and hourly limits still apply.`, `تم الحفظ: تسمح الميزانية بمهام ذكاء اصطناعي جديدة حتى ${money(saved.ceiling_sar)}؛ وتبقى حالات إيقاف الميزات والحدود بالساعة سارية.`)
          : t('Saved.', 'تم الحفظ.'));
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      const known = aiSaveRefusal(m, isAr);
      if (!currentActor()) return false;
      setError(known ?? t('The settings were not saved. Your entry is still here; try again.', 'لم تُحفظ الإعدادات. ما أدخلته ما زال هنا؛ أعد المحاولة.'));
      return false;
    } finally { setBusy(false); }
  };
  const recipientNote = data.push_on
    ? editCeiling
      ? t('In the app and by push notification, never on WhatsApp. With nobody chosen, everyone who may set the ceiling is alerted. Reaching the ceiling is always announced.',
        'داخل التطبيق وبالإشعارات، ولا يُرسل عبر واتساب أبداً. إن لم تختر أحداً يُنبَّه كل من يملك تعديل السقف. بلوغ السقف يُعلن دائماً.')
      : t('In the app and by push notification, never on WhatsApp. With nobody chosen, everyone who manages AI use is alerted. The budget running out is always announced.',
        'داخل التطبيق وبالإشعارات، ولا يُرسل عبر واتساب أبداً. إن لم تختر أحداً يُنبَّه كل من يدير استخدام الذكاء الاصطناعي. نفاد الميزانية يُعلن دائماً.')
    : editCeiling
      ? t('In the app only, never on WhatsApp: push notifications are off for this company. With nobody chosen, everyone who may set the ceiling is alerted. Reaching the ceiling is always announced.',
        'داخل التطبيق فقط، ولا يُرسل عبر واتساب أبداً: الإشعارات معطّلة لهذه الشركة. إن لم تختر أحداً يُنبَّه كل من يملك تعديل السقف. بلوغ السقف يُعلن دائماً.')
      : t('In the app only, never on WhatsApp: push notifications are off for this company. With nobody chosen, everyone who manages AI use is alerted. The budget running out is always announced.',
        'داخل التطبيق فقط، ولا يُرسل عبر واتساب أبداً: الإشعارات معطّلة لهذه الشركة. إن لم تختر أحداً يُنبَّه كل من يدير استخدام الذكاء الاصطناعي. نفاد الميزانية يُعلن دائماً.');
  return <div id="ai-ceiling"><Panel title={editCeiling ? t('Ceiling and alerts', 'السقف والتنبيهات') : t('Alerts', 'التنبيهات')}>
    {editCeiling && <p className="text-lg text-charcoal/70 mb-4 leading-relaxed">{availableCredit > 0
      ? t(`The configured monthly setting stays until you change it. Leave it empty to use the allowance (${money(data.allowance_sar)}). At or above the allowance, available prepaid credit raises this month's budget; below it, credit is not added. Credit is used first, and only the remaining charge is invoiced at month end with VAT.`,
        `يبقى الإعداد الشهري المضبوط حتى تغيّره. اتركه فارغاً لاستخدام المشمول (${money(data.allowance_sar)}). عند المشمول أو فوقه، يرفع الرصيد المدفوع مسبقاً المتاح ميزانية هذا الشهر؛ أما دونه فلا يُضاف الرصيد. يُستخدم الرصيد أولاً، ويُفوتر آخر الشهر الرسم المتبقي فقط مع ضريبة القيمة المضافة.`)
      : Number(data.admin_ceiling_sar) < Number(data.allowance_sar)
        ? t(`The configured ceiling (${money(data.admin_ceiling_sar)}) is below the allowance (${money(data.allowance_sar)}), so AI pauses at the configured ceiling before the allowance is used up. The ceiling holds every month until you change it. Leave it empty to stop at the allowance.`,
          `السقف المضبوط (${money(data.admin_ceiling_sar)}) أقل من المشمول (${money(data.allowance_sar)})، لذلك يتوقف الذكاء الاصطناعي عند السقف المضبوط قبل استهلاك المشمول. يبقى السقف كل شهر حتى تغيّره. اتركه فارغاً ليتوقف عند المشمول.`)
        : t(`Use beyond the allowance (${money(data.allowance_sar)}) goes on only up to this ceiling, and is invoiced at month end with VAT. The ceiling holds every month until you change it. Leave it empty to stop at the allowance.`,
          `يستمر الاستخدام بعد المشمول (${money(data.allowance_sar)}) حتى هذا السقف فقط، ويُفوتر آخر الشهر مع ضريبة القيمة المضافة. يبقى السقف كل شهر حتى تغيّره. اتركه فارغاً ليتوقف عند المشمول.`)}</p>}
    {error && <FailureBanner message={error} attempt={saveAttempt} onClose={() => setError('')} onRetry={async () => { if (!await save()) throw new UserFacingError(error); }} />}
    {editCeiling && <>
      <div className="w-full sm:max-w-md mb-1"><TextField label={t('Monthly ceiling (SAR, before VAT)', 'السقف الشهري (ر.س، قبل الضريبة)')} inputRef={inputRef} inputMode="decimal" dir="ltr" value={ceiling} disabled={busy} placeholder={String(data.allowance_sar)} error={typedRange || undefined}
        onChange={(value) => { changed(); setCeiling(value); }} /></div>
      {typedRange
        ? <p id="ai-ceiling-range" className="text-lg text-charcoal/80 mb-4" aria-live="polite">{typedRange}</p>
        : <>{typedProviderNote && <p className="text-lg text-(--standard-earth) mb-2" aria-live="polite">{typedProviderNote}</p>}
          {advice && <p className="text-lg text-charcoal/80 mb-2" aria-live="polite">{advice}</p>}
          {belowUsedAdvice && <p className="text-lg text-(--standard-earth) mb-4" aria-live="polite">{belowUsedAdvice}</p>}</>}
      {data.is_current && (Number(data.max_extra_sar) > 0 || data.held_sar > 0) && <p className="text-lg text-charcoal/80 mb-4">{t(
        `The reported maximum uses this month's highest approved ceiling. Lowering the ceiling controls new work; running or late-reported calls can still settle up to that retained approval.`,
        `يستند الحد الأقصى المعروض إلى أعلى سقف اعتُمد هذا الشهر. خفض السقف يحدّ من المهام الجديدة؛ أما المهام الجارية أو التي يتأخر تسجيل تكلفتها، فقد تُحتسب ضمن أعلى سقف اعتُمد هذا الشهر.`)}</p>}
      {data.is_current && data.extra_sar > 0 && <p className="text-lg text-charcoal/80 mb-4">{t(
        `Already incurred beyond the allowance: ${money(data.extra_sar)}, plus VAT. Changing the ceiling controls future pausing; it does not remove this month's accrued charge.`,
        `المتكبّد بالفعل فوق المشمول: ${money(data.extra_sar)}، تضاف إليه الضريبة. يغيّر السقف توقف الاستخدام المستقبلي، ولا يزيل الرسم المتكبّد لهذا الشهر.`)}</p>}
    </>}
    <fieldset className="mb-4">
      <legend className="text-base font-bold text-chocolate mb-2">{editCeiling ? t('Alert at these shares of the ceiling', 'نبّه عند هذه النسب من السقف') : t('Alert at these shares', 'نبّه عند هذه النسب')}</legend>
      <div className="flex flex-wrap gap-4">{SHARES.map((share) => <Tick key={share} disabled={busy} checked={shares.includes(share)} label={`${share}%`} onChange={(checked) => { changed(); setShares((list) => checked ? [...list, share].sort((a, b) => a - b) : list.filter((item) => item !== share)); }} />)}</div>
    </fieldset>
    <fieldset className="mb-4">
      <legend className="text-base font-bold text-chocolate mb-1">{t('Who is alerted', 'من يُنبَّه')}</legend>
      <p className="text-lg text-charcoal/70 mb-2 leading-relaxed">{recipientNote}</p>
      {!settings.people.length ? <p className="text-lg text-charcoal/70">{t('Only people who can open AI use can be alerted, and nobody has that access yet.', 'لا يُنبَّه إلا من يستطيع فتح صفحة استخدام الذكاء الاصطناعي، ولا أحد لديه هذه الصلاحية بعد.')}</p>
        : <ul className="grid sm:grid-cols-2 gap-x-4 gap-y-2">{settings.people.map((p) => <li key={p.id}>
          <Tick disabled={busy} checked={people.includes(p.id)} label={isAr ? p.name_ar || p.name_en : p.name_en || p.name_ar} onChange={(checked) => { changed(); setPeople((list) => checked ? [...list, p.id] : list.filter((item) => item !== p.id)); }} />
        </li>)}</ul>}
    </fieldset>
    {narrow && <div aria-hidden style={{ height: 'calc(72px + var(--standard-phone-action-extra, 0px))' }} />}
    <div className={narrow ? 'standard-frame__bottom' : 'flex flex-wrap items-center gap-3'}><div className={narrow ? 'standard-frame__phone-action' : undefined}>
      <Button fullWidth={narrow} tone="primary" busy={busy} result={savedFlash ? 'saved' : undefined} onResultEnd={() => { setSavedFlash(false); if (notice === t('Saved.', 'تم الحفظ.')) setNotice(''); }} onClick={() => void save()}><Save size={20} />{t('Save', 'حفظ')}</Button></div></div>
    <div>
      {notice && !error && <span role="status" className="text-base text-(--standard-earth)">{notice}</span>}
    </div>
  </Panel></div>;
}
