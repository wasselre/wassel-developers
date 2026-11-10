/**
 * Procurement → «الطلبات»: a site team raises what it needs and follows it; someone else approves
 * the need; company-paid repairs from Property management are taken on here (one request per
 * repair) and Property management hears when it is ordered and received.
 */
import { useContext, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { ProcApiContext, procRequestKey, type ProcRequest, type Row } from '@/lib/procurement/api';
import { OUTCOME, ORIGIN, REQUEST_STAGE, personName, word } from '@/lib/procurement/labels';
import { Day, Empty, Files, Heading, HistoryButton, Loading, Note, OffBanner, Pill, ReasonForm, Refusal, Section, asciiNumber, riyadhToday, text, useAct, useIsAr, useProcLoad, useT } from './parts';

const STAGE_TONE: Record<string, 'good' | 'warn' | 'bad' | 'info' | 'quiet'> = {
  draft: 'quiet', submitted: 'warn', approved: 'info', packaged: 'info', ordered: 'info', received: 'good', rejected: 'bad', cancelled: 'quiet',
};

export default function RequestsPage() {
  const t = useT();
  const isAr = useIsAr();
  const [mine, setMine] = useState(false);
  const [closed, setClosed] = useState(false);
  const [search, setSearch] = useState('');
  const { data, error, loading, reload } = useProcLoad((api) => api.requests({ mine, closed, search }), [mine, closed, search]);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  return <section className="space-y-4" aria-label={t('الطلبات', 'Requests')}>
    <Heading title={t('طلبات الشراء', 'Purchase requests')} text={t('يعتمد الاحتياجَ شخصٌ غير من رفعه.', 'Someone other than its requester approves the need.')} onReload={() => void reload()} loading={loading}>
      {data?.can.create && <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}><Plus size={14} />{t('طلب جديد', 'New request')}</button>}
    </Heading>
    <OffBanner on={data?.can.on} />
    {adding && <RequestForm onDone={async () => { setAdding(false); await reload(); }} onClose={() => setAdding(false)} />}
    {data && data.incoming.length > 0 && <Incoming items={data.incoming} canTake={data.can.take_repairs} onChanged={() => void reload()} />}
    <div className="flex flex-wrap items-center gap-3 text-xs">
      <input className="form-input min-w-[180px] flex-1 text-xs" placeholder={t('بحث برقم الطلب أو عنوانه أو رمز التكلفة', 'Search by number, title or cost code')} value={search} onChange={(e) => setSearch(e.target.value)} />
      <label className="flex items-center gap-1"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />{t('طلباتي فقط', 'Mine only')}</label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} />{t('عرض الملغى والمرفوض', 'Show cancelled and rejected')}</label>
    </div>
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.requests.length === 0 && <Empty text={t('لا توجد طلبات.', 'No requests.')} />}
    <ul className="grid grid-cols-1 gap-2">{(data?.requests ?? []).map((r) => <li key={r.id} className="min-w-0 rounded-xl border border-[#e3ccb866] bg-white p-3 text-sm">
      <button type="button" className="flex w-full flex-wrap items-center gap-2 text-start" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
        <strong className="text-[#6B4226]">{r.number}</strong><span className="min-w-0 break-words">{r.title}</span>
        <Pill tone={STAGE_TONE[r.stage] ?? 'quiet'} text={word(REQUEST_STAGE, r.stage, isAr)} />
        {r.origin === 'repair' && <Pill tone="info" text={word(ORIGIN, r.origin, isAr)} />}
        {r.repair?.pending_update && <Pill tone="warn" text={t('تحديث لإدارة الأملاك ينتظر', 'Update to Property management waiting')} />}
        <span className="text-xs text-charcoal/60">{r.project?.name ?? '—'} · {r.cost_code ?? t('بلا رمز تكلفة', 'no cost code')}{r.need_by ? <> · {t('مطلوب قبل', 'need by')} <Day value={r.need_by} /></> : null}</span>
      </button>
      {open === r.id && <RequestPanel id={r.id} onChanged={() => void reload()} />}
    </li>)}</ul>
  </section>;
}

