/**
 * The two decisions a person makes on a commission (docs/sales/brokers-and-collections.md;
 * migration 20261103400200): reviewing its basis before it can be approved, and deciding on a
 * paid commission whose deal was cancelled. The database keeps what the reviewer saw and who
 * decided; these sheets only show the evidence and ask.
 *
 * Money input stays a plain number box (the standard MoneyField has an open issue); amounts are shown with format.ts.
 */
import { useContext, useState } from 'react';
import { number } from '@/components/ui/standard/format';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { LoadingShapes } from '@/components/ui/standard/States';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { RECOVERY_OUTCOME_LABEL, ReviewApiContext, type RecoveryOutcome } from '@/lib/commerce/brokerPortal';
import { Facts, FailureInView, Note, Num, dayLabel, moneyText, nextFailure, percentText, readDecimal, refusalText, useLoad, useWords, type Failure } from './brokersStandard';

export function BasisSheet({ commissionId, title, onDone, onClose }: { commissionId: string; title: string; onDone: () => void; onClose: () => void }) {
  const { lang, isAr, t } = useWords();
  const api = useContext(ReviewApiContext);
  const form = useStandardForm();
  const [value, setValue] = useState<string | null>(null);
  const [pct, setPct] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const { data: basis, failure: loadFailure, reload } = useLoad(() => api.commissionBasis(commissionId), [api, commissionId]);
  // The deal value is shown with thousands separators; readDecimal takes them out again.
  const valueText = value ?? (basis ? number(Number(basis.deal_value)) : '');
  const pctText = pct ?? (basis ? String(Number(basis.percent)) : '');
  const valueRead = readDecimal(valueText, { min: 0, decimals: 2, isAr });
  const pctRead = readDecimal(pctText, { min: 0, max: 100, decimals: 3, isAr });
  const corrected = !!basis && (Number(valueRead.value) !== Number(basis.deal_value) || Number(pctRead.value) !== Number(basis.percent));
  const flagged = !!basis && (basis.registered_after_reservation_request || basis.other_brokers_now.length > 0);
  // Wave 2 lesson 5: the computed commission is rounded to the halala, never 29.849999.
  const amount = !valueRead.error && !pctRead.error && valueRead.value && pctRead.value ? Math.round(Number(valueRead.value) * Number(pctRead.value)) / 100 : null;
  const submit = async () => {
    if (!basis || busy || !form.check()) return;
    setBusy(true);
    try {
      await api.commissionReview('basis_confirm', commissionId, corrected ? { deal_value: valueRead.value, percent: pctRead.value, reason } : { reason });
      setFailure(null);
      onDone();
    } catch (error) {
      setFailure((c) => nextFailure(c, `${refusalText(error, isAr)} ${t('ما كتبته ما زال هنا.', 'What you wrote is still here.')}`));
    } finally { setBusy(false); }
  };
  return (
    <Overlay open onClose={() => { if (!busy) onClose(); }} title={`${t('مراجعة أساس العمولة', 'Review the commission’s basis')} · ${title}`} closeBlocked={busy}
      phonePresentation="full-screen"
      primary={basis ? { label: corrected ? t('اعتماد الأساس المصحح', 'Confirm the corrected basis') : t('تأكيد الأساس', 'Confirm the basis'), busy, onClick: () => submit() } : undefined}
      secondary={{ label: t('تراجع', 'Back'), onClick: () => { if (!busy) onClose(); } }}>
      {!basis
        ? (loadFailure
          ? <FailureBanner message={loadFailure.message} attempt={loadFailure.attempt} placement="in-place" onRetry={() => reload()} />
          : <LoadingShapes variant="record-body" label={t('جارٍ تحميل الأدلة…', 'Loading the evidence…')} />)
        : <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void submit(); }}>
          {failure && <FailureInView failure={failure} onClose={() => setFailure(null)} />}
          <Facts label={t('أدلة العمولة', 'The commission’s evidence')} items={[
            { label: t('الوسيط', 'Broker'), value: [basis.broker.name, basis.broker.company].filter(Boolean).join(' · ') },
            { label: t('التسجيل', 'Registration'), value: <Num>{`${dayLabel(basis.registration.registered_at, lang)} – ${dayLabel(basis.registration.expires_at, lang)}`}</Num> },
            { label: t('مصدر التسجيل', 'Registration came from'), value: basis.registration.request_id ? t('طلب راجعه شخص', 'A request a person reviewed') : t('أدخله موظف', 'Entered by staff') },
            { label: t('الحجز', 'Reservation'), value: <Num>{`${basis.reservation.number ?? '—'} · ${dayLabel(basis.reservation.created_at, lang)}`}</Num> },
            { label: t('توقيع العميل', 'Client signed'), value: <Num>{basis.reservation.signed_at ? dayLabel(basis.reservation.signed_at, lang) : t('غير مسجّل', 'Not recorded')}</Num> },
            { label: t('السعر المتفق عليه', 'Agreed price'), value: <Num>{moneyText(basis.reservation.agreed_price, lang)}</Num> },
            { label: t('النسبة ومصدرها', 'Percent and where it comes from'), value: <Num>{`${percentText(basis.percent)} · ${basis.percent_source === 'broker' ? t('نسبة الوسيط', 'the broker’s own') : t('الإعداد الافتراضي', 'the workspace default')}`}</Num> },
            { label: t('العمولة الآن', 'Commission now'), value: <Num>{moneyText(basis.amount, lang)}</Num> },
          ]} />
          {basis.registered_after_reservation_request && <Note tone="warn">{t('سُجّل العميل لهذا الوسيط بعد طلب الحجز.', 'The client was registered for this broker after the reservation was requested.')}</Note>}
          {basis.other_brokers_now.length > 0 && <Note tone="warn"><Num>{basis.other_brokers_now.length === 1 ? t('للعميل تسجيل سارٍ لدى وسيط آخر.', 'The client has a live registration with another broker.')
            : t(`للعميل تسجيلات سارية لدى ${basis.other_brokers_now.length} وسطاء آخرين.`, `The client has live registrations with ${basis.other_brokers_now.length} other brokers.`)}</Num></Note>}
          <TextField label={t('قيمة الصفقة (ريال)', 'Deal value (SAR)')} inputMode="decimal" dir="ltr" value={valueText} required onChange={setValue} validate={() => valueRead.error} />
          <TextField label={t('النسبة (%)', 'Percent (%)')} inputMode="decimal" dir="ltr" value={pctText} required onChange={setPct} validate={() => pctRead.error} />
          <p className="brokers-sheet__consequence" role="status"><Num>{`${t('العمولة بعد المراجعة', 'Commission after review')}: ${amount === null ? '—' : moneyText(amount, lang)}`}</Num></p>
          <TextField label={corrected || flagged ? t('السبب (مطلوب)', 'Reason (required)') : t('ملاحظة (اختيارية)', 'Note (optional)')} value={reason} maxLength={500}
            required={corrected || flagged} onChange={setReason} dir="auto"
            validate={(v) => ((corrected || flagged) && !v.trim() ? t('اكتب السبب؛ يُحفظ مع المراجعة.', 'Write the reason; it is kept with the review.') : undefined)} />
          {corrected && <Note>{t('تبقى القيمة والنسبة الأصليتان محفوظتين في السجل.', 'The original value and percent stay on record.')}</Note>}
        </StandardForm>}
    </Overlay>
  );
}

