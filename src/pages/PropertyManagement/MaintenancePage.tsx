/**
 * Property management → «الصيانة»: repair requests, versioned quotes, approval within the
 * office's limit or by the owner, completion with an after photo, and the bill from the
 * approved quote (app_pm_maintenance). A changed quote needs a new approval (PM09). A repair
 * has one bill owed at a time, and Finance makes it (pm.finance.manage), here or from its own
 * "Repairs to bill" list. The person a repair is assigned to adds the after photo and completes
 * it, with or without the maintenance keys (`can.complete`); they find it on the Today page.
 */
import { useContext, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Camera, Plus } from 'lucide-react';
import { sar } from '@/lib/commerce/format';
import { PmApiContext, type Row } from '@/lib/propertyManagement/api';
import { CATEGORY, COST_BEARER, QUOTE_ROUTE, REQUEST_STATUS, STATUS, URGENCY, word } from '@/lib/propertyManagement/labels';
import { Empty, Heading, Loading, Pill, ReasonForm, Refusal, Section, text, useAct, useIsAr, usePmLoad, useT } from './parts';
import { SmallForm } from './RentPage';

export default function MaintenancePage() {
  const isAr = useIsAr();
  const t = useT();
  const [closed, setClosed] = useState(false);
  const { data, error, loading, reload } = usePmLoad((api) => api.maintenance({ closed: closed ? 'true' : '' }), [closed]);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const can = (data?.can ?? {}) as Record<string, boolean>;
  return <section className="space-y-4" aria-label={t('الصيانة', 'Maintenance')}>
    <Heading eyebrow={t('إدارة الأملاك', 'PROPERTY MANAGEMENT')} title={t('الصيانة', 'Maintenance')}
      text={t('عرض السعر المعدّل يحتاج اعتماداً جديداً، والإنجاز ليس سداداً.', 'A changed quote needs a new approval, and finishing the work is not paying for it.')} onReload={() => void reload()} loading={loading}>
      <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} />{t('عرض المغلق', 'Show closed')}</label>
      {can.manage && <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}><Plus size={14} />{t('طلب صيانة', 'Repair request')}</button>}
    </Heading>
    {adding && <RequestForm onDone={async () => { setAdding(false); await reload(); }} />}
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && ((data.requests as Row[]) ?? []).length === 0 && <Empty text={t('لا توجد طلبات.', 'No requests.')} />}
    <ul className="grid gap-2">{((data?.requests as Row[]) ?? []).map((r) => <li key={String(r.id)} className="rounded-xl border border-[#e3ccb866] bg-white p-3 text-sm">
      <button type="button" className="flex w-full flex-wrap items-center gap-3 text-start" onClick={() => setOpen(open === r.id ? null : String(r.id))}>
        <Pill tone={r.urgency === 'emergency' ? 'bad' : r.urgency === 'high' ? 'warn' : 'quiet'} text={word(URGENCY, String(r.urgency), isAr)} />
        <strong className="text-[#6B4226]">{text(r.title)}</strong><span className="text-xs">{text(r.unit ?? r.building)}</span>
        <Pill tone="info" text={word(REQUEST_STATUS, String(r.status), isAr)} />
        {r.quote ? <span className="text-xs">{sar((r.quote as Row).amount, isAr)} · v{String((r.quote as Row).version_no)}</span> : null}
        {r.blocks_letting ? <Pill tone="warn" text={t('يمنع التأجير', 'Blocks letting')} /> : null}
      </button>
      {open === r.id && <RequestPanel id={String(r.id)} contractors={(data?.contractors as Row[]) ?? []} onChanged={() => void reload()} />}
    </li>)}</ul>
  </section>;
}

