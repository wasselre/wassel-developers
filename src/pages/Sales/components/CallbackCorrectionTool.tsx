/**
 * Tools → «تسجيل اتصال عميل من خارج الرقم الموحد» (docs/callback-correction.md).
 * The client called back on the salesperson's own phone. Enter the number,
 * pick the closed follow-up (the latest by default), record the callback's
 * result. What the old result created is cancelled; the new result's next
 * action is created by the sales engine.
 */
import { useMemo, useState } from 'react';
import { ArrowUpRight, CheckCircle2, Loader2, PhoneIncoming, Search } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import SendProjectPanel from '@/pages/Followups/components/SendProjectPanel';
import type { ProjectSendApi } from '@/lib/projectSend/client';
import { useAppStore } from '@/stores/appStore';
import { useLiveSalesProcess } from '@/lib/levelZero/liveCatalog';
import { getFollowUpTypeConfig, getOutcome } from '@/lib/salesProcess';
import {
  CALLBACK_EXCLUDED_RESULTS, callbackApi, callbackErrorText, newCorrectionReference,
  type CallbackApi, type CallbackLookup, type ClosedFollowup, type CorrectionFields, type CorrectionResult, type CreatedWork,
} from '@/lib/alkhoyoolSales/callbackCorrection';

/** Requirements this form can fill; other outcomes have their own tools. */
const FILLABLE = new Set(['actual_datetime', 'reschedule_contact_date', 'lost_reason', 'outcome_notes']);
const when = (iso: string | null, isAr: boolean) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB',
  { timeZone: 'Asia/Riyadh', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

export default function CallbackCorrectionTool({ onClose, onOpenClient, api = callbackApi, projectApi }: {
  onClose: () => void; onOpenClient: (clientId: string) => void; api?: CallbackApi; projectApi?: ProjectSendApi;
}) {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const models = useAppStore((s) => s.models);
  const users = useAppStore((s) => s.users);
  const refreshRecordById = useAppStore((s) => s.refreshRecordById);
  const config = useLiveSalesProcess();
  const t = (ar: string, en: string) => (isAr ? ar : en);

  const [phone, setPhone] = useState('');
  const [looking, setLooking] = useState(false);
  const [found, setFound] = useState<CallbackLookup | null>(null);
  const [error, setError] = useState('');
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [result, setResult] = useState('');
  const [fields, setFields] = useState<CorrectionFields>({});
  const [reference] = useState(newCorrectionReference);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<CorrectionResult | null>(null);

  const followups = found?.followups ?? [];
  const picked = followups.find((f) => f.id === pickedId) ?? null;
  const typeConfig = picked ? getFollowUpTypeConfig(picked.type, config) : undefined;
  const typeLabel = (k: string | null) => { const c = getFollowUpTypeConfig(k, config); return c ? (isAr ? c.label_ar : c.label_en) : k ?? ''; };
  const resultLabel = (v: string | null) => { const o = getOutcome(v); return o ? (isAr ? o.label_ar : o.label_en) : v ?? '—'; };
  const userName = (id: string | null) => { const u = id ? users.find((x) => x.id === id) : undefined; return u ? (isAr ? u.name_ar || u.name_en : u.name_en || u.name_ar) : ''; };
  const lostReasons = useMemo(() => models.find((m) => m.name === 'followups')?.schema.sections
    .flatMap((s) => s.fields).find((f) => f.name === 'lost_reason')?.options ?? [], [models]);

  const outcomes = (typeConfig?.allowed_outcomes ?? []).filter((o) => o.value !== picked?.result && !CALLBACK_EXCLUDED_RESULTS.has(o.value)
    && Object.entries(o.requires ?? {}).every(([k, v]) => !v || FILLABLE.has(k)));
  const outcome = outcomes.find((o) => o.value === result);
  const req = outcome?.requires ?? {};
  const missing = !outcome || (req.lost_reason && !fields.lost_reason) || (req.outcome_notes && !fields.outcome_notes?.trim())
    || (req.reschedule_contact_date && !fields.reschedule_contact_date);

  const lookup = async () => {
    setLooking(true); setError(''); setFound(null); setPickedId(null); setResult(''); setFields({});
    try {
      const r = await api.lookup(phone);
      setFound(r);
      setPickedId(r.followups?.find((f) => !f.corrected_by)?.id ?? null);
    } catch (e) { setError(callbackErrorText(e instanceof Error ? e.message : String(e), isAr)); }
    finally { setLooking(false); }
  };

  const save = async () => {
    if (!picked || !outcome || missing) return;
    setSaving(true); setError('');
    try {
      const payload: CorrectionFields = { outcome_notes: fields.outcome_notes?.trim() || undefined, lost_reason: req.lost_reason ? fields.lost_reason : undefined,
        reschedule_contact_date: req.reschedule_contact_date && fields.reschedule_contact_date ? new Date(fields.reschedule_contact_date).toISOString() : undefined };
      const r = await api.correct(picked.id, outcome.value, payload, reference);
      setDone(r);
      // Bring the affected records into the app at once.
      const ids = [found?.client?.id, picked.id, r.correction_id, ...(r.cancelled_tasks ?? []), ...r.created.tasks.map((x) => x.id)].filter(Boolean) as string[];
      void Promise.all(ids.map((id) => refreshRecordById(id).catch(() => undefined)));
    } catch (e) { setError(callbackErrorText(e instanceof Error ? e.message : String(e), isAr)); }
    finally { setSaving(false); }
  };

  const createdList = (w: CreatedWork) => [
    ...w.tasks.map((x) => `${typeLabel(x.type)} · ${when(x.due_at, isAr)}`),
    ...w.sequences.map((s) => { const q = config.sequences?.[s.sequence];
      return t(`سلسلة رسائل «${q?.label_ar ?? s.sequence}»`, `Message sequence “${q?.label_en ?? s.sequence}”`); }),
  ];

  return <Modal open onClose={onClose} title={t('تسجيل اتصال عميل من خارج الرقم الموحد', 'Client called back outside the unified number')} maxWidth="max-w-2xl">
    {done ? <div className="space-y-4">
      <p role="status" className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">
        <CheckCircle2 size={16} />{done.replayed ? t('سُجّل من قبل — لم يُسجل مرة أخرى.', 'Already recorded — not recorded again.')
          : t(`تم تسجيل «${resultLabel(done.to ?? result)}» بدل «${resultLabel(done.from ?? null)}».`, `Recorded “${resultLabel(done.to ?? result)}” instead of “${resultLabel(done.from ?? null)}”.`)}</p>
      {!done.replayed && <ul className="space-y-1 text-sm text-charcoal/80">
        <li>{t(`أُلغي: ${(done.cancelled_tasks?.length ?? 0)} مهمة و${(done.cancelled_sequences?.length ?? 0)} سلسلة رسائل أنشأتها النتيجة السابقة.`,
          `Cancelled: ${(done.cancelled_tasks?.length ?? 0)} task(s) and ${(done.cancelled_sequences?.length ?? 0)} message sequence(s) the old result created.`)}</li>
        <li>{createdList(done.created).length ? <>{t('أُنشئ: ', 'Created: ')}{createdList(done.created).join('، ')}</> : t('لا خطوة تالية لهذه النتيجة.', 'This result has no next step.')}</li>
      </ul>}
      <div className="flex flex-wrap gap-2">
        {/* Not their client: its page would not open for them. */}
        {found?.client && !found.own_call_only && <button type="button" className="inline-flex items-center gap-1.5 rounded-xl bg-copper px-4 py-2.5 text-sm font-semibold text-white" onClick={() => onOpenClient(found.client!.id)}>
          <ArrowUpRight size={15} />{t('فتح العميل', 'Open client')}</button>}
        <button type="button" className="rounded-xl border border-sand bg-white px-4 py-2.5 text-sm" onClick={onClose}>{t('إغلاق', 'Close')}</button>
      </div>
    </div> : <div className="space-y-4">
      <p className="text-sm text-charcoal/70">{t('عميل لم يرد ثم اتصل بك على جوالك الخاص؟ أدخل رقمه، واختر المتابعة المغلقة، وسجّل نتيجة اتصاله. يُلغى ما أنشأته النتيجة السابقة وتُنشأ الخطوة التالية للنتيجة الجديدة.',
        'A client who did not answer called you back on your own phone? Enter the number, pick the closed follow-up and record the result of the call. What the old result created is cancelled and the new result\'s next step is created.')}</p>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void lookup(); }}>
        <input dir="ltr" inputMode="tel" className="form-input flex-1" placeholder="05XXXXXXXX" aria-label={t('رقم العميل', 'Client phone')} value={phone} onChange={(e) => setPhone(e.target.value)} />
        <button type="submit" disabled={looking || phone.replace(/\D/g, '').length < 4 && !/[٠-٩۰-۹]{4}/.test(phone)} className="inline-flex items-center gap-1.5 rounded-xl bg-copper px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
          {looking ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}{t('بحث', 'Find')}</button>
      </form>
      {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {found && !found.client && <p className="text-sm text-charcoal/60">{t('لا يوجد عميل بهذا الرقم.', 'No client has this number.')}</p>}

      {found?.client && <>
        <div className="rounded-xl border border-sand/60 bg-cream/40 px-3 py-2 text-sm">
          <strong className="text-chocolate">{found.client.name || t('عميل', 'Client')}</strong>
          <span dir="ltr" className="ms-2 text-terracotta">{found.client.phone}</span>
          {found.client.status && <span className="ms-2 alk-chip">{found.client.status}</span>}
        </div>
        {found.own_call_only && <p className="text-xs text-charcoal/60">{t('ليس من عملائك: تظهر متابعتك أنت فقط، لأنها آخر نتيجة له.',
          'Not your client: only your own follow-up is shown, as it is their latest result.')}</p>}
        {!followups.length ? <p className="text-sm text-charcoal/60">{t('لا توجد متابعة مغلقة لهذا العميل.', 'This client has no closed follow-up.')}</p> : <fieldset className="space-y-2">
          <legend className="mb-1 text-xs font-semibold text-charcoal/70">{t('المتابعة المغلقة', 'Closed follow-up')}</legend>
          {followups.map((f: ClosedFollowup) => {
            const created = createdList(f.created);
            return <label key={f.id} className={`flex gap-3 rounded-xl border px-3 py-2 text-sm ${pickedId === f.id ? 'border-copper bg-copper/5' : 'border-sand/60'} ${f.corrected_by ? 'opacity-50' : 'cursor-pointer'}`}>
              <input type="radio" name="cb-followup" disabled={!!f.corrected_by} checked={pickedId === f.id} onChange={() => { setPickedId(f.id); setResult(''); setFields({}); }} />
              <span className="grid gap-0.5">
                <span><span className="font-semibold text-copper">{typeLabel(f.type)}</span> · {resultLabel(f.result)}{f.corrected_by && <> · {t('صُححت', 'corrected')}</>}</span>
                <span className="text-xs text-charcoal/60">{when(f.at, isAr)}{f.by && userName(f.by) ? ` · ${userName(f.by)}` : ''}</span>
                {f.notes && <span className="text-xs text-charcoal/70">{f.notes}</span>}
                {created.length > 0 && <span className="text-xs text-charcoal/60">{t('أنشأت (سيُلغى): ', 'Created (will be cancelled): ')}{created.join('، ')}</span>}
              </span>
            </label>;
          })}
        </fieldset>}

        {picked && <div className="grid gap-3">
          <label className="grid gap-1.5 text-xs font-semibold text-charcoal/70">{t('نتيجة اتصال العميل', 'Result of the client\'s call')}
            <select className="form-input" value={result} onChange={(e) => { setResult(e.target.value); setFields((p) => ({ outcome_notes: p.outcome_notes })); }}>
              <option value="">{t('اختر النتيجة', 'Choose the result')}</option>
              {outcomes.map((o) => <option key={o.value} value={o.value}>{resultLabel(o.value)}</option>)}
            </select>
          </label>
          <p className="text-xs text-charcoal/55">{t('لحجز موعد استخدم «حجز موعد» من الأدوات — يُلغي اتصالات الحجز المفتوحة تلقائياً.', 'To book an appointment use “Book an appointment” in Tools — it closes open booking calls automatically.')}</p>
          {req.reschedule_contact_date && <label className="grid gap-1.5 text-xs font-semibold text-charcoal/70">{t('موعد إعادة التواصل', 'Recontact on')}
            <input type="datetime-local" className="form-input" value={fields.reschedule_contact_date ?? ''} onChange={(e) => setFields((p) => ({ ...p, reschedule_contact_date: e.target.value }))} /></label>}
          {req.lost_reason && <label className="grid gap-1.5 text-xs font-semibold text-charcoal/70">{t('سبب الخسارة', 'Lost reason')}
            <select className="form-input" value={fields.lost_reason ?? ''} onChange={(e) => setFields((p) => ({ ...p, lost_reason: e.target.value }))}>
              <option value="">{t('اختر السبب', 'Choose the reason')}</option>
              {lostReasons.map((o) => <option key={o.value} value={o.value}>{isAr ? o.label_ar : o.label_en}</option>)}
            </select></label>}
          <label className="grid gap-1.5 text-xs font-semibold text-charcoal/70">{t('ملاحظات', 'Notes')}{req.outcome_notes ? ' *' : ''}
            <textarea className="form-input" rows={2} value={fields.outcome_notes ?? ''} onChange={(e) => setFields((p) => ({ ...p, outcome_notes: e.target.value }))} /></label>
          <button type="button" disabled={saving || !!missing} onClick={() => void save()}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-copper px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
            {saving ? <Loader2 size={15} className="animate-spin" /> : <PhoneIncoming size={15} />}{t('تسجيل النتيجة', 'Record the result')}</button>
        </div>}
      </>}
    </div>}
    {/* Send a project's message to the client who called back — before or after recording the result. */}
    {found?.client && <div className="mt-4">
      <SendProjectPanel key={done?.correction_id ?? pickedId ?? 'client'} clientId={found.client.id} taskId={done?.correction_id ?? pickedId ?? null} isAr={isAr} {...(projectApi ? { api: projectApi } : {})} />
    </div>}
  </Modal>;
}
