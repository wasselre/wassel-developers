/**
 * Settings → AI use (docs/ai-billing.md). What the company's AI cost this month in riyals,
 * against its plan allowance and the ceiling its admins set; by feature, person and day; each
 * AI action and its cost; the statements and invoices; and, for admins, the ceiling and alerts.
 * It names features, never suppliers or models. The database decides what each person sees.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CreditCard, FileText, Pause, Play, RefreshCw, Save } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { serviceOn } from '@/lib/services';
import { sar, dayText } from '@/lib/commerce/format';
import BackToSettings from './components/BackToSettings';
import { Button, Empty, Field, Panel, inputClass } from '@/pages/Settings/Workspaces/ui';
import {
  aiUsageApi, classText, monthText, pauseText, usedShare,
  type AiAction, type AiUsage, type AiUsageApi, type AiPayment,
} from '@/lib/aiUsage/client';

const SHARES = [25, 50, 80, 90, 100];
const PAGE = 50;

export default function AiUsagePage({ api = aiUsageApi }: { api?: AiUsageApi }) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const addToast = useAppStore((s) => s.addToast);
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const [params, setParams] = useSearchParams();
  const [month, setMonth] = useState<string | null>(null);
  const [data, setData] = useState<AiUsage | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [actions, setActions] = useState<AiAction[]>([]);
  const [moreActions, setMoreActions] = useState(false);
  const [featureFilter, setFeatureFilter] = useState('');
  const [payment, setPayment] = useState<AiPayment | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const u = await api.load(month);
      setData(u);
      const list = await api.actions(u.month, featureFilter || null, null, null, PAGE);
      setActions(list);
      setMoreActions(list.length === PAGE);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [api, month, featureFilter]);
  useEffect(() => { void load(); }, [load]);

  // Back from the payment page: the server reads the payment from the provider, never the browser.
  const paymentId = params.get('payment');
  useEffect(() => {
    if (!paymentId) return;
    let stop = false;
    void (async () => {
      try {
        const p = serviceOn('/api/ai-billing/confirm') ? await api.confirmPayment(paymentId) : await api.paymentStatus(paymentId);
        if (!stop) { setPayment(p); void load(); }
      } catch (e) {
        if (!stop) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!stop) { params.delete('payment'); setParams(params, { replace: true }); }
      }
    })();
    return () => { stop = true; };
    // Only the id on arrival matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentId]);

  const loadMore = async () => {
    if (!data || !actions.length) return;
    try {
      const next = await api.actions(data.month, featureFilter || null, null, actions[actions.length - 1] ?? null, PAGE);
      setActions((list) => [...list, ...next]);
      setMoreActions(next.length === PAGE);
    } catch (e) {
      addToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  const setFeature = async (key: string, on: boolean) => {
    setBusy(true);
    try { setData(await api.setFeature(key, on)); } catch (e) { addToast(e instanceof Error ? e.message : String(e), 'error'); } finally { setBusy(false); }
  };

  const share = data ? usedShare(data) : null;
  const maxDay = useMemo(() => Math.max(1, ...(data?.days ?? []).map((day) => Number(day.sar))), [data]);

  if (!data) {
    return <div className="p-6" dir={isAr ? 'rtl' : 'ltr'}>
      <BackToSettings />
      {error
        ? <><p role="alert" className="text-sm text-red-700 mb-3">{error}</p><Button tone="secondary" onClick={() => void load()}><RefreshCw size={15} />{t('Retry', 'إعادة المحاولة')}</Button></>
        : <p role="status" className="text-sm text-charcoal/50">{t('Loading…', 'جارٍ التحميل…')}</p>}
    </div>;
  }

  const planName = isAr ? data.plan.label_ar ?? data.plan.key : data.plan.label_en ?? data.plan.key;
  const waitingTotal = Object.values(data.waiting ?? {}).reduce<number>((sum, n) => sum + (n ?? 0), 0);
  const featureName = (key: string) => {
    const f = data.features.find((x) => x.key === key);
    return f ? (isAr ? f.label_ar : f.label_en) : key;
  };

  return (
    <div className="p-6 pb-24 max-w-5xl" dir={isAr ? 'rtl' : 'ltr'}>
      <BackToSettings />
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-chocolate">{t('AI use', 'استخدام الذكاء الاصطناعي')}</h1>
          <p className="text-sm text-charcoal/60 mt-1">
            {t(`${planName}: SAR ${data.allowance_sar} of AI a month is included. Use is charged at provider cost plus Wassel's margin.`,
              `${planName}: يشمل ${data.allowance_sar} ريال شهرياً من الذكاء الاصطناعي. يُحتسب الاستخدام بتكلفة المزوّد مع هامش وصل.`)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select aria-label={t('Month', 'الشهر')} className={inputClass} value={data.month} onChange={(e) => setMonth(e.target.value === data.current_month ? null : e.target.value)}>
            {[data.current_month, ...data.months.map((m) => m.month).filter((m) => m !== data.current_month)].map((m) =>
              <option key={m} value={m}>{monthText(m, isAr)}</option>)}
          </select>
          <Button tone="secondary" onClick={() => void load()} label={t('Refresh', 'تحديث')}><RefreshCw size={15} /></Button>
        </div>
      </header>

      {error && <p role="alert" className="text-sm bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 mb-4">{error}</p>}
      {payment && <p role="status" className={`text-sm rounded-xl px-4 py-3 mb-4 border ${payment.status === 'paid' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
        {payment.status === 'paid'
          ? (payment.purpose === 'topup'
            ? t(`Payment received: SAR ${payment.amount_sar} of AI credit added, and this month's ceiling raised by it.`, `تم الدفع: أضيف ${payment.amount_sar} ريال لرصيد الذكاء الاصطناعي ورُفع سقف هذا الشهر بمثلها.`)
            : t('Payment received: the invoice is paid.', 'تم الدفع: سُدّدت الفاتورة.'))
          : payment.status === 'failed' ? t('The payment did not go through. Nothing was charged.', 'لم تتم عملية الدفع، ولم يُخصم شيء.')
            : t('The payment is not confirmed yet. Refresh in a minute.', 'لم يتأكد الدفع بعد. حدّث الصفحة بعد دقيقة.')}
      </p>}

      <Panel title={data.is_current ? t('This month', 'هذا الشهر') : monthText(data.month, isAr)}
        hint={data.is_current ? t('AI pauses at the ceiling: the WhatsApp assistant hands chats to your team, and background reading waits until the ceiling is raised or the next month starts.',
          'يتوقف الذكاء الاصطناعي عند السقف: يحوّل مساعد واتساب المحادثات إلى فريقك، وتنتظر القراءة الآلية حتى يُرفع السقف أو يبدأ الشهر التالي.') : undefined}>
        <div className="grid sm:grid-cols-4 gap-4 mb-4">
          <Figure label={t('Used', 'المستخدم')} value={sar(data.used_sar, isAr)} strong />
          <Figure label={t('Included in the plan', 'المشمول في الباقة')} value={sar(data.allowance_sar, isAr)} />
          {data.is_current && <Figure label={t('Ceiling', 'السقف')} value={sar(data.ceiling_sar, isAr)}
            note={data.ceiling_is_allowance ? t('equal to the allowance', 'يساوي المشمول') : undefined} />}
          {data.is_current && <Figure label={t('Left this month', 'المتبقي هذا الشهر')} value={sar(data.remaining_sar, isAr)} />}
          {!data.is_current && <Figure label={t('Beyond the allowance', 'بعد المشمول')} value={sar(data.over_sar, isAr)} />}
        </div>
        {share !== null && <div className="mb-3" aria-label={t('Share of the ceiling used', 'نسبة المستخدم من السقف')}>
          <div className="h-2.5 rounded-full bg-sand/40 overflow-hidden">
            <div className={`h-full rounded-full ${share >= 100 ? 'bg-red-600' : share >= 80 ? 'bg-amber-500' : 'bg-copper'}`} style={{ width: `${share}%` }} />
          </div>
          <p className="text-xs text-charcoal/50 mt-1">{t(`${Math.round(share)}% of the ceiling`, `${Math.round(share)}٪ من السقف`)}</p>
        </div>}
        <ul className="text-xs text-charcoal/60 space-y-1">
          {data.reached_at && data.is_current && <li className="text-red-700 font-bold">{t('The ceiling was reached this month: AI is paused until it is raised.', 'بلغ الاستخدام السقف هذا الشهر: الذكاء الاصطناعي متوقف حتى يُرفع.')}</li>}
          {data.over_sar > 0 && data.is_current && <li>{t(`SAR ${data.over_sar} beyond the allowance so far: charged with ${data.vat_pct}% VAT at month end, after any prepaid credit.`,
            `${data.over_sar} ريال بعد المشمول حتى الآن: تُحتسب مع ضريبة القيمة المضافة ${data.vat_pct}٪ آخر الشهر بعد خصم أي رصيد مدفوع مسبقاً.`)}</li>}
          {data.prepaid_sar > 0 && <li>{t(`Prepaid AI credit: ${sar(data.prepaid_sar, false)}. It raises the ceiling and stays from month to month.`, `رصيد مدفوع مسبقاً: ${sar(data.prepaid_sar, true)}. يرفع السقف ويبقى من شهر لآخر.`)}</li>}
          {waitingTotal > 0 && <li>{t(`${waitingTotal} items are waiting for AI budget in their queues.`, `${waitingTotal} عناصر تنتظر رصيد الذكاء الاصطناعي في قوائمها.`)}</li>}
          <li>{t(`Not charged: ${data.calls.failed} failed calls, ${data.calls.unknown} of unknown cost, ${data.calls.free} made by Wassel.`,
            `غير محتسب: ${data.calls.failed} طلبات فاشلة، و${data.calls.unknown} بتكلفة غير معروفة بعد، و${data.calls.free} من عمل وصل.`)}</li>
        </ul>
      </Panel>

      <Panel title={t('By feature', 'حسب الميزة')}>
        {!data.features.length ? <Empty>{t('No AI use this month.', 'لا استخدام للذكاء الاصطناعي هذا الشهر.')}</Empty> : (
          <table className="w-full text-sm">
            <thead><tr className="text-xs text-charcoal/50 text-start">
              <th className="text-start py-1">{t('Feature', 'الميزة')}</th><th className="text-start">{t('Actions', 'العمليات')}</th>
              <th className="text-start">{t('Cost', 'التكلفة')}</th><th className="text-start">{t('State', 'الحالة')}</th>
            </tr></thead>
            <tbody>{data.features.map((f) => <tr key={f.key} className="border-t border-sand/30">
              <td className="py-2 font-bold text-chocolate">{isAr ? f.label_ar : f.label_en}</td>
              <td>{f.calls}{f.failed ? <span className="text-xs text-charcoal/50">{t(` (${f.failed} failed)`, ` (${f.failed} فاشلة)`)}</span> : null}</td>
              <td>{sar(f.sar, isAr)}</td>
              <td className="text-xs">
                {f.state === 'paused'
                  ? <span className="text-red-700">{t('Paused', 'متوقفة')}: {pauseText(f.paused_reason, isAr)}</span>
                  : <span className="text-emerald-700">{t('On', 'تعمل')}</span>}
                {data.can_manage && data.is_current && <span className="ms-2 inline-block align-middle">
                  <Button tone="secondary" disabled={busy} onClick={() => void setFeature(f.key, f.state === 'paused')}
                    label={f.state === 'paused' ? t('Resume', 'استئناف') : t('Pause', 'إيقاف')}>
                    {f.state === 'paused' ? <Play size={13} /> : <Pause size={13} />}
                  </Button>
                </span>}
              </td>
            </tr>)}</tbody>
          </table>
        )}
      </Panel>

      <div className="grid md:grid-cols-2 gap-5">
        <Panel title={t('By person', 'حسب الشخص')}>
          {!data.people.length ? <Empty>{t('Nobody yet.', 'لا أحد بعد.')}</Empty> : (
            <ul className="text-sm divide-y divide-sand/30">{data.people.map((p) => <li key={p.user_id ?? 'system'} className="flex justify-between py-1.5 gap-3">
              <span>{p.user_id ? (isAr ? p.name_ar || p.name_en : p.name_en || p.name_ar) || t('Former member', 'عضو سابق') : t('Automatic work', 'عمل آلي')}</span>
              <span className="text-charcoal/70">{sar(p.sar, isAr)} · {p.calls}</span>
            </li>)}</ul>
          )}
        </Panel>
        <Panel title={t('By day', 'حسب اليوم')}>
          {!data.days.length ? <Empty>{t('No AI use this month.', 'لا استخدام للذكاء الاصطناعي هذا الشهر.')}</Empty> : (
            <ul className="space-y-1">{data.days.map((d) => <li key={d.day} className="flex items-center gap-2 text-xs">
              <span className="w-24 shrink-0 text-charcoal/60">{dayText(d.day, isAr)}</span>
              <span className="flex-1 h-2 rounded bg-sand/30 overflow-hidden"><span className="block h-full bg-copper/70" style={{ width: `${(Number(d.sar) / maxDay) * 100}%` }} /></span>
              <span className="w-24 shrink-0 text-end">{sar(d.sar, isAr)}</span>
            </li>)}</ul>
          )}
        </Panel>
      </div>

      <Panel title={t('Each AI action', 'كل عملية ذكاء اصطناعي')}
        actions={<select aria-label={t('Feature', 'الميزة')} className={inputClass} value={featureFilter} onChange={(e) => setFeatureFilter(e.target.value)}>
          <option value="">{t('All features', 'كل الميزات')}</option>
          {data.features.map((f) => <option key={f.key} value={f.key}>{isAr ? f.label_ar : f.label_en}</option>)}
        </select>}>
        {!actions.length ? <Empty>{t('No AI actions.', 'لا عمليات.')}</Empty> : <>
          <ul className="text-sm divide-y divide-sand/30">{actions.map((a) => <li key={a.id} className="py-1.5 flex flex-wrap justify-between gap-2">
            <span>
              <span className="font-bold text-chocolate">{isAr ? a.feature_ar ?? featureName(a.feature) : a.feature_en ?? featureName(a.feature)}</span>
              <span className="text-xs text-charcoal/50 ms-2">{new Date(a.at).toLocaleString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { timeZone: data.time_zone, dateStyle: 'medium', timeStyle: 'short' })}</span>
              {a.user_id && <span className="text-xs text-charcoal/50 ms-2">{isAr ? a.name_ar || a.name_en : a.name_en || a.name_ar}</span>}
            </span>
            <span className="text-xs">{a.class === 'billable' ? sar(a.sar, isAr) : <span className="text-charcoal/50">{classText(a.class, isAr)}</span>}</span>
          </li>)}</ul>
          {moreActions && <div className="mt-3"><Button tone="secondary" onClick={() => void loadMore()}>{t('Show more', 'عرض المزيد')}</Button></div>}
        </>}
      </Panel>

      <Panel title={t('Statements and invoices', 'الكشوف والفواتير')}
        hint={t('Each month closes into a statement. Use beyond the allowance is paid from prepaid credit first, and the rest is invoiced with VAT.',
          'يُغلق كل شهر بكشف. يُدفع ما بعد المشمول من الرصيد المدفوع مسبقاً أولاً، ويُفوتر الباقي مع ضريبة القيمة المضافة.')}>
        {!data.months.length ? <Empty>{t('No months yet.', 'لا أشهر بعد.')}</Empty> : (
          <ul className="text-sm divide-y divide-sand/30">{data.months.map((m) => <li key={m.month} className="py-2 flex flex-wrap items-center justify-between gap-2">
            <span><span className="font-bold text-chocolate">{monthText(m.month, isAr)}</span>
              <span className="text-xs text-charcoal/50 ms-2">{sar(m.used_sar, isAr)} {t('used', 'مستخدم')}{m.closed ? '' : t(' · open', ' · مفتوح')}</span></span>
            {m.invoice ? <span className="flex items-center gap-2">
              <Link to={`/settings/ai-usage/invoice/${m.invoice.id}`} className="text-copper font-bold underline underline-offset-2 inline-flex items-center gap-1">
                <FileText size={14} />{m.invoice.number}</Link>
              <span className="text-xs">{sar(m.invoice.total_sar, isAr)} · {m.invoice.status === 'paid' ? t('paid', 'مدفوعة') : t(`due ${m.invoice.due_on}`, `تستحق ${m.invoice.due_on}`)}</span>
            </span> : m.closed ? <span className="text-xs text-charcoal/50">{t('Within the allowance: nothing to pay', 'ضمن المشمول: لا شيء للدفع')}</span> : null}
          </li>)}</ul>
        )}
      </Panel>

      {data.can_pay && serviceOn('/api/ai-billing/pay') && <TopUp api={api} data={data} isAr={isAr} />}
      {data.can_manage && data.settings && <CeilingAndAlerts api={api} data={data} isAr={isAr} onSaved={setData} />}
    </div>
  );
}

function Figure({ label, value, note, strong }: { label: string; value: string; note?: string; strong?: boolean }) {
  return <div>
    <div className="text-xs text-charcoal/50">{label}</div>
    <div className={`${strong ? 'text-2xl text-chocolate' : 'text-lg text-charcoal'} font-bold`}>{value}</div>
    {note && <div className="text-xs text-charcoal/50">{note}</div>}
  </div>;
}

function TopUp({ api, data, isAr }: { api: AiUsageApi; data: AiUsage; isAr: boolean }) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const addToast = useAppStore((s) => s.addToast);
  const [amount, setAmount] = useState(String(Math.max(data.topup.min_sar, 100)));
  const [busy, setBusy] = useState(false);
  const value = Number(amount);
  const valid = Number.isFinite(value) && value >= data.topup.min_sar && value <= data.topup.max_sar;
  const go = async (start: () => Promise<{ url: string }>) => {
    setBusy(true);
    try { window.location.assign((await start()).url); } catch (e) { addToast(e instanceof Error ? e.message : String(e), 'error'); setBusy(false); }
  };
  return <Panel title={t('Add AI credit by card', 'إضافة رصيد ذكاء اصطناعي بالبطاقة')}
    hint={t(`Credit raises this month's ceiling at once and stays until it is used. VAT of ${data.vat_pct}% is added at payment.`,
      `يرفع الرصيد سقف هذا الشهر فوراً ويبقى حتى يُستخدم. تُضاف ضريبة القيمة المضافة ${data.vat_pct}٪ عند الدفع.`)}>
    <div className="flex flex-wrap items-end gap-3 mb-4">
      <div className="w-48"><Field label={t('Amount (SAR, before VAT)', 'المبلغ (ريال، قبل الضريبة)')}>
        <input type="number" min={data.topup.min_sar} max={data.topup.max_sar} className={inputClass} value={amount} disabled={busy} onChange={(e) => setAmount(e.target.value)} />
      </Field></div>
      <Button disabled={busy || !valid} onClick={() => void go(() => api.startTopup(value))}><CreditCard size={15} />{t('Pay by card', 'الدفع بالبطاقة')}</Button>
    </div>
    {data.open_invoices.length > 0 && <ul className="text-sm space-y-2">{data.open_invoices.map((i) => <li key={i.id} className="flex flex-wrap items-center gap-3">
      <span>{t(`Invoice ${i.number}: ${sar(i.total_sar, false)}`, `فاتورة ${i.number}: ${sar(i.total_sar, true)}`)}</span>
      <Button tone="secondary" disabled={busy} onClick={() => void go(() => api.payInvoice(i.id))}><CreditCard size={14} />{t('Pay this invoice by card', 'دفع هذه الفاتورة بالبطاقة')}</Button>
    </li>)}</ul>}
  </Panel>;
}

function CeilingAndAlerts({ api, data, isAr, onSaved }: { api: AiUsageApi; data: AiUsage; isAr: boolean; onSaved: (u: AiUsage) => void }) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const settings = data.settings!;
  const [ceiling, setCeiling] = useState(settings.ceiling_sar === null ? '' : String(settings.ceiling_sar));
  const [shares, setShares] = useState<number[]>(settings.alert_pcts);
  const [people, setPeople] = useState<string[]>(settings.alert_user_ids);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    setCeiling(settings.ceiling_sar === null ? '' : String(settings.ceiling_sar));
    setShares(settings.alert_pcts); setPeople(settings.alert_user_ids);
  }, [settings]);
  const save = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const value = ceiling.trim() === '' ? null : Number(ceiling);
      if (value !== null && (!Number.isFinite(value) || value < 0)) throw new Error(t('Enter the ceiling in riyals, or leave it empty.', 'أدخل السقف بالريال، أو اتركه فارغاً.'));
      onSaved(await api.saveSettings(value, shares, people, settings.version));
      setNotice(t('Saved.', 'تم الحفظ.'));
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setError(/version_mismatch/.test(m) ? t('Someone else changed this. Refresh and try again.', 'غيّر شخص آخر هذه الإعدادات. حدّث الصفحة وحاول مرة أخرى.') : m);
    } finally { setBusy(false); }
  };
  return <Panel title={t('Ceiling and alerts', 'السقف والتنبيهات')}
    hint={t(`Use above the allowance (SAR ${data.allowance_sar}) continues only up to this ceiling and is charged at month end. Leave it empty to stop at the allowance.`,
      `يستمر الاستخدام بعد المشمول (${data.allowance_sar} ريال) حتى هذا السقف فقط، ويُحتسب آخر الشهر. اتركه فارغاً ليتوقف عند المشمول.`)}>
    {error && <p role="alert" className="text-sm text-red-700 mb-3">{error}</p>}
    {notice && !error && <p role="status" className="text-sm text-copper mb-3">{notice}</p>}
    <div className="w-56 mb-4"><Field label={t('Monthly ceiling (SAR, before VAT)', 'السقف الشهري (ريال، قبل الضريبة)')}>
      <input type="number" min={0} className={inputClass} value={ceiling} disabled={busy} placeholder={String(data.allowance_sar)} onChange={(e) => { setNotice(''); setCeiling(e.target.value); }} />
    </Field></div>
    <p className="text-sm font-bold text-chocolate mb-2">{t('Alert at these shares of the ceiling', 'نبّه عند هذه النسب من السقف')}</p>
    <div className="flex flex-wrap gap-4 mb-4">{SHARES.map((s) => <label key={s} className="flex items-center gap-2 text-sm">
      <input type="checkbox" disabled={busy} checked={shares.includes(s)} onChange={(e) => { setNotice(''); setShares((l) => (e.target.checked ? [...l, s].sort((a, b) => a - b) : l.filter((x) => x !== s))); }} />
      {isAr ? `${s}٪` : `${s}%`}
    </label>)}</div>
    <p className="text-sm font-bold text-chocolate mb-1">{t('Who is alerted', 'من يُنبَّه')}</p>
    <p className="text-xs text-charcoal/50 mb-2">{t('In the app and by push, never on WhatsApp. With nobody chosen, everyone who may set the ceiling is alerted. Reaching the ceiling is always announced.',
      'داخل التطبيق وبالإشعارات، ولا يُرسل عبر واتساب أبداً. إن لم تختر أحداً يُنبَّه كل من يملك تعديل السقف. بلوغ السقف يُعلن دائماً.')}</p>
    <ul className="grid sm:grid-cols-2 gap-x-4 gap-y-2 mb-4">{settings.people.map((p) => <li key={p.id}>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={busy} checked={people.includes(p.id)} onChange={(e) => { setNotice(''); setPeople((l) => (e.target.checked ? [...l, p.id] : l.filter((x) => x !== p.id))); }} />
        {isAr ? p.name_ar || p.name_en : p.name_en || p.name_ar}
      </label>
    </li>)}</ul>
    <Button disabled={busy} onClick={() => void save()}><Save size={15} />{t('Save', 'حفظ')}</Button>
  </Panel>;
}
