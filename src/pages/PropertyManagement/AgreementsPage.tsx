/**
 * Property management → «اتفاقيات الإدارة»: who the company manages units for, under
 * which terms (app_pm_agreements). Terms are dated rows: a fee change is new terms that
 * start today or later, so what was charged before stays as it was.
 *
 * An agreement can go to Legal for review, the exact version (pm_agreement_review,
 * pm.agreements.manage). Once sent, activating it waits for Legal's answer on that version and
 * follows it; while Legal is not set up, a colleague records Legal's answer as dated evidence, and
 * that colleague does not activate the agreement (owner decision D-2).
 */
import { useContext, useState } from 'react';
import { Plus } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { dayText, percent, sar } from '@/lib/commerce/format';
import { PmApiContext, type AgreementReview, type Row } from '@/lib/propertyManagement/api';
import { AGREEMENT_STATUS, FEE_BASIS, STATUS, word } from '@/lib/propertyManagement/labels';
import { Empty, HandoffList, Heading, Loading, Pill, ReasonForm, Refusal, Section, riyadhToday, text, useAct, useIsAr, usePmLoad, useT } from './parts';

export default function AgreementsPage() {
  const isAr = useIsAr();
  const t = useT();
  const [status, setStatus] = useState('');
  const { data, error, loading, reload } = usePmLoad((api) => api.agreements({ status }), [status]);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  return <section className="space-y-4" aria-label={t('اتفاقيات الإدارة', 'Agreements')}>
    <Heading eyebrow={t('إدارة الأملاك', 'PROPERTY MANAGEMENT')} title={t('اتفاقيات الإدارة', 'Management agreements')}
      text={t('لكل وحدة اتفاقية سارية واحدة، وشروطها مؤرخة.', 'Each unit has one active agreement at a time, with dated terms.')} onReload={() => void reload()} loading={loading}>
      {data?.can.manage && <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}><Plus size={14} />{t('اتفاقية', 'Agreement')}</button>}
    </Heading>
    {adding && <AgreementForm onDone={() => { setAdding(false); void reload(); }} />}
    <div className="app-toolbar"><select value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('الحالة', 'Status')}>
      <option value="">{t('كل الحالات', 'All statuses')}</option>{Object.keys(AGREEMENT_STATUS).map((s) => <option key={s} value={s}>{word(AGREEMENT_STATUS, s, isAr)}</option>)}
    </select></div>
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.agreements.length === 0 && <Empty text={t('لا توجد اتفاقيات.', 'No agreements.')} />}
    <ul className="grid gap-2">{data?.agreements.map((a) => <li key={String(a.id)} className="rounded-xl border border-[#e3ccb866] bg-white p-3">
      <button type="button" className="flex w-full flex-wrap items-center gap-3 text-start" onClick={() => setOpen(open === a.id ? null : String(a.id))}>
        <strong className="text-sm text-[#6B4226]">{text(a.number)}</strong>
        <span className="text-xs">{text((a.owner as Row).name)} · {String(a.units)} {t('وحدة', 'units')}</span>
        <span className="text-xs text-charcoal/60">{dayText(a.starts_on, isAr)} → {a.ends_on ? dayText(a.ends_on, isAr) : t('مفتوحة', 'open-ended')}</span>
        <Pill tone={a.status === 'active' ? 'good' : a.status === 'draft' ? 'info' : 'quiet'} text={word(AGREEMENT_STATUS, String(a.status), isAr)} />
        {Number(a.pending_terms) > 0 && <Pill tone="warn" text={t('شروط بانتظار الاعتماد', 'Terms waiting for approval')} />}
      </button>
      {open === a.id && <AgreementPanel id={String(a.id)} onChanged={() => void reload()} />}
    </li>)}</ul>
  </section>;
}