function Incoming({ items, canTake, onChanged }: { items: Row[]; canTake: boolean; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const [refusing, setRefusing] = useState<string | null>(null);
  const [result, setResult] = useState('');
  const { busy, error, act } = useAct();
  return <Section title={t('صيانة على حساب الشركة من إدارة الأملاك', 'Company-paid repairs from Property management')}>
    <Note>{t('تشتري المشتريات أعمال الصيانة التي تتحملها الشركة فقط؛ ما يتحمله المالك أو المستأجر يُرفض تلقائياً.', 'Procurement buys only repairs the company pays for; one paid by the owner or tenant is refused automatically.')}</Note>
    <ul className="space-y-2 text-sm">{items.map((h) => {
      const p = (h.payload ?? {}) as Row;
      return <li key={String(h.id)} className="rounded-lg bg-[#f7f2ec] p-2">
        <p className="break-words font-semibold">{text(p.scope)}</p>
        <p className="text-xs text-charcoal/70">{t('أرسلها', 'Sent by')} {personName(h.opened_by as never, isAr)}{p.need_by ? <> · {t('مطلوب قبل', 'need by')} <Day value={text(p.need_by)} /></> : null}</p>
        {canTake && (h.can as { answer?: boolean } | undefined)?.answer && <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(async () => {
            const res = await api.requestAction('take_repair', { handoff_id: h.id });
            setResult(res.refused ? t('رُفضت: الصيانة ليست على حساب الشركة أو قيد الشراء.', 'Refused: the repair is not company-paid, or is already being bought.') : t('أُنشئ طلب شراء.', 'A request was created.'));
          }, onChanged)}>{t('استلام وإنشاء طلب', 'Take on as a request')}</button>
          <button type="button" className="app-secondary" onClick={() => setRefusing(String(h.id))}>{t('رفض', 'Refuse')}</button>
        </div>}
        {canTake && !(h.can as { answer?: boolean } | undefined)?.answer && <p className="mt-1 text-xs text-charcoal/70">{(h as { receiver_on?: boolean }).receiver_on === false
          ? t('المشتريات متوقفة، فلا تُستلم الآن.', 'Procurement is off, so it cannot be taken on now.')
          : t('أرسلتَ هذه الصيانة من إدارة الأملاك، فيستلمها زميل آخر.', 'You sent this repair from Property management, so a colleague takes it on.')}</p>}
        {refusing === h.id && <ReasonForm label={t('سبب الرفض (يصل لإدارة الأملاك)', 'Why it is refused (Property management sees this)')} action={t('رفض', 'Refuse')} onClose={() => setRefusing(null)}
          onSubmit={async (reason) => { await api.requestAction('refuse_repair', { handoff_id: h.id, reason }); setRefusing(null); onChanged(); }} />}
      </li>;
    })}</ul>
    {result && <p className="text-xs">{result}</p>}
    <Refusal text={error} />
  </Section>;
}

interface LineDraft { description: string; qty: string; unit: string; notes: string }

function RequestForm({ existing, onDone, onClose }: { existing?: ProcRequest; onDone: () => Promise<void>; onClose: () => void }) {
  const t = useT();
  const api = useContext(ProcApiContext);
  const projects = useProcLoad((a) => a.projects(''), []);
  const key = useMemo(() => procRequestKey(), []);
  const [f, setF] = useState({ title: existing?.title ?? '', project_id: existing?.project?.id ?? '', building: existing?.building ?? '', cost_code: existing?.cost_code ?? '',
    need_by: existing?.need_by ?? '', notes: existing?.notes ?? '' });
  const [lines, setLines] = useState<LineDraft[]>(existing?.lines.map((l) => ({ description: l.description, qty: l.qty, unit: l.unit, notes: l.notes ?? '' })) ?? [{ description: '', qty: '', unit: '', notes: '' }]);
  const { busy, error, act } = useAct();
  const setLine = (i: number, patch: Partial<LineDraft>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-3" onSubmit={(e) => {
    e.preventDefault();
    void act(() => api.requestAction('save', { ...(existing ? { id: existing.id, version: existing.version } : { request_key: key }), ...f,
      lines: lines.map((l) => ({ ...l, qty: asciiNumber(l.qty) })) }), onDone);
  }}>
    <label className="grid gap-1 text-xs sm:col-span-3">{t('ما المطلوب', 'What is needed')}<input className="form-input text-xs" value={f.title} maxLength={160} onChange={(e) => setF({ ...f, title: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs">{t('المشروع', 'Project')}<select className="form-input text-xs" value={f.project_id} onChange={(e) => setF({ ...f, project_id: e.target.value })}>
      <option value="">—</option>{(projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name ?? p.id}</option>)}</select></label>
    <label className="grid gap-1 text-xs">{t('المبنى', 'Building')}<input className="form-input text-xs" value={f.building} maxLength={80} onChange={(e) => setF({ ...f, building: e.target.value })} /></label>
    <label className="grid gap-1 text-xs">{t('رمز التكلفة', 'Cost code')}<input className="form-input text-xs" dir="ltr" value={f.cost_code} maxLength={40} onChange={(e) => setF({ ...f, cost_code: e.target.value })} /></label>
    <label className="grid gap-1 text-xs">{t('مطلوب قبل', 'Need by')}<input type="date" className="form-input text-xs" min={riyadhToday()} value={f.need_by} onChange={(e) => setF({ ...f, need_by: e.target.value })} /></label>
    <label className="grid gap-1 text-xs sm:col-span-2">{t('ملاحظات', 'Notes')}<input className="form-input text-xs" value={f.notes} maxLength={2000} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
    <fieldset className="space-y-2 sm:col-span-3">
      <legend className="text-xs font-semibold">{t('البنود', 'Lines')}</legend>
      {lines.map((l, i) => <div key={i} className="grid grid-cols-[1fr_5rem_5rem_auto] items-end gap-2 max-sm:grid-cols-2">
        <label className="grid gap-1 text-xs max-sm:col-span-2">{t('الوصف', 'Description')}<input className="form-input text-xs" value={l.description} maxLength={300} onChange={(e) => setLine(i, { description: e.target.value })} required /></label>
        <label className="grid gap-1 text-xs">{t('الكمية', 'Qty')}<input className="form-input text-xs" inputMode="decimal" dir="ltr" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} required /></label>
        <label className="grid gap-1 text-xs">{t('الوحدة', 'Unit')}<input className="form-input text-xs" value={l.unit} maxLength={20} onChange={(e) => setLine(i, { unit: e.target.value })} required /></label>
        <button type="button" className="app-secondary" aria-label={t('حذف البند', 'Remove line')} disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={13} /></button>
      </div>)}
      <button type="button" className="app-secondary" onClick={() => setLines([...lines, { description: '', qty: '', unit: '', notes: '' }])}><Plus size={13} />{t('بند', 'Line')}</button>
    </fieldset>
    <div className="flex flex-wrap gap-2 sm:col-span-3">
      <button type="submit" className="app-secondary" disabled={busy}>{existing ? t('حفظ التعديل', 'Save changes') : t('حفظ كمسودة', 'Save as draft')}</button>
      <button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button>
    </div>
    <div className="sm:col-span-3"><Refusal text={error} /></div>
  </form>;
}

