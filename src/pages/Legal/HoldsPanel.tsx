/**
 * Legal holds (handoff legal_hold to Finance): a hold on a supplier or an agreement, which
 * Finance does not approve payments against until it is lifted. Lifting sends a new version.
 * While Finance is switched off or not set up, a colleague of the person who placed it records
 * dated evidence of what Finance did outside the app.
 */
import { useContext, useMemo, useState } from 'react';
import { EVIDENCE_HINT_WORDS, HANDOFF_STATUS_WORDS, RECEIVER_OFF_WORDS } from '@/lib/handoffs/api';
import { LegalApiContext, requestKey, type Hold } from '@/lib/legal/api';
import { HOLD_STATE, OUTCOME, partyName, personName, riyadhDateTime, riyadhToday, word } from '@/lib/legal/labels';
import { Notice, PartySelect, Pill, Refusal, TextForm, UploadButton, useAct, useIsAr, useT } from './parts';

export function HoldList({ holds, onChanged }: { holds: Hold[]; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const [lifting, setLifting] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<string | null>(null);
  if (!holds.length) return <p className="text-xs text-charcoal/60">{t('لا توجد إيقافات.', 'No holds.')}</p>;
  return <ul className="grid gap-2">{holds.map((h) => <li key={h.id} className="min-w-0 rounded-lg border border-[#e3ccb866] p-2 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <Pill tone={h.state === 'on' ? 'bad' : 'quiet'} text={word(HOLD_STATE, h.state, isAr)} />
      <strong className="break-words">{h.party ? partyName(h.party, isAr) : ''}{h.agreement ? `${h.party ? ' · ' : ''}${h.agreement.number} ${h.agreement.title}` : ''}</strong>
    </div>
    <p className="mt-1 break-words">{t('السبب كما تقرؤه المالية', 'Reason, as Finance reads it')}: {h.state === 'lifted' ? h.lift_reason : h.reason}</p>
    <p className="text-[11px] text-charcoal/60">{personName(h.placed_by, isAr)} · {riyadhDateTime(h.placed_at, isAr)}
      {h.lifted_at ? ` · ${t('رُفع', 'lifted')} ${riyadhDateTime(h.lifted_at, isAr)}` : ''}</p>
    {h.handoff && <p className="text-[11px]">{t('لدى المالية', 'At Finance')}: {HANDOFF_STATUS_WORDS[h.handoff.status][isAr ? 0 : 1]}{h.handoff.outcome ? ` · ${word(OUTCOME, h.handoff.outcome, isAr)}` : ''}</p>}
    {h.handoff && !h.handoff.receiver_on && h.handoff.status !== 'answered' && <p className="text-[11px] text-amber-900">{RECEIVER_OFF_WORDS[isAr ? 0 : 1]}
      {!h.handoff.can.record_evidence && ` ${t('يسجّله زميل لديه صلاحية الإجازة غير من وضع الإيقاف.', 'A colleague who holds the clearing permission, not the person who placed the hold, records it.')}`}</p>}
    <div className="mt-1 flex flex-wrap gap-2">
      {h.can?.lift && <button type="button" className="app-secondary" onClick={() => setLifting(h.id)}>{t('رفع الإيقاف', 'Lift the hold')}</button>}
      {h.handoff?.can.record_evidence && <button type="button" className="app-secondary" onClick={() => setEvidence(h.id)}>{t('تسجيل ما تم لدى المالية', 'Record what Finance did')}</button>}
    </div>
    {lifting === h.id && <TextForm label={t('سبب الرفع (تقرؤه المالية)', 'Why it is lifted (Finance reads it)')} action={t('رفع', 'Lift')} onClose={() => setLifting(null)}
      onSubmit={(v) => api.liftHold(h.id, h.version, v).then(onChanged)} />}
    {evidence === h.id && h.handoff && <EvidenceForm handoffId={h.handoff.id} onDone={() => { setEvidence(null); onChanged(); }} onClose={() => setEvidence(null)} />}
  </li>)}</ul>;
}

function EvidenceForm({ handoffId, onDone, onClose }: { handoffId: string; onDone: () => void; onClose: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const [date, setDate] = useState(riyadhToday());
  const [note, setNote] = useState('');
  const [file, setFile] = useState<{ id: string; name: string } | null>(null);
  const { busy, error, act } = useAct();
  return <form className="mt-2 grid gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault(); void act(() => api.recordEvidence(handoffId, date, note, file?.id ?? null), onDone); }}>
    <label className="grid gap-1 text-xs">{t('التاريخ', 'Date')}<input type="date" max={riyadhToday()} className="form-input text-xs" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
    <label className="grid gap-1 text-xs">{t('ما اطّلعت عليه', 'What you saw')}<textarea className="form-input text-xs" rows={2} value={note} onChange={(e) => setNote(e.target.value)} required /></label>
    <div className="flex flex-wrap items-center gap-2"><UploadButton label={t('إرفاق إثبات', 'Attach evidence')} onUploaded={(f) => setFile(f)} />{file && <span className="break-all text-xs">{file.name}</span>}</div>
    <p className="text-[11px] text-charcoal/60">{EVIDENCE_HINT_WORDS[isAr ? 0 : 1]}</p>
    <div className="flex gap-2"><button type="submit" className="app-secondary" disabled={busy}>{t('تسجيل', 'Record')}</button><button type="button" className="app-secondary" onClick={onClose}>{t('تراجع', 'Back')}</button></div>
    <Refusal text={error} />
  </form>;
}

/** Places a hold on a supplier, or on an agreement and its other side; from a matter it remembers the matter. */
export function HoldForm({ agreementId, partyId, matterId, onDone, onClose }: { agreementId?: string | null; partyId?: string | null; matterId?: string | null; onDone: () => void; onClose: () => void }) {
  const t = useT();
  const api = useContext(LegalApiContext);
  const key = useMemo(() => requestKey('legal-hold'), []);
  const [party, setParty] = useState(partyId ?? '');
  const [reason, setReason] = useState('');
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault();
    void act(() => api.placeHold({ party_id: agreementId ? null : party || null, agreement_id: agreementId ?? null, matter_id: matterId ?? null, reason }, key), onDone); }}>
    {!agreementId && <PartySelect value={party} onChange={setParty} label={t('المورد', 'Supplier')} />}
    {agreementId && (partyId
      ? <p className="text-xs">{t('يقع الإيقاف على هذه الاتفاقية وطرفها الآخر في القائمة المشتركة.', 'The hold is on this agreement and its other side on the shared list.')}</p>
      : <Notice tone="warn">{t('لا طرف لهذه الاتفاقية من القائمة المشتركة؛ حدّده أولاً من «تعديل»، فالمالية توقف الدفعات لكل مورد.',
        'This agreement has no other side from the shared list; set it first under Edit, because Finance holds payments per supplier.')}</Notice>)}
    <label className="grid gap-1 text-xs">{t('السبب كما تقرؤه المالية (وقائع لا استشارة)', 'The reason, as Finance reads it (facts, not advice)')}
      <input className="form-input text-xs" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} required /></label>
    <Notice>{t('ترسَل للمالية، فلا تعتمد أي دفعة عليه حتى يُرفع الإيقاف. إن لم تكن المالية مجهّزة بعد، يسجّل زميل لديه صلاحية الإجازة ما فعلته المالية خارج التطبيق.',
      'It goes to Finance, which approves no payment against it until the hold is lifted. While Finance is not set up, a colleague who holds the clearing permission records what Finance did outside the app.')}</Notice>
    <div className="flex gap-2"><button type="submit" className="app-secondary" disabled={busy || (Boolean(agreementId) && !partyId) || (!agreementId && !party)}>{t('وضع الإيقاف', 'Place the hold')}</button>
      <button type="button" className="app-secondary" onClick={onClose}>{t('تراجع', 'Back')}</button></div>
    <Refusal text={error} />
  </form>;
}