function RequestForm({ onDone }: { onDone: () => Promise<void> }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const units = usePmLoad((a) => a.portfolio({}), []);
  const [f, setF] = useState<Record<string, string>>({ pm_unit_id: '', title: '', description: '', category: 'other', urgency: 'normal', source: 'staff' });
  const [blocks, setBlocks] = useState(false);
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void act(() => api.maintenanceAction('request_save', { ...f, blocks_letting: blocks }), onDone); }}>
    <label className="grid gap-1 text-xs">{t('الوحدة', 'Unit')}<select className="form-input text-xs" value={f.pm_unit_id} onChange={(e) => setF({ ...f, pm_unit_id: e.target.value })} required>
      <option value="">—</option>{units.data?.units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}</select></label>
    <label className="grid gap-1 text-xs sm:col-span-2">{t('ما المطلوب إصلاحه', 'What needs fixing')}<input className="form-input text-xs" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs">{t('النوع', 'Kind')}<select className="form-input text-xs" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
      {Object.keys(CATEGORY).map((c) => <option key={c} value={c}>{word(CATEGORY, c, isAr)}</option>)}</select></label>
    <label className="grid gap-1 text-xs">{t('الأولوية', 'Urgency')}<select className="form-input text-xs" value={f.urgency} onChange={(e) => setF({ ...f, urgency: e.target.value })}>
      {Object.keys(URGENCY).map((c) => <option key={c} value={c}>{word(URGENCY, c, isAr)}</option>)}</select></label>
    <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={blocks} onChange={(e) => setBlocks(e.target.checked)} />{t('يمنع إعادة التأجير', 'Blocks re-letting')}</label>
    <label className="grid gap-1 text-xs sm:col-span-3">{t('التفاصيل', 'Details')}<textarea className="form-input text-xs" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
    <div className="sm:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button><Refusal text={error} /></div>
  </form>;
}