function CostForm({ r, onDone }: { r: ProcRequest; onDone: () => Promise<void> }) {
  const t = useT();
  const api = useContext(ProcApiContext);
  const projects = useProcLoad((a) => a.projects(''), []);
  const [f, setF] = useState({ project_id: r.project?.id ?? '', building: r.building ?? '', cost_code: r.cost_code ?? '' });
  const { busy, error, act } = useAct();
  return <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault(); void act(() => api.requestAction('save', { id: r.id, version: r.version, ...f }), onDone); }}>
    <label className="grid gap-1 text-xs">{t('المشروع', 'Project')}<select className="form-input text-xs" value={f.project_id} onChange={(e) => setF({ ...f, project_id: e.target.value })}>
      <option value="">—</option>{(projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name ?? p.id}</option>)}</select></label>
    <label className="grid gap-1 text-xs">{t('المبنى', 'Building')}<input className="form-input text-xs" value={f.building} onChange={(e) => setF({ ...f, building: e.target.value })} /></label>
    <label className="grid gap-1 text-xs">{t('رمز التكلفة', 'Cost code')}<input className="form-input text-xs" dir="ltr" value={f.cost_code} onChange={(e) => setF({ ...f, cost_code: e.target.value })} /></label>
    <button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button>
    <Refusal text={error} />
  </form>;
}