function TermsFields({ f, set }: { f: Record<string, string | boolean>; set: (k: string, v: string | boolean) => void }) {
  const t = useT();
  const isAr = useIsAr();
  return <>
    <label className="grid gap-1 text-xs">{t('طريقة الأتعاب', 'Fee basis')}<select className="form-input text-xs" value={String(f.fee_basis)} onChange={(e) => set('fee_basis', e.target.value)}>
      {Object.keys(FEE_BASIS).map((b) => <option key={b} value={b}>{word(FEE_BASIS, b, isAr)}</option>)}</select></label>
    {f.fee_basis === 'percent_of_collected' && <label className="grid gap-1 text-xs">{t('النسبة ٪', 'Percent')}<input className="form-input text-xs" inputMode="decimal" value={String(f.fee_percent)} onChange={(e) => set('fee_percent', e.target.value)} /></label>}
    {f.fee_basis === 'fixed_monthly' && <label className="grid gap-1 text-xs">{t('المبلغ الشهري', 'Monthly amount')}<input className="form-input text-xs" inputMode="decimal" value={String(f.fee_fixed)} onChange={(e) => set('fee_fixed', e.target.value)} /></label>}
    <label className="grid gap-1 text-xs">{t('ضريبة الأتعاب ٪ (يحددها المحاسب)', 'VAT on the fee % (the accountant sets it)')}<input className="form-input text-xs" inputMode="decimal" value={String(f.vat_percent)} onChange={(e) => set('vat_percent', e.target.value)} /></label>
    <label className="grid gap-1 text-xs">{t('حد اعتماد الصيانة للمكتب', 'Office repair limit')}<input className="form-input text-xs" inputMode="decimal" value={String(f.repair_limit)} onChange={(e) => set('repair_limit', e.target.value)} /></label>
    <label className="grid gap-1 text-xs">{t('مبلغ محتجز', 'Reserve kept back')}<input className="form-input text-xs" inputMode="decimal" value={String(f.reserve_amount)} onChange={(e) => set('reserve_amount', e.target.value)} /></label>
    {([['can_collect_rent', t('يحصّل المكتب الإيجار', 'The office collects rent')], ['can_sign_leases', t('يوقّع المكتب العقود', 'The office signs leases')],
      ['can_market', t('يسوّق المكتب الوحدات', 'The office markets the units')]] as const).map(([k, label]) =>
      <label key={k} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={Boolean(f[k])} onChange={(e) => set(k, e.target.checked)} />{label}</label>)}
  </>;
}

const blankTerms = () => ({ fee_basis: 'percent_of_collected', fee_percent: '', fee_fixed: '', vat_percent: '', repair_limit: '0', reserve_amount: '0', can_collect_rent: true, can_sign_leases: true, can_market: true });

function AgreementForm({ onDone }: { onDone: () => void }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [f, setF] = useState<Record<string, string>>({ number: '', starts_on: riyadhToday(), ends_on: '', notes: '' });
  const [terms, setTerms] = useState<Record<string, string | boolean>>(blankTerms());
  const [owner, setOwner] = useState('');
  const [oq, setOq] = useState('');
  const owners = usePmLoad((a) => (oq.length >= 2 ? a.parties({ q: oq }) : Promise.resolve({ total: 0, parties: [], can: {} })), [oq]);
  const units = usePmLoad((a) => a.portfolio({}), []);
  const [picked, setPicked] = useState<string[]>([]);
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault();
    void act(() => api.agreementAction('save', { ...f, ends_on: f.ends_on || null, owner_party_id: owner, units: picked, terms }), onDone); }}>
    <label className="grid gap-1 text-xs">{t('رقم الاتفاقية', 'Agreement number')}<input className="form-input text-xs" value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs">{t('تبدأ', 'Starts')}<input type="date" className="form-input text-xs" value={f.starts_on} onChange={(e) => setF({ ...f, starts_on: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs">{t('تنتهي (اختياري)', 'Ends (optional)')}<input type="date" className="form-input text-xs" value={f.ends_on} onChange={(e) => setF({ ...f, ends_on: e.target.value })} /></label>
    <label className="grid gap-1 text-xs">{t('ابحث عن المالك', 'Find the owner')}<input className="form-input text-xs" value={oq} onChange={(e) => setOq(e.target.value)} /></label>
    <label className="grid gap-1 text-xs sm:col-span-2">{t('المالك الذي يوقّع', 'The owner who signs')}<select className="form-input text-xs" value={owner} onChange={(e) => setOwner(e.target.value)} required>
      <option value="">—</option>{owners.data?.parties.map((p) => <option key={String(p.id)} value={String(p.id)}>{text(p.name)}</option>)}</select></label>
    <fieldset className="sm:col-span-3"><legend className="text-xs">{t('الوحدات المشمولة', 'Units covered')}</legend>
      <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">{units.data?.units.map((u) => <label key={u.id} className="flex items-center gap-1 text-xs">
        <input type="checkbox" checked={picked.includes(u.id)} onChange={(e) => setPicked((x) => (e.target.checked ? [...x, u.id] : x.filter((y) => y !== u.id)))} />{u.label}</label>)}</div>
    </fieldset>
    <TermsFields f={terms} set={(k, v) => setTerms((x) => ({ ...x, [k]: v }))} />
    <div className="sm:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ المسودة', 'Save the draft')}</button><Refusal text={error} /></div>
  </form>;
}

