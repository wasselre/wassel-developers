/**
 * Property management → «إيجار»: there is no Ejar connection yet. Each step a person takes
 * on Ejar's own site is recorded here; an unknown outcome blocks a second submission until
 * someone records what Ejar shows (PM13), and a stale check is flagged (PM14). The matrix
 * says what Ejar supports, each answer with its source.
 */
import { useContext, useState } from 'react';
import { Plus } from 'lucide-react';
import { PmApiContext, requestKey, type Row } from '@/lib/propertyManagement/api';
import { CAPABILITY_STATUS, EJAR_OPERATION, EJAR_STATE, word } from '@/lib/propertyManagement/labels';
import { Empty, Heading, Loading, Pill, ReasonForm, Refusal, Section, text, useAct, useIsAr, usePmLoad, useT } from './parts';

export default function EjarPage() {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const { data, error, loading, reload } = usePmLoad((a) => a.ejar(), []);
  const leasing = usePmLoad((a) => a.leasing({}), []);
  const [starting, setStarting] = useState(false);
  const [lease, setLease] = useState('');
  const [operation, setOperation] = useState('register_contract');
  const [key] = useState(requestKey());
  const [mode, setMode] = useState<{ id: string; kind: 'unknown' | 'refused' | 'failed' | 'confirmed' } | null>(null);
  const [cap, setCap] = useState<Row | null>(null);
  const { busy, error: actError, act } = useAct();
  const can = (data?.can ?? {}) as Record<string, boolean>;
  return <section className="space-y-4" aria-label={t('إيجار', 'Ejar')}>
    <Heading eyebrow={t('إدارة الأملاك', 'PROPERTY MANAGEMENT')} title={t('إيجار', 'Ejar')}
      text={t('لا يوجد ربط مع إيجار بعد: سجّل هنا كل خطوة تتم على موقع إيجار.', 'There is no Ejar connection yet: record here each step taken on Ejar\'s site.')} onReload={() => void reload()} loading={loading}>
      {can.record && <button type="button" className="app-secondary" onClick={() => setStarting(!starting)}><Plus size={14} />{t('خطوة جديدة', 'New step')}</button>}
    </Heading>
    {starting && <form className="flex flex-wrap items-end gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3" onSubmit={(e) => { e.preventDefault();
      void act(() => api.ejarAction('start', { lease_id: lease, operation, request_key: key }), async () => { setStarting(false); await reload(); }); }}>
      <label className="grid gap-1 text-xs">{t('العقد', 'Lease')}<select className="form-input text-xs" value={lease} onChange={(e) => setLease(e.target.value)} required>
        <option value="">—</option>{leasing.data?.leases.map((l) => <option key={String(l.id)} value={String(l.id)}>{text(l.number)} · {text(l.unit)}</option>)}</select></label>
      <label className="grid gap-1 text-xs">{t('الخطوة', 'Step')}<select className="form-input text-xs" value={operation} onChange={(e) => setOperation(e.target.value)}>
        {Object.keys(EJAR_OPERATION).map((o) => <option key={o} value={o}>{word(EJAR_OPERATION, o, isAr)}</option>)}</select></label>
      <button type="submit" className="app-secondary" disabled={busy}>{t('بدء', 'Start')}</button>
    </form>}
    <Refusal text={error || actError} />
    {!data && !error && <Loading />}
    {data && <>
      <Section title={t('الخطوات', 'Steps')}>
        {((data.operations as Row[]) ?? []).length === 0 && <Empty text={t('لا خطوات مسجلة.', 'No steps recorded.')} />}
        <ul className="space-y-2 text-xs">{((data.operations as Row[]) ?? []).map((o) => { const st = o.status as Row; const m = mode?.id === o.id ? mode : null; return <li key={String(o.id)} className="space-y-1 rounded-lg border border-[#e3ccb855] p-2">
          <div className="flex flex-wrap items-center gap-2"><strong>{text(o.lease)}</strong> {text(o.unit)} · {word(EJAR_OPERATION, String(o.operation), isAr)}
            <Pill tone={o.state === 'confirmed' ? 'good' : o.state === 'unknown' || o.state === 'refused' || o.state === 'failed' ? 'bad' : 'warn'} text={word(EJAR_STATE, String(o.state), isAr)} />
            {st?.stale ? <Pill tone="warn" text={t('آخر فحص قديم', 'Last check is stale')} /> : null}
            {o.external_id ? <span>{text(o.external_id)}</span> : null}
          </div>
          {can.record && <div className="flex flex-wrap gap-2">
            {o.state === 'requested' && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.ejarAction('submitted', { id: o.id }), reload)}>{t('أُرسل في إيجار', 'Submitted on Ejar')}</button>}
            {['awaiting_parties', 'unknown'].includes(String(o.state)) && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.ejarAction('checked', { id: o.id }), reload)}>{t('فحصته الآن ولم يتغير', 'Checked now, no change')}</button>}
            {['requested', 'awaiting_parties'].includes(String(o.state)) && <button type="button" className="app-secondary" onClick={() => setMode({ id: String(o.id), kind: 'unknown' })}>{t('النتيجة غير معروفة', 'Outcome unknown')}</button>}
            {!['confirmed', 'refused', 'failed'].includes(String(o.state)) && <>
              <button type="button" className="app-secondary" onClick={() => setMode({ id: String(o.id), kind: 'confirmed' })}>{t('موثّق في إيجار', 'Confirmed on Ejar')}</button>
              <button type="button" className="app-secondary" onClick={() => setMode({ id: String(o.id), kind: 'refused' })}>{t('مرفوض', 'Refused')}</button>
            </>}
          </div>}
          {m && <ReasonForm label={m.kind === 'confirmed' ? t('رقم العقد كما يظهر في إيجار', 'The contract number as Ejar shows it') : t('ما الذي حدث أو ما يقوله إيجار', 'What happened, or what Ejar says')}
            action={t('حفظ', 'Save')} onClose={() => setMode(null)} onSubmit={async (v) => {
              if (m.kind === 'unknown') await api.ejarAction('unknown', { id: o.id, note: v });
              else if (m.kind === 'confirmed') await api.ejarAction('resolve', { id: o.id, outcome: 'confirmed', external_id: v });
              else await api.ejarAction('resolve', { id: o.id, outcome: m.kind, note: v });
              setMode(null); await reload();
            }} />}
        </li>; })}</ul>
      </Section>
      <Section title={t('ما يدعمه إيجار', 'What Ejar supports')}>
        <ul className="space-y-1 text-xs">{((data.capabilities as Row[]) ?? []).map((c) => <li key={String(c.operation)} className="flex flex-wrap items-center gap-2">
          {text(isAr ? c.label_ar : c.label_en)} <Pill tone={c.status === 'supported' ? 'good' : c.status === 'unsupported' ? 'bad' : 'warn'} text={word(CAPABILITY_STATUS, String(c.status), isAr)} />
          {c.source ? <span className="text-charcoal/60">{t('المصدر', 'Source')}: {text(c.source)}</span> : null}
          {can.settings && <button type="button" className="text-xs underline" onClick={() => setCap(c)}>{t('تحديث', 'Update')}</button>}
        </li>)}</ul>
        {cap && <CapabilityForm cap={cap} onDone={async () => { setCap(null); await reload(); }} />}
      </Section>
    </>}
  </section>;
}

function CapabilityForm({ cap, onDone }: { cap: Row; onDone: () => Promise<void> }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const [status, setStatus] = useState(String(cap.status));
  const [source, setSource] = useState(text(cap.source));
  const [note, setNote] = useState(text(cap.note));
  const { busy, error, act } = useAct();
  return <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault(); void act(() => api.ejarAction('capability_set', { operation: cap.operation, status, source, note }), onDone); }}>
    <select className="form-input text-xs" value={status} onChange={(e) => setStatus(e.target.value)}>{Object.keys(CAPABILITY_STATUS).map((s) => <option key={s} value={s}>{word(CAPABILITY_STATUS, s, isAr)}</option>)}</select>
    <input className="form-input text-xs" placeholder={t('المصدر (خطاب إيجار، الوثائق، مكالمة)', 'Source (Ejar\'s letter, documentation, a call)')} value={source} onChange={(e) => setSource(e.target.value)} />
    <input className="form-input text-xs" placeholder={t('ملاحظة', 'Note')} value={note} onChange={(e) => setNote(e.target.value)} />
    <button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button><Refusal text={error} />
  </form>;
}