function RequestPanel({ id, onChanged }: { id: string; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const { data: r, error, reload } = useProcLoad((a) => a.request(id), [id]);
  const [mode, setMode] = useState<'edit' | 'cost' | 'reject' | 'cancel' | null>(null);
  const { busy, error: actError, act } = useAct();
  const done = async () => { setMode(null); await reload(); onChanged(); };
  if (error) return <Refusal text={error} />;
  if (!r) return <Loading />;
  const can = r.can!;
  return <div className="mt-3 space-y-3 border-t border-[#e3ccb866] pt-3 text-sm">
    <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
      <div><dt className="text-charcoal/60">{t('صاحب الاحتياج', 'Requested by')}</dt><dd>{personName(r.requested_by, isAr)}</dd></div>
      <div><dt className="text-charcoal/60">{t('المبنى أو الوحدة', 'Building or unit')}</dt><dd>{[r.building, r.unit_label].filter(Boolean).join(' · ') || '—'}</dd></div>
      <div><dt className="text-charcoal/60">{t('الاعتماد', 'Approval')}</dt><dd>{r.approved_by ? <>{personName(r.approved_by, isAr)}{r.approval_mode === 'property' ? ` (${t('اعتمدته إدارة الأملاك', 'approved in Property management')})` : ''}</> : '—'}</dd></div>
      {r.package && <div><dt className="text-charcoal/60">{t('الحزمة', 'Package')}</dt><dd>{r.package.number}</dd></div>}
      {r.order && <div><dt className="text-charcoal/60">{t('أمر الشراء', 'Order')}</dt><dd>{r.order.number}</dd></div>}
      {r.decision_note && <div className="sm:col-span-3"><dt className="text-charcoal/60">{t('ملاحظة القرار', 'Decision note')}</dt><dd>{r.decision_note}</dd></div>}
      {r.cancel_reason && <div className="sm:col-span-3"><dt className="text-charcoal/60">{t('سبب الإلغاء', 'Why cancelled')}</dt><dd>{r.cancel_reason}</dd></div>}
      {/* Each line takes its own direction: a repair's cost is an Arabic line and an English line (R22-U-3). */}
      {r.notes && <div className="sm:col-span-3"><dt className="text-charcoal/60">{t('ملاحظات', 'Notes')}</dt><dd className="whitespace-pre-line break-words [unicode-bidi:plaintext]">{r.notes}</dd></div>}
    </dl>
    <div className="overflow-x-auto"><table className="w-full min-w-[320px] text-xs">
      <thead><tr className="text-start text-charcoal/60"><th className="p-1 text-start">#</th><th className="p-1 text-start">{t('الوصف', 'Description')}</th><th className="p-1 text-start">{t('الكمية', 'Qty')}</th><th className="p-1 text-start">{t('الوحدة', 'Unit')}</th></tr></thead>
      <tbody>{r.lines.map((l) => <tr key={l.id} className="border-t border-slate-100"><td className="p-1">{l.line_no}</td><td className="p-1 break-words">{l.description}</td><td className="p-1" dir="ltr">{l.qty}</td><td className="p-1">{l.unit}</td></tr>)}</tbody>
    </table></div>
    {r.repair && <Note tone={r.repair.pending_update ? 'warn' : 'info'}>
      {t('إدارة الأملاك تعرف أن الحالة:', 'Property management knows it as:')} <strong>{word(OUTCOME, r.repair.outcome, isAr)}</strong>
      {r.repair.pending_update && <> · {t('الحالة الآن:', 'It is now:')} <strong>{word(OUTCOME, r.repair.wanted, isAr)}</strong>{' '}
        {can.sync_repair && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.requestAction('sync_repair', { id: r.id }), done)}>{t('إبلاغ إدارة الأملاك', 'Update Property management')}</button>}</>}
    </Note>}
    <Section title={t('الملفات', 'Files')}>
      <Files files={r.files} attachLabel={t('إرفاق المواصفات', 'Attach the specification')}
        onAttach={can.edit || can.set_cost ? async (file) => { await api.fileAction('attach', { entity: 'request', entity_id: r.id, file_id: await api.upload(file), kind: 'specification' }); await reload(); } : undefined} />
    </Section>
    <div className="flex flex-wrap gap-2">
      {can.edit && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'edit' ? null : 'edit')}>{t('تعديل', 'Edit')}</button>}
      {can.submit && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.requestAction('submit', { id: r.id, version: r.version }), done)}>{t('إرسال للاعتماد', 'Submit for approval')}</button>}
      {can.approve && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.requestAction('approve', { id: r.id, version: r.version }), done)}>{t('اعتماد الاحتياج', 'Approve the need')}</button>}
      {can.approve && <button type="button" className="app-secondary" onClick={() => setMode('reject')}>{t('رفض', 'Reject')}</button>}
      {can.set_cost && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'cost' ? null : 'cost')}>{t('المشروع ورمز التكلفة', 'Project and cost code')}</button>}
      {can.cancel && <button type="button" className="app-secondary" onClick={() => setMode('cancel')}>{t('إلغاء الطلب', 'Cancel the request')}</button>}
      {can.history && <HistoryButton entity="request" id={r.id} />}
    </div>
    {r.status === 'submitted' && !can.approve && <Note>{t('ينتظر اعتماد شخص غير صاحب الطلب.', 'Waiting for someone other than its requester to approve it.')}</Note>}
    {mode === 'edit' && <RequestForm existing={r} onDone={done} onClose={() => setMode(null)} />}
    {mode === 'cost' && <CostForm r={r} onDone={done} />}
    {mode === 'reject' && <ReasonForm label={t('سبب الرفض', 'Why is it rejected?')} action={t('رفض', 'Reject')} onClose={() => setMode(null)}
      onSubmit={async (note) => { await api.requestAction('reject', { id: r.id, version: r.version, note }); await done(); }} />}
    {mode === 'cancel' && <ReasonForm label={t('سبب الإلغاء', 'Why is it cancelled?')} action={t('إلغاء الطلب', 'Cancel the request')} onClose={() => setMode(null)}
      onSubmit={async (reason) => { await api.requestAction('cancel', { id: r.id, reason }); await done(); }} />}
    <Refusal text={actError} />
  </div>;
}