function AgreementPanel({ id, onChanged }: { id: string; onChanged: () => void }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const { data: a, error, reload: reloadAgreement } = usePmLoad((x) => x.agreement(id), [id]);
  const review = usePmLoad((x) => x.agreementReview(id), [id]);
  const reload = async () => { await Promise.all([reloadAgreement(), review.reload()]); };
  const me = useAppStore((s) => s.currentUserId);
  const [mode, setMode] = useState<'terms' | 'end' | 'cancel' | null>(null);
  const [reject, setReject] = useState<string | null>(null);
  const [terms, setTerms] = useState<Record<string, string | boolean>>({ ...blankTerms(), effective_from: riyadhToday() });
  const { busy, error: actError, act } = useAct();
  const done = async () => { setMode(null); setReject(null); await reload(); onChanged(); };
  if (error) return <Refusal text={error} />;
  if (!a) return <Loading />;
  const can = a.can as Record<string, boolean>;
  // What Legal's review still asks before this draft is activated (the database refuses the same).
  const legalBlock = a.status === 'draft' && review.data ? legalHold(review.data, me, t) : '';
  return <div className="mt-3 space-y-3 border-t border-[#e3ccb866] pt-3 text-sm">
    <Section title={t('الوحدات', 'Units')}>
      <ul className="text-xs">{(a.units as Row[]).map((u) => <li key={String(u.id)}>{text(u.label)} · {(u.owners as Row[]).map((o) => `${text(o.name)} ${String(o.share)}%`).join(isAr ? '، ' : ', ')}</li>)}</ul>
    </Section>
    <Section title={t('الشروط', 'Terms')} actions={can.manage && ['draft', 'active'].includes(String(a.status)) && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'terms' ? null : 'terms')}><Plus size={13} />{t('شروط جديدة', 'New terms')}</button>}>
      <ul className="space-y-1 text-xs">{(a.terms as Row[]).map((tm) => <li key={String(tm.id)} className="flex flex-wrap items-center gap-2">
        <strong>{dayText(tm.effective_from, isAr)}</strong> · {word(FEE_BASIS, String(tm.fee_basis), isAr)}
        {tm.fee_percent !== null && tm.fee_percent !== undefined ? ` ${percent(tm.fee_percent, isAr)}` : ''}{tm.fee_fixed ? ` ${sar(tm.fee_fixed, isAr)}` : ''}
        · {t('ضريبة', 'VAT')} {tm.vat_percent === null ? t('غير محددة', 'not set') : percent(tm.vat_percent, isAr)} · {t('حد الصيانة', 'Repair limit')} {sar(tm.repair_limit, isAr)}
        <Pill tone={tm.status === 'approved' ? 'good' : tm.status === 'draft' ? 'warn' : 'quiet'} text={word(STATUS, String(tm.status), isAr)} />
        {tm.status === 'draft' && can.approve && <>
          <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.agreementAction('terms_approve', { id, terms_id: tm.id }), done)}>{t('اعتماد', 'Approve')}</button>
          <button type="button" className="app-secondary" onClick={() => setReject(String(tm.id))}>{t('رفض', 'Reject')}</button>
        </>}
      </li>)}</ul>
      {reject && <ReasonForm label={t('سبب الرفض', 'Why are these terms rejected?')} action={t('رفض', 'Reject')} onClose={() => setReject(null)}
        onSubmit={async (reason) => { await api.agreementAction('terms_reject', { id, terms_id: reject, reason }); await done(); }} />}
      {mode === 'terms' && <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void act(() => api.agreementAction('terms_add', { id, ...terms }), done); }}>
        <label className="grid gap-1 text-xs">{t('تبدأ من', 'Starting')}<input type="date" className="form-input text-xs" value={String(terms.effective_from)} onChange={(e) => setTerms({ ...terms, effective_from: e.target.value })} /></label>
        <TermsFields f={terms} set={(k, v) => setTerms((x) => ({ ...x, [k]: v }))} />
        <div className="sm:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ الشروط', 'Save the terms')}</button></div>
      </form>}
    </Section>
    {review.data && <LegalReviewSection id={id} status={String(a.status)} review={review.data} onChanged={done} />}
    <Refusal text={review.error} />
    <div className="flex flex-wrap items-center gap-2">
      {a.status === 'draft' && can.approve && <button type="button" className="app-secondary disabled:cursor-not-allowed disabled:opacity-50" disabled={busy || Boolean(legalBlock)}
        onClick={() => void act(() => api.agreementAction('activate', { id }), done)}>{t('تفعيل الاتفاقية', 'Activate')}</button>}
      {a.status === 'draft' && can.approve && legalBlock && <p className="text-xs text-charcoal/70">{legalBlock}</p>}
      {a.status === 'active' && can.approve && <button type="button" className="app-secondary" onClick={() => setMode('end')}>{t('إنهاء', 'End')}</button>}
      {a.status === 'draft' && can.manage && <button type="button" className="app-secondary" onClick={() => setMode('cancel')}>{t('إلغاء المسودة', 'Cancel the draft')}</button>}
    </div>
    {(mode === 'end' || mode === 'cancel') && <ReasonForm label={mode === 'end' ? t('سبب الإنهاء (تُسحب الوحدات من التسويق)', 'Why does it end? (units come off the market)') : t('سبب الإلغاء', 'Why cancel it?')}
      action={t('تأكيد', 'Confirm')} onClose={() => setMode(null)} onSubmit={async (reason) => { await api.agreementAction(mode, { id, reason }); await done(); }} />}
    <Refusal text={actError} />
  </div>;
}

