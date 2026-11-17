/**
 * The rules of brokers and collections: workspace settings, never code. Opened by
 * their own permissions (brokers.settings, collections.settings) from the Brokers and
 * Collections tabs and from Sales settings; the database checks the same keys.
 */
import { useContext, useEffect, useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { BrokersApiContext, type BrokerRules } from '@/lib/commerce/brokers';
import { CollectionsApiContext, type CollectionRules, type PaymentMethod } from '@/lib/commerce/collections';
import { commerceError } from '@/lib/commerce/errors';
import { Button, Field, Panel, inputClass, useIsAr } from '@/pages/Settings/Workspaces/ui';

function useRules<T>(load: () => Promise<T>, isAr: boolean) {
  const [rules, setRules] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let live = true;
    load().then((r) => { if (live) setRules(r); }).catch((e: unknown) => { if (live) setError(commerceError(e, isAr)); });
    return () => { live = false; };
  }, [load, isAr]);
  return { rules, setRules, error, setError, notice, setNotice };
}

export function BrokerRulesPanel() {
  const isAr = useIsAr();
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(BrokersApiContext);
  const canEdit = useHas('brokers', 'brokerage.settings');
  const { rules, setRules, error, setError, notice, setNotice } = useRules<BrokerRules>(api.rules, isAr);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!rules) return;
    setBusy(true); setError(''); setNotice('');
    try { setRules(await api.saveRules(rules)); setNotice(t('حُفظت القواعد.', 'Rules saved.')); }
    catch (e) { setError(commerceError(e, isAr)); }
    finally { setBusy(false); }
  };
  return <Panel title={t('قواعد الوسطاء والعمولات', 'Broker and commission rules')}
    hint={t('تسري على التسجيلات والعمولات الجديدة. لا تتغير العمولات التي أُنشئت من قبل.', 'They apply to new registrations and commissions. Commissions already created do not change.')}>
    {error && <p role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
    {notice && !error && <p role="status" className="mb-3 text-sm text-copper">{notice}</p>}
    {!rules ? (!error && <p className="text-sm text-charcoal/50">{t('جارٍ التحميل…', 'Loading…')}</p>) : <div className="grid gap-4 sm:grid-cols-2">
      <Field label={t('مدة سريان التسجيل (أيام)', 'A registration stays valid for (days)')}>
        <input type="number" min={1} max={3650} step={1} className={inputClass} disabled={!canEdit} value={rules.registration_valid_days} onChange={(e) => setRules({ ...rules, registration_valid_days: Number(e.target.value) })} /></Field>
      <Field label={t('العمولة الافتراضية (٪)', 'Default commission (%)')}>
        <input type="number" min={0} max={100} step={0.001} className={inputClass} disabled={!canEdit} value={rules.default_commission_percent} onChange={(e) => setRules({ ...rules, default_commission_percent: Number(e.target.value) })} /></Field>
      <label className="flex items-center gap-2 text-sm text-charcoal sm:col-span-2">
        <input type="checkbox" className="h-4 w-4 rounded-sm border-sand text-copper" disabled={!canEdit} checked={rules.multiple_brokers} onChange={(e) => setRules({ ...rules, multiple_brokers: e.target.checked })} />
        {t('يمكن أن يكون للعميل أكثر من وسيط (العمولة لأول تسجيل)', 'A client can have more than one broker (the earliest registration earns the commission)')}</label>
      {canEdit && <div className="sm:col-span-2"><Button disabled={busy} onClick={() => void save()}><Save size={15} />{busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ', 'Save')}</Button></div>}
    </div>}
  </Panel>;
}

/** "3, 1" in a box, whole numbers on the wire; the database checks the range. */
const dayList = (text: string) => text.split(/[,،\s]+/).filter(Boolean).map(Number);

export function CollectionRulesPanel() {
  const isAr = useIsAr();
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(CollectionsApiContext);
  const canEdit = useHas('sales', 'collections.settings');
  const { rules, setRules, error, setError, notice, setNotice } = useRules<CollectionRules>(api.rules, isAr);
  const [before, setBefore] = useState('');
  const [after, setAfter] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (rules) { setBefore(rules.reminder_days_before.join(', ')); setAfter(rules.reminder_days_after.join(', ')); } }, [rules]);
  const save = async () => {
    if (!rules) return;
    setBusy(true); setError(''); setNotice('');
    try { setRules(await api.saveRules({ ...rules, reminder_days_before: dayList(before), reminder_days_after: dayList(after) })); setNotice(t('حُفظت القواعد.', 'Rules saved.')); }
    catch (e) { setError(commerceError(e, isAr)); }
    finally { setBusy(false); }
  };
  const setMethod = (i: number, patch: Partial<PaymentMethod>) => rules && setRules({ ...rules, payment_methods: rules.payment_methods.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
  const addMethod = () => rules && setRules({ ...rules, payment_methods: [...rules.payment_methods, { value: `method_${Date.now().toString(36)}`, label_ar: '', label_en: '', needs_reference: false }] });
  const check = (label: string, on: boolean, change: (v: boolean) => void) => <label className="flex items-center gap-2 text-sm text-charcoal sm:col-span-2">
    <input type="checkbox" className="h-4 w-4 rounded-sm border-sand text-copper" disabled={!canEdit} checked={on} onChange={(e) => change(e.target.checked)} />{label}</label>;
  return <Panel title={t('قواعد التحصيل والتذكيرات', 'Collection rules and reminders')}
    hint={t('تختلف الشروط بين المطورين، لذا كلها هنا. التذكير مهمة لمسؤول العميل، ولا يُرسل للعميل شيء تلقائياً.', 'Terms differ between developers, so all of them live here. A reminder is a task for the client’s owner; nothing is sent to the client automatically.')}>
    {error && <p role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
    {notice && !error && <p role="status" className="mb-3 text-sm text-copper">{notice}</p>}
    {!rules ? (!error && <p className="text-sm text-charcoal/50">{t('جارٍ التحميل…', 'Loading…')}</p>) : <div className="grid gap-4 sm:grid-cols-2">
      <Field label={t('أيام السماح قبل اعتبار الدفعة متأخرة', 'Grace days before an instalment is overdue')}>
        <input type="number" min={0} max={90} step={1} className={inputClass} disabled={!canEdit} value={rules.grace_days} onChange={(e) => setRules({ ...rules, grace_days: Number(e.target.value) })} /></Field>
      <Field label={t('الفاصل الافتراضي بين الدفعات (أشهر)', 'Default months between instalments')}>
        <input type="number" min={1} max={24} step={1} className={inputClass} disabled={!canEdit} value={rules.default_interval_months} onChange={(e) => setRules({ ...rules, default_interval_months: Number(e.target.value) })} /></Field>
      {check(t('تُخصم رسوم الحجز من أول الدفعات', 'The reservation fee comes off the first instalments'), rules.deduct_reservation_fee, (v) => setRules({ ...rules, deduct_reservation_fee: v }))}
      {check(t('يجب أن يساوي مجموع الجدول قيمة الصفقة', 'The schedule must add up to the deal value'), rules.schedule_must_match_deal, (v) => setRules({ ...rules, schedule_must_match_deal: v }))}
      {check(t('إنشاء مهام التذكير', 'Create reminder tasks'), rules.reminders_enabled, (v) => setRules({ ...rules, reminders_enabled: v }))}
      <Field label={t('التذكير قبل الاستحقاق بكم يوم (مثال: 7، 1)', 'Remind this many days before the due date (e.g. 7, 1)')}>
        <input className={inputClass} dir="ltr" disabled={!canEdit || !rules.reminders_enabled} value={before} onChange={(e) => setBefore(e.target.value)} /></Field>
      <Field label={t('التذكير بعد الاستحقاق بكم يوم (مثال: 1، 7، 14)', 'Remind this many days after the due date (e.g. 1, 7, 14)')}>
        <input className={inputClass} dir="ltr" disabled={!canEdit || !rules.reminders_enabled} value={after} onChange={(e) => setAfter(e.target.value)} /></Field>
      <div className="sm:col-span-2">
        <p className="mb-2 text-xs font-semibold text-charcoal/70">{t('طرق الدفع', 'Payment methods')}</p>
        <ul className="grid gap-2">{rules.payment_methods.map((m, i) => <li key={m.value} className="grid items-center gap-2 sm:grid-cols-[1fr_1fr_auto_auto]">
          <input className={inputClass} dir="rtl" aria-label={t('الاسم بالعربية', 'Arabic name')} placeholder={t('الاسم بالعربية', 'Arabic name')} disabled={!canEdit} value={m.label_ar} maxLength={60} onChange={(e) => setMethod(i, { label_ar: e.target.value })} />
          <input className={inputClass} dir="ltr" aria-label={t('الاسم بالإنجليزية', 'English name')} placeholder={t('الاسم بالإنجليزية', 'English name')} disabled={!canEdit} value={m.label_en} maxLength={60} onChange={(e) => setMethod(i, { label_en: e.target.value })} />
          <label className="flex items-center gap-1.5 whitespace-nowrap text-xs text-charcoal/70"><input type="checkbox" className="h-4 w-4 rounded-sm border-sand text-copper" disabled={!canEdit} checked={m.needs_reference} onChange={(e) => setMethod(i, { needs_reference: e.target.checked })} />{t('يتطلب رقماً مرجعياً', 'Needs a reference')}</label>
          {canEdit && <button type="button" aria-label={t('حذف', 'Remove')} disabled={rules.payment_methods.length <= 1} onClick={() => setRules({ ...rules, payment_methods: rules.payment_methods.filter((_, j) => j !== i) })} className="rounded border border-red-200 p-1.5 text-red-600 disabled:opacity-30"><Trash2 size={14} /></button>}
        </li>)}</ul>
        {canEdit && <div className="mt-2"><Button tone="secondary" disabled={rules.payment_methods.length >= 12} onClick={addMethod}><Plus size={15} />{t('طريقة دفع', 'Payment method')}</Button></div>}
      </div>
      {canEdit && <div className="sm:col-span-2"><Button disabled={busy} onClick={() => void save()}><Save size={15} />{busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ', 'Save')}</Button></div>}
    </div>}
  </Panel>;
}