export function RequestPanel({ id, contractors, onChanged }: { id: string; contractors: Row[]; onChanged: () => void }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const { data: r, error, reload } = usePmLoad((a) => a.request(id), [id]);
  const [mode, setMode] = useState<'quote' | 'owner' | 'emergency' | 'reject' | 'complete' | 'reopen' | 'cancel' | 'schedule' | null>(null);
  const [triage, setTriage] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');
  const photo = useRef<HTMLInputElement>(null);
  const { busy, error: actError, act } = useAct();
  const can = ((r?.can ?? {}) as Record<string, boolean>);
  // Who a repair can be given to: property staff who can open the Today page (app_pm_assignees).
  const assignees = usePmLoad((a) => (can.manage ? a.assignees() : Promise.resolve([])), [Boolean(can.manage)]);
  const done = async () => { setMode(null); setTriage({}); await reload(); onChanged(); };
  if (error) return <Refusal text={error} />;
  if (!r) return <Loading />;
  const quotes = r.quotes as Row[];
  const live = quotes.find((q) => q.status === 'submitted');
  const approved = quotes.find((q) => q.status === 'approved');
  const status = String(r.status);
  const owners = (r.owners as Row[]) ?? [];
  const bills = (r.bills as Row[] | null) ?? [];
  const openBill = bills.find((b) => b.status === 'draft' || b.status === 'posted');
  const billed = bills.filter((b) => b.status !== 'cancelled').reduce((n, b) => n + Number(b.amount ?? 0), 0);
  const left = approved ? Number(approved.amount) - billed : 0;
  const assignee = r.assignee as Row | null;
  // The form starts from what the repair already has, so leaving a field alone changes nothing.
  const value = (k: string, current: unknown) => triage[k] ?? text(current);
  const upload = (file: File) => act(async () => { const fileId = await api.upload(file); await api.maintenanceAction('photo_link', { id, item_key: 'after', file_id: fileId }); }, reload);
  const makeBill = () => act(async () => {
    await api.maintenanceAction('bill_from_request', { id });
    setNotice(t('صُنعت فاتورة المورد مسودةً في مالية الأملاك.', 'The supplier bill was made as a draft in Property finance.'));
  }, done);
  return <div className="mt-3 space-y-3 border-t border-[#e3ccb866] pt-3 text-sm">
    {text(r.description) && <p className="text-xs">{text(r.description)}</p>}
    <p className="text-xs">{r.office_limit !== undefined && <>{t('حد المكتب', 'Office limit')}: <strong>{sar(r.office_limit, isAr)}</strong> · </>}
      {t('المقاول', 'Contractor')}: {text((r.contractor as Row | null)?.name) || '—'} · {t('يتحمل التكلفة', 'Cost borne by')}: {r.cost_bearer ? word(COST_BEARER, String(r.cost_bearer), isAr) : '—'}
      {' · '}{t('المكلّف', 'Assigned to')}: {text(isAr ? assignee?.name : assignee?.name_en ?? assignee?.name) || '—'}</p>
    {can.assignee && !can.manage && <p className="rounded-lg bg-[#f2eef9] p-2 text-xs text-[#6B4226]">{status === 'completed'
      ? t('سجّلت إنجازه؛ يغلقه المكتب.', 'You recorded it as done; the office closes it.')
      : ['closed', 'cancelled'].includes(status) ? t('هذا الطلب مغلق.', 'This repair is closed.')
      : live ? t('هذا الطلب مُسند إليك. عرض السعر بانتظار الاعتماد؛ سجّل الإنجاز بعد اعتماده.', 'This repair is assigned to you. Its quote is waiting for approval; record that it is done once it is approved.')
      : t('هذا الطلب مُسند إليك: أضف صورة بعد العمل ثم سجّل الإنجاز.', 'This repair is assigned to you: add an after photo, then record that it is done.')}</p>}
    {can.manage && !['closed', 'cancelled'].includes(status) && <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault(); void act(() => api.maintenanceAction('triage', { id, ...triage }), done); }}>
      <label className="grid gap-1 text-xs">{t('المقاول', 'Contractor')}<select className="form-input text-xs" value={value('contractor_party_id', (r.contractor as Row | null)?.id)} onChange={(e) => setTriage({ ...triage, contractor_party_id: e.target.value })}>
        {!r.contractor && <option value="">—</option>}{contractors.map((c) => <option key={String(c.id)} value={String(c.id)}>{text(c.name)} {c.trade ? `· ${text(c.trade)}` : ''}</option>)}</select></label>
      {(assignees.data ?? []).length > 0 && <label className="grid gap-1 text-xs">{t('يُسند إلى', 'Assign to')}<select className="form-input text-xs" value={value('assigned_to', r.assigned_to)} onChange={(e) => setTriage({ ...triage, assigned_to: e.target.value })}>
        {!r.assigned_to && <option value="">—</option>}{(assignees.data ?? []).map((s) => <option key={s.id} value={s.id}>{isAr ? s.name : s.name_en ?? s.name}</option>)}</select></label>}
      <label className="grid gap-1 text-xs">{t('يتحمل التكلفة', 'Cost borne by')}<select className="form-input text-xs" value={value('cost_bearer', r.cost_bearer)} onChange={(e) => setTriage({ ...triage, cost_bearer: e.target.value })}>
        {!r.cost_bearer && <option value="">—</option>}<option value="owner">{t('المالك', 'Owner')}</option><option value="tenant">{t('المستأجر', 'Tenant')}</option><option value="office">{t('المكتب', 'Office')}</option><option value="warranty">{t('الضمان', 'Warranty')}</option></select></label>
      <button type="submit" className="app-secondary disabled:cursor-not-allowed disabled:opacity-50" disabled={busy || Object.keys(triage).length === 0}>{t('حفظ التغييرات', 'Save changes')}</button>
    </form>}
    <Section title={t('عروض الأسعار', 'Quotes')} actions={can.manage && !['completed', 'closed', 'cancelled'].includes(status) && <button type="button" className="app-secondary" onClick={() => setMode('quote')}><Plus size={13} />{t('عرض سعر', 'Quote')}</button>}>
      <ul className="space-y-1 text-xs">{quotes.map((q) => <li key={String(q.id)} className="flex flex-wrap items-center gap-2">
        <strong>v{String(q.version_no)}</strong> {sar(q.amount, isAr)} · {text(q.scope)} <Pill tone={q.status === 'approved' ? 'good' : q.status === 'submitted' ? 'warn' : 'quiet'} text={word(STATUS, String(q.status), isAr)} />
        {q.approval_route ? <span>{word(QUOTE_ROUTE, String(q.approval_route), isAr)} {q.owner ? `· ${text(q.owner)}` : ''} {q.approval_evidence ? `· ${text(q.approval_evidence)}` : ''}</span> : null}
      </li>)}</ul>
      {mode === 'quote' && <SmallForm fields={[['amount', t('السعر الكامل للعمل (يحل محل العرض الحالي)', 'The work\'s whole price (it replaces the current quote)')], ['scope', t('ما يشمله العمل', 'What the work covers')]]} onSubmit={(v) => api.maintenanceAction('quote_add', { id, ...v })} onDone={done} />}
      {live && can.approve && <div className="flex flex-wrap gap-2">
        <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.maintenanceAction('quote_approve', { id, route: 'office_limit' }), done)}>{t('اعتماد ضمن حد المكتب', 'Approve within the office\'s limit')}</button>
        <button type="button" className="app-secondary" onClick={() => setMode('owner')}>{t('سجّل موافقة المالك', 'Record the owner\'s approval')}</button>
        {r.urgency === 'emergency' && <button type="button" className="app-secondary" onClick={() => setMode('emergency')}>{t('اعتماد طارئ', 'Emergency approval')}</button>}
        <button type="button" className="app-secondary" onClick={() => setMode('reject')}>{t('رفض', 'Reject')}</button>
      </div>}
      {mode === 'owner' && <OwnerApproval id={id} owners={owners} onDone={done} />}
      {mode === 'emergency' && <ReasonForm label={t('لماذا لم يكن ممكناً انتظار المالك؟', 'Why could it not wait for the owner?')} action={t('اعتماد', 'Approve')} onClose={() => setMode(null)}
        onSubmit={async (reason) => { await api.maintenanceAction('quote_approve', { id, route: 'emergency', reason }); await done(); }} />}
      {mode === 'reject' && <ReasonForm label={t('سبب الرفض', 'Why is it rejected?')} action={t('رفض', 'Reject')} onClose={() => setMode(null)}
        onSubmit={async (reason) => { await api.maintenanceAction('quote_reject', { id, reason }); await done(); }} />}
    </Section>
    <div className="flex flex-wrap gap-2">
      {can.complete && !['completed', 'closed', 'cancelled'].includes(status) && <>
        {/* A real button, so the photo is reached by keyboard and screen readers too. */}
        <button type="button" className="app-secondary" disabled={busy} onClick={() => photo.current?.click()}><Camera size={13} />{t('صورة بعد العمل', 'After photo')}</button>
        <input ref={photo} type="file" accept="image/*" capture="environment" className="hidden" tabIndex={-1} aria-hidden="true"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
        {can.manage && <button type="button" className="app-secondary" onClick={() => setMode('schedule')}>{t('جدولة', 'Schedule')}</button>}
        {/* The server refuses completion while a quote waits (quote_pending); the button waits too. */}
        {!live && <button type="button" className="app-secondary" onClick={() => setMode('complete')}>{t('إنجاز', 'Complete')}</button>}
        {can.manage && <button type="button" className="app-secondary" onClick={() => setMode('cancel')}>{t('إلغاء', 'Cancel')}</button>}
      </>}
      {can.manage && status === 'completed' && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.maintenanceAction('close', { id }), done)}>{t('إغلاق', 'Close')}</button>}
      {can.manage && ['completed', 'closed'].includes(status) && <button type="button" className="app-secondary" onClick={() => setMode('reopen')}>{t('إعادة فتح', 'Reopen')}</button>}
      {can.bill && approved && r.cost_bearer === 'owner' && !openBill && left > 0 && status !== 'cancelled' && <button type="button" className="app-secondary" disabled={busy}
        onClick={() => void makeBill()}>{billed > 0 ? t('فاتورة المورد لما تبقّى', 'Supplier bill for what is left') : t('فاتورة المورد من العرض المعتمد', 'Supplier bill from the approved quote')}</button>}
    </div>
    {bills.length > 0 && <div className="space-y-1 text-xs">
      <strong className="block text-[#6B4226]">{t('فواتير المورد على هذا الطلب', 'Supplier bills on this repair')}</strong>
      <ul className="space-y-1">{bills.map((b) => <li key={String(b.id)} className="flex flex-wrap items-center gap-2">
        {sar(b.amount, isAr)} <Pill tone={b.status === 'paid' ? 'good' : b.status === 'cancelled' ? 'quiet' : 'warn'} text={word(STATUS, String(b.status), isAr)} />
        {Number(b.paid ?? 0) > 0 && b.status !== 'paid' ? <span>{t('مدفوع', 'paid')} {sar(b.paid, isAr)}</span> : null}
      </li>)}</ul>
      {openBill && <p>{t('فاتورة لم تُسدّد بعد؛ تُكمل أو تُلغى في', 'A bill not paid yet; it is finished or cancelled in')} <Link className="underline" to="/property-management/finance">{t('مالية الأملاك', 'Property finance')}</Link>.</p>}
      {approved && !openBill && left <= 0 && <p>{t('فُوتر العرض المعتمد كاملاً.', 'The approved quote is billed in full.')}</p>}
    </div>}
    {notice && <p role="status" className="text-xs text-[#6B4226]">{notice}</p>}
    {mode === 'schedule' && <SmallForm fields={[['scheduled_for', t('الموعد', 'When'), 'datetime-local']]} onSubmit={(v) => api.maintenanceAction('schedule', { id, scheduled_for: new Date(v.scheduled_for ?? '').toISOString() })} onDone={done} />}
    {mode === 'complete' && <ReasonForm label={t('ما الذي أُنجز (مع صورة بعد العمل)', 'What was done (with an after photo)')} action={t('إنجاز', 'Complete')} onClose={() => setMode(null)}
      onSubmit={async (note) => { await api.maintenanceAction('complete', { id, note }); await done(); }} />}
    {(mode === 'reopen' || mode === 'cancel') && <ReasonForm label={t('السبب', 'Reason')} action={t('تأكيد', 'Confirm')} onClose={() => setMode(null)}
      onSubmit={async (reason) => {
        const result = await api.maintenanceAction(mode, { id, reason });
        // A posted bill is owed already: cancelling the repair leaves it to Finance to correct.
        if (Number(result.posted_bills ?? 0) > 0) setNotice(t('أُلغي الطلب. عليه فاتورة مُرحّلة؛ تصححها المالية بقيد تسوية.', 'The repair is cancelled. A bill on it is already posted; Finance corrects it with an adjustment.'));
        await done();
      }} />}
    <p className="text-xs text-charcoal/60">{t('الصور', 'Photos')}: {((r.photos as Row[]) ?? []).length}{r.reopened ? ` · ${t('أُعيد فتحه', 'reopened')} ${String(r.reopened)}` : ''}</p>
    <Refusal text={actError} />
  </div>;
}

function OwnerApproval({ id, owners, onDone }: { id: string; owners: Row[]; onDone: () => Promise<void> }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [owner, setOwner] = useState('');
  const [evidence, setEvidence] = useState('');
  const { busy, error, act } = useAct();
  return <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault();
    void act(() => api.maintenanceAction('quote_approve', { id, route: 'owner', owner_party_id: owner, evidence }), onDone); }}>
    <label className="grid gap-1 text-xs">{t('المالك', 'Owner')}<select className="form-input text-xs" value={owner} onChange={(e) => setOwner(e.target.value)} required>
      <option value="">—</option>{owners.map((o) => <option key={String(o.party_id)} value={String(o.party_id)}>{text(o.name)}</option>)}</select></label>
    <label className="grid min-w-[240px] flex-1 gap-1 text-xs">{t('كيف وافق المالك ومتى', 'How the owner approved, and when')}<input className="form-input text-xs" value={evidence} onChange={(e) => setEvidence(e.target.value)} required /></label>
    <button type="submit" className="app-secondary" disabled={busy}>{t('اعتماد', 'Approve')}</button><Refusal text={error} />
  </form>;
}