/** The newest review that still counts: waiting, taken on or answered. */
function liveReview(r: AgreementReview) {
  return r.handoffs.find((h) => ['open', 'accepted', 'answered'].includes(h.status)) ?? null;
}

/** Why activation waits, in words; empty when Legal's review lets it through (or none was asked). */
function legalHold(r: AgreementReview, me: string | null | undefined, t: (ar: string, en: string) => string): string {
  const h = liveReview(r);
  if (!h) return '';
  if (h.status !== 'answered') return t('التفعيل ينتظر رد الشؤون القانونية.', 'Activation waits for Legal\'s answer.');
  if (h.source_version < r.version) return t('تغيّرت الاتفاقية بعد أن راجعتها الشؤون القانونية؛ أرسلها لها من جديد قبل التفعيل.', 'The agreement changed after Legal saw it; send it to Legal again before activating.');
  if (h.outcome === 'changes_required') return t('طلبت الشؤون القانونية تعديلات؛ عدّل الاتفاقية وأرسلها من جديد.', 'Legal asked for changes; change the agreement and send it again.');
  if (h.answered_mode === 'manual' && me && h.evidence_by?.id === me) return t('سجّلتَ ردّ الشؤون القانونية بنفسك، فيفعّل الاتفاقية شخص آخر.', 'You recorded Legal\'s answer, so someone else activates the agreement.');
  return '';
}

function LegalReviewSection({ id, status, review, onChanged }: { id: string; status: string; review: AgreementReview; onChanged: () => Promise<void> }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const { busy, error, act } = useAct();
  const h = liveReview(review);
  const current = h && h.source_version >= review.version;
  // Sending again is offered only when there is nothing current to wait for.
  const canSend = review.can.send && ['draft', 'active'].includes(status) && !(h && current && h.status !== 'answered')
    && !(h && current && h.status === 'answered' && h.outcome !== 'changes_required');
  return <Section title={t('مراجعة الشؤون القانونية', 'Legal review')} actions={canSend && <button type="button" className="app-secondary" disabled={busy}
    onClick={() => void act(() => api.agreementReviewAction('send', { id }), onChanged)}>{h ? t('إرسال هذه النسخة إلى الشؤون القانونية', 'Send this version to Legal') : t('إرسال إلى الشؤون القانونية', 'Send to Legal')}</button>}>
    {review.handoffs.length === 0 && <p className="text-xs text-charcoal/70">{t('لم تُرسل إلى الشؤون القانونية. إن أُرسلت، لا تُفعّل إلا بعد ردها على النسخة نفسها.',
      'Not sent to Legal. Once sent, it is activated only after Legal answers on that same version.')}</p>}
    <HandoffList handoffs={review.handoffs} receiverOn={review.receiver_on} showVersion onChanged={onChanged}
      onWithdraw={review.can.send ? (x, reason) => api.agreementReviewAction('withdraw', { id, handoff_id: x.id, reason }) : undefined} />
    <p className="text-xs text-charcoal/60">{t('النسخة الحالية', 'Current version')}: {review.version}</p>
    <Refusal text={error} />
  </Section>;
}