export function RecoverySheet({ commissionId, title, onDone, onClose }: { commissionId: string; title: string; onDone: () => void; onClose: () => void }) {
  const { isAr, t } = useWords();
  const api = useContext(ReviewApiContext);
  const form = useStandardForm();
  const [outcome, setOutcome] = useState<RecoveryOutcome | ''>('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const submit = async () => {
    if (!outcome || busy || !form.check()) return;
    setBusy(true);
    try { await api.commissionReview('recovery_decide', commissionId, { outcome, reason }); setFailure(null); onDone(); }
    catch (error) { setFailure((c) => nextFailure(c, refusalText(error, isAr))); }
    finally { setBusy(false); }
  };
  return (
    <Overlay open onClose={() => { if (!busy) onClose(); }} title={`${t('قرار العمولة المصروفة', 'Decision on the paid commission')} · ${title}`} closeBlocked={busy}
      primary={{ label: t('تسجيل القرار', 'Record the decision'), busy, disabledReason: outcome ? undefined : t('اختر ماذا يحدث للمبلغ.', 'Choose what happens to the money.'), onClick: () => submit() }}
      secondary={{ label: t('تراجع', 'Back'), onClick: () => { if (!busy) onClose(); } }}>
      <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void submit(); }}>
        {failure && <FailureInView failure={failure} onClose={() => setFailure(null)} />}
        <div className="brokers-choice">
          <span className="brokers-choice__label" aria-hidden="true">{t('ماذا يحدث للمبلغ المصروف؟', 'What happens to the money paid?')}</span>
          <ChoiceButtons label={t('ماذا يحدث للمبلغ المصروف؟', 'What happens to the money paid?')} value={outcome} onChange={(v) => setOutcome(v as RecoveryOutcome)}
            options={(Object.keys(RECOVERY_OUTCOME_LABEL) as RecoveryOutcome[]).map((o) => ({ value: o, label: RECOVERY_OUTCOME_LABEL[o][isAr ? 0 : 1] }))} />
        </div>
        <TextField label={t('السبب', 'Reason')} value={reason} maxLength={500} required onChange={setReason} dir="auto"
          validate={(v) => (v.trim() ? undefined : t('اكتب السبب؛ يُحفظ مع القرار.', 'Write the reason; it is kept with the decision.'))} />
      </StandardForm>
    </Overlay>
  );
}
