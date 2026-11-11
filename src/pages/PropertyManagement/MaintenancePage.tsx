/**
 * Property management → «الصيانة»: repair requests, versioned quotes, approval within the
 * office's limit or by the owner, completion with an after photo, and the bill from the
 * approved quote (app_pm_maintenance). A changed quote needs a new approval (PM09). A repair
 * has one bill owed at a time, and Finance makes it (pm.finance.manage), here or from its own
 * "Repairs to bill" list. The person a repair is assigned to adds the after photo and completes
 * it, with or without the maintenance keys (`can.complete`); they find it on the Today page.
 *
 * Who pays decides where a repair goes (part 2, app_pm_request_routing): the owner's and the
 * tenant's repairs are billed here to the owners' account (a tenant's is then charged to their
 * lease); the company's go to Procurement to buy or to Finance to pay the approved cost
 * (pm.repairs.route), one way only; a warranty repair records its claim (pm.warranty.manage) and
 * is never billed while the warranty covers it.
 */
import { useContext, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Camera, Plus } from 'lucide-react';
import { sar } from '@/lib/commerce/format';
import { dayText } from '@/lib/commerce/format';
import { PmApiContext, requestKey, type RepairRouting, type Row } from '@/lib/propertyManagement/api';
import { CATEGORY, COST_BEARER, QUOTE_ROUTE, REQUEST_STATUS, STATUS, URGENCY, WARRANTY_AGAINST, WARRANTY_STATUS, word } from '@/lib/propertyManagement/labels';
import { Empty, HandoffList, Heading, Loading, Pill, ReasonForm, Refusal, Section, riyadhToday, text, useAct, useIsAr, usePmLoad, useT } from './parts';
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
  // One key per opening of the form: a repeated submit (a dropped connection) makes one repair.
  const [key] = useState(requestKey);
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void act(() => api.maintenanceAction('request_save', { ...f, blocks_letting: blocks, request_key: key }), onDone); }}>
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
  const { data: r, error, reload: reloadRequest } = usePmLoad((a) => a.request(id), [id]);
  const routing = usePmLoad((a) => a.routing(id), [id]);
  const reload = async () => { await Promise.all([reloadRequest(), routing.reload()]); };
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
  // Who pays is fixed while the repair is with Procurement or Finance, while a warranty claim stands,
  // and once the owners' account is billed (the server refuses those changes; the form says why).
  const route = routing.data;
  const held = (route?.handoffs ?? []).filter((h) => h.live);
  const claimLive = (route?.warranty ?? []).some((w) => w.status === 'open' || w.status === 'accepted');
  const actedBy = (h: { type?: string }) => (h.type === 'pm_repair_cost' ? t('المالية', 'Finance') : t('المشتريات', 'Procurement'));
  const outside = held.find((h) => h.status === 'answered' && h.answered_mode === 'manual');
  const acted = held.find((h) => h.status === 'answered' && h.answered_mode !== 'manual');
  const committed = held.find((h) => h.committed);
  const committedText = committed ? (committed.type === 'pm_repair_cost'
    ? t('اعتمدت المالية الفاتورة، فيبقى الطلب كما هو: أكمله.', 'Finance has approved the bill, so the repair stays as it is: complete it.')
    : t('أصدرت المشتريات أمر الشراء، فيبقى الطلب كما هو: أكمله.', 'Procurement has ordered it, so the repair stays as it is: complete it.')) : '';
  const bearerFixed = outside ? t('سُجّل أنه تمّ خارج التطبيق، فيبقى من يدفع كما هو.', 'It was recorded as done outside the app, so who pays stays as it is.')
    : committedText ? committedText
    : acted ? t(`تصرّفت ${actedBy(acted)} في الإحالة؛ يبقى من يدفع كما هو حتى تُلغي ما أنشأته هناك.`, `${actedBy(acted)} already acted on it; who pays stays as it is until they cancel what they made there.`)
    : held.length > 0 ? t('أُحيل الطلب إلى المشتريات أو المالية؛ اسحب الإحالة لتغيير من يدفع.', 'The repair went to Procurement or Finance; withdraw that to change who pays.')
    : claimLive ? t('مطالبة الضمان قائمة؛ يتغيّر من يدفع بعد أن يرفضها الضامن.', 'A warranty claim stands; who pays changes once the warranty refuses it.') : '';
  const waiting = held.some((h) => h.status === 'open' || h.status === 'accepted');
  const cancelBlock = committedText
    || (acted ? t(`تصرّفت ${actedBy(acted)} في الإحالة؛ اطلب منها إلغاء ما أنشأته هناك، ثم ألغِ الطلب هنا.`, `${actedBy(acted)} already acted on it; ask them to cancel what they made there, then cancel the repair here.`) : '')
    || (waiting && route && !route.can.route ? t('أُحيل الطلب إلى المشتريات أو المالية؛ يلغيه من يملك صلاحية الإحالة، فتُسحب الإحالة معه.', 'The repair went to Procurement or Finance; someone who may send repairs there cancels it, so that is withdrawn with it.') : '');
  // Billed through the owners' account: owner and tenant still swap; the company and the warranty wait (as the server says).
  const ownersBilled = (openBill || billed > 0) && ['owner', 'tenant'].includes(String(r.cost_bearer));
  const billedNote = ownersBilled ? t('فُوتر على حساب الملاك، فلا يصير على الشركة أو الضمان: تُلغى الفاتورة إن كانت مسودة، وتُسدَّد إن رُحّلت، وإن لم تعد مستحقة يُلغى الطلب ثم تُصحَّح.',
    'It is billed through the owners\' account, so it does not become the company\'s or the warranty\'s: a draft bill is cancelled, a posted one is paid, and one no longer owed is corrected once the repair is cancelled.') : '';
  // The form starts from what the repair already has, so leaving a field alone changes nothing.
  const value = (k: string, current: unknown) => triage[k] ?? text(current);
  const upload = (file: File) => act(async () => { const fileId = await api.upload(file); await api.maintenanceAction('photo_link', { id, item_key: 'after', file_id: fileId }); }, reload);
  const makeBill = () => act(async () => {
    await api.maintenanceAction('bill_from_request', { id });
    setNotice(t('أُنشئت فاتورة المورد مسودةً في مالية الأملاك.', 'The supplier bill was made as a draft in Property finance.'));
  }, done);
  return <div className="mt-3 space-y-3 border-t border-[#e3ccb866] pt-3 text-sm">
    {text(r.description) && <p className="text-xs">{text(r.description)}</p>}
    <p className="text-xs">{r.office_limit !== undefined && <>{t('حد المكتب', 'Office limit')}: <strong>{sar(r.office_limit, isAr)}</strong> · </>}
      {t('المقاول', 'Contractor')}: {text((r.contractor as Row | null)?.name) || '—'} · {t('يتحمل التكلفة', 'Cost borne by')}: {r.cost_bearer ? word(COST_BEARER, String(r.cost_bearer), isAr) : '—'}
      {' · '}{t('المكلّف', 'Assigned to')}: {text(isAr ? assignee?.name : assignee?.name_en ?? assignee?.name) || '—'}</p>
    {can.assignee && !can.manage && <p className="rounded-lg bg-[#f2eef9] p-2 text-xs text-[#6B4226]">{status === 'completed'
      ? t('سُجّل إنجازه؛ يغلقه المكتب.', 'It is recorded as done; the office closes it.')
      : status === 'cancelled' ? t('أُلغي هذا الطلب.', 'This repair was cancelled.')
      : status === 'closed' ? t('هذا الطلب مغلق.', 'This repair is closed.')
      : live ? t('هذا الطلب مُسند إليك. عرض السعر بانتظار الاعتماد؛ سجّل الإنجاز بعد اعتماده.', 'This repair is assigned to you. Its quote is waiting for approval; record that it is done once it is approved.')
      : t('هذا الطلب مُسند إليك: أضف صورة بعد العمل ثم سجّل الإنجاز.', 'This repair is assigned to you: add an after photo, then record that it is done.')}</p>}
    {can.manage && !['closed', 'cancelled'].includes(status) && <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault(); void act(() => api.maintenanceAction('triage', { id, ...triage }), done); }}>
      <label className="grid gap-1 text-xs">{t('المقاول', 'Contractor')}<select className="form-input text-xs" value={value('contractor_party_id', (r.contractor as Row | null)?.id)} onChange={(e) => setTriage({ ...triage, contractor_party_id: e.target.value })}>
        {!r.contractor && <option value="">—</option>}
        {Boolean(r.contractor) && !contractors.some((c) => String(c.id) === String((r.contractor as Row).id)) && <option value={String((r.contractor as Row).id)} disabled>
          {text((r.contractor as Row).name)} {t('(لم يعد في قائمة المقاولين)', '(no longer on the contractors list)')}</option>}
        {contractors.map((c) => <option key={String(c.id)} value={String(c.id)}>{text(c.name)} {c.trade ? `· ${text(c.trade)}` : ''}</option>)}</select></label>
      {(assignees.data ?? []).length > 0 && <label className="grid gap-1 text-xs">{t('يُسند إلى', 'Assign to')}<select className="form-input text-xs" value={value('assigned_to', r.assigned_to)} onChange={(e) => setTriage({ ...triage, assigned_to: e.target.value })}>
        {!r.assigned_to && <option value="">—</option>}
        {Boolean(r.assigned_to) && !(assignees.data ?? []).some((s) => s.id === String(r.assigned_to)) && <option value={String(r.assigned_to)} disabled>
          {text(isAr ? assignee?.name : assignee?.name_en ?? assignee?.name) || '—'} {t('(لم يعد ضمن موظفي الأملاك)', '(no longer property staff)')}</option>}
        {(assignees.data ?? []).map((s) => <option key={s.id} value={s.id}>{isAr ? s.name : s.name_en ?? s.name}</option>)}</select></label>}
      <label className="grid gap-1 text-xs">{t('يتحمل التكلفة', 'Cost borne by')}<select className="form-input text-xs disabled:opacity-60" value={value('cost_bearer', r.cost_bearer)} disabled={Boolean(bearerFixed)}
        title={bearerFixed || undefined} onChange={(e) => setTriage({ ...triage, cost_bearer: e.target.value })}>
        {!r.cost_bearer && <option value="">—</option>}<option value="owner">{t('المالك', 'Owner')}</option><option value="tenant">{t('المستأجر', 'Tenant')}</option>
        <option value="office" disabled={ownersBilled}>{t('المكتب (الشركة)', 'The office (the company)')}</option><option value="warranty" disabled={ownersBilled}>{t('الضمان', 'Warranty')}</option></select></label>
      <button type="submit" className="app-secondary disabled:cursor-not-allowed disabled:opacity-50" disabled={busy || Object.keys(triage).length === 0}>{t('حفظ التغييرات', 'Save changes')}</button>
      {(bearerFixed || billedNote) && <p className="w-full text-xs text-charcoal/70">{bearerFixed || billedNote}</p>}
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
        {can.manage && <button type="button" className="app-secondary disabled:cursor-not-allowed disabled:opacity-50" disabled={Boolean(cancelBlock)} title={cancelBlock || undefined}
          onClick={() => setMode('cancel')}>{t('إلغاء', 'Cancel')}</button>}
        {can.manage && cancelBlock && <p className="w-full text-xs text-charcoal/70">{t('لا يُلغى الآن', 'Not cancelled now')}: {cancelBlock}</p>}
      </>}
      {can.manage && status === 'completed' && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.maintenanceAction('close', { id }), done)}>{t('إغلاق', 'Close')}</button>}
      {can.manage && ['completed', 'closed'].includes(status) && <button type="button" className="app-secondary" onClick={() => setMode('reopen')}>{t('إعادة فتح', 'Reopen')}</button>}
      {can.bill && approved && ['owner', 'tenant'].includes(String(r.cost_bearer)) && !claimLive && !openBill && left > 0 && status !== 'cancelled' && <button type="button" className="app-secondary" disabled={busy}
        onClick={() => void makeBill()}>{billed > 0 ? t('فاتورة المورد لما تبقّى', 'Supplier bill for what is left') : t('فاتورة المورد من العرض المعتمد', 'Supplier bill from the approved quote')}</button>}
    </div>
    {bills.length > 0 && <div className="space-y-1 text-xs">
      <strong className="block text-[#6B4226]">{t('فواتير المورد على هذا الطلب', 'Supplier bills on this repair')}</strong>
      <ul className="space-y-1">{bills.map((b) => <li key={String(b.id)} className="flex flex-wrap items-center gap-2">
        {sar(b.amount, isAr)} <Pill tone={b.status === 'paid' ? 'good' : b.status === 'cancelled' ? 'quiet' : 'warn'} text={word(STATUS, String(b.status), isAr)} />
        {Number(b.paid ?? 0) > 0 && b.status !== 'paid' ? <span>{t('مدفوع', 'paid')} {sar(b.paid, isAr)}</span> : null}
      </li>)}</ul>
      {openBill && <p>{openBill.status === 'posted'
        ? t('فاتورة مُرحّلة لم تُسدّد بعد؛ تُسدَّد في', 'A posted bill not paid yet; it is paid in')
        : t('فاتورة مسودة؛ تُرحَّل أو تُلغى في', 'A draft bill; it is posted or cancelled in')}{' '}
        <Link className="underline" to="/property-management/finance">{t('مالية الأملاك', 'Property finance')}</Link>.
        {openBill.status === 'posted' ? ` ${t('إن لم تعد مستحقة، تُلغى الصيانة ثم تُصحَّح الفاتورة هناك.', 'If it is no longer owed, the repair is cancelled and the bill corrected there.')}` : ''}
        {openBill.status === 'posted' && left > 0 ? ` ${t('يُفوتر ما تبقّى بعد سدادها.', 'What is left is billed once it is paid.')}` : ''}</p>}
      {approved && !openBill && left <= 0 && <p>{t('فُوتر العرض المعتمد كاملاً.', 'The approved quote is billed in full.')}</p>}
    </div>}
    {notice && <p role="status" className="text-xs text-[#6B4226]">{notice}</p>}
    {route && <RoutingSection id={id} request={r} routing={route} approved={approved ?? null} billed={billed} contractors={contractors} onChanged={done} />}
    <Refusal text={routing.error} />
    {mode === 'schedule' && <SmallForm fields={[['scheduled_for', t('الموعد', 'When'), 'datetime-local']]} onSubmit={(v) => api.maintenanceAction('schedule', { id, scheduled_for: new Date(v.scheduled_for ?? '').toISOString() })} onDone={done} />}
    {mode === 'complete' && <ReasonForm label={t('ما الذي أُنجز (مع صورة بعد العمل)', 'What was done (with an after photo)')} action={t('إنجاز', 'Complete')} onClose={() => setMode(null)}
      onSubmit={async (note) => { await api.maintenanceAction('complete', { id, note }); await done(); }} />}
    {(mode === 'reopen' || mode === 'cancel') && <ReasonForm label={t('السبب', 'Reason')} action={t('تأكيد', 'Confirm')} onClose={() => setMode(null)}
      onSubmit={async (reason) => {
        const result = await api.maintenanceAction(mode, { id, reason });
        // What went with it, and what is left to settle: a posted bill (Property finance corrects it), a way recorded outside the app.
        const notes = [Number(result.withdrawn ?? 0) > 0 ? t('سُحبت إحالته إلى المشتريات أو المالية بالسبب نفسه.', 'Its handoff to Procurement or Finance was withdrawn with the same reason.') : '',
          Number(result.posted_bills ?? 0) > 0 ? t('عليه فاتورة مُرحّلة؛ تصحّحها مالية الأملاك بعكس قيدها.', 'A bill on it is already posted; Property finance corrects it by reversing its entry.') : '',
          Number(result.outside ?? 0) > 0 ? t('سُجّل أن جزءاً منه تمّ خارج التطبيق؛ يُسوّى ذلك خارجه أيضاً.', 'Part of it was recorded as done outside the app; settle that outside the app too.') : ''].filter(Boolean);
        if (mode === 'cancel' && notes.length > 0) setNotice(`${t('أُلغي الطلب.', 'The repair is cancelled.')} ${notes.join(' ')}`);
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

/**
 * Where the repair goes, by who pays: the company's to Procurement or Finance, a warranty repair to
 * its claim, a tenant's to their lease. Anyone who sees the repair sees this; acting needs the
 * section's own permission (can.route, can.warranty, can.charge).
 */
function RoutingSection({ id, request: r, routing, approved, billed, contractors, onChanged }: {
  id: string; request: Row; routing: RepairRouting; approved: Row | null; billed: number; contractors: Row[]; onChanged: () => Promise<void>;
}) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const [mode, setMode] = useState<'buying' | 'cost' | 'claim' | 'charge' | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);
  const { busy, error, act } = useAct();
  const status = String(r.status);
  const shut = ['closed', 'cancelled'].includes(status);
  const bearer = routing.cost_bearer;
  const liveOf = (type: string) => routing.handoffs.find((h) => h.type === type && h.live);
  const buying = liveOf('pm_repair_buying');
  const cost = liveOf('pm_repair_cost');
  const claims = routing.warranty;
  const claimLive = claims.find((w) => w.status === 'open' || w.status === 'accepted');
  const done = async () => { setMode(null); setAnswer(null); await onChanged(); };
  const withdraw = (h: { id: string }, reason: string) => api.routeAction('withdraw', { id, handoff_id: h.id, reason });
  const show = bearer === 'office' || bearer === 'warranty' || (bearer === 'tenant' && (routing.can.charge || routing.tenant_charge)) || routing.handoffs.length > 0 || claims.length > 0;
  if (!show) return null;
  return <Section title={t('من يدفع وإلى أين يذهب الطلب', 'Who pays, and where the repair goes')}>
    {bearer === 'office' && <p className="text-xs">{t('تدفع الشركة: تشتريه المشتريات، أو تدفع المالية التكلفة المعتمدة للمقاول. طريق واحد فقط، ولا تُصنع له فاتورة هنا.',
      'The company pays: Procurement buys it, or Finance pays the contractor the approved cost. One way only, and no bill is made here.')}</p>}
    {bearer === 'warranty' && <p className="text-xs">{t('على الضمان: سجّل المطالبة وردّ الضامن. لا يُفوتر الطلب ما دام الضمان يغطيه؛ إن رفضه يتغيّر من يدفع.',
      'Under warranty: record the claim and the answer. The repair is not billed while the warranty covers it; if it refuses, who pays changes.')}</p>}
    {bearer === 'tenant' && <p className="text-xs">{t('يدفع المستأجر: تُفوتر أعمال المقاول على حساب الملاك، ثم يُحمَّل المستأجر المبلغ على عقده.',
      'The tenant pays: the contractor\'s bill goes through the owners\' account, then the amount is charged to the tenant\'s lease.')}</p>}
    <HandoffList handoffs={routing.handoffs} receiverOn={(h) => (h.type === 'pm_repair_cost' ? routing.receiver_on.finance : routing.receiver_on.procurement)}
      onChanged={onChanged} onWithdraw={routing.can.route ? withdraw : undefined} />
    {bearer === 'office' && routing.can.route && !shut && <div className="flex flex-wrap gap-2">
      {!cost && !buying && approved && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'buying' ? null : 'buying')}>{t('إحالة إلى المشتريات للشراء', 'Send to Procurement to buy')}</button>}
      {!buying && approved && !cost && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'cost' ? null : 'cost')}>{t('إحالة التكلفة المعتمدة إلى المالية', 'Send the approved cost to Finance')}</button>}
      {!buying && !approved && !cost && <p className="text-xs text-charcoal/60">{t('يُحال الطلب إلى المشتريات أو المالية بعد اعتماد عرض السعر.', 'The repair goes to Procurement or Finance once a quote is approved.')}</p>}
    </div>}
    {mode === 'buying' && approved && <BuyingForm title={text(r.title)} onSubmit={(v) => api.routeAction('send_buying', { id, ...v })} onDone={done} onClose={() => setMode(null)} />}
    {mode === 'cost' && approved && <CostForm amount={approved.amount} onSubmit={(v) => api.routeAction('send_cost', { id, ...v })} onDone={done} onClose={() => setMode(null)} />}

    {(bearer === 'warranty' || claims.length > 0) && <div className="space-y-2">
      <ul className="space-y-1 text-xs">{claims.map((w) => <li key={w.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[#e3ccb866] p-2">
        <strong>{t('مطالبة ضمان', 'Warranty claim')}</strong>
        <span>{word(WARRANTY_AGAINST, w.against, isAr)}{w.contractor ? ` (${text(w.contractor)})` : ''}{w.reference ? ` · ${t('المرجع', 'ref.')} ${text(w.reference)}` : ''} · {dayText(w.opened_on, isAr)}</span>
        <Pill tone={w.status === 'accepted' ? 'good' : w.status === 'refused' ? 'bad' : w.status === 'open' ? 'warn' : 'quiet'} text={word(WARRANTY_STATUS, w.status, isAr)} />
        {text(w.answer_note) && <span>{text(w.answer_note)}</span>}
        {routing.can.warranty && w.status === 'open' && <button type="button" className="app-secondary" onClick={() => setAnswer(answer === w.id ? null : w.id)}>{t('سجّل رد الضامن', 'Record the answer')}</button>}
        {routing.can.warranty && w.status === 'accepted' && <button type="button" className="app-secondary" disabled={busy}
          onClick={() => void act(() => api.warrantyAction('close', { id, claim_id: w.id }), done)}>{t('أُصلح على الضمان: إغلاق', 'Fixed under warranty: close')}</button>}
      </li>)}</ul>
      {answer && <WarrantyAnswer opened={String(claims.find((w) => w.id === answer)?.opened_on ?? '')} onSubmit={(v) => api.warrantyAction('answer', { id, claim_id: answer, ...v })} onDone={done} onClose={() => setAnswer(null)} />}
      {bearer === 'warranty' && routing.can.warranty && !claimLive && !shut && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'claim' ? null : 'claim')}>{t('فتح مطالبة ضمان', 'Open a warranty claim')}</button>}
      {mode === 'claim' && <WarrantyClaim contractors={contractors} onSubmit={(v) => api.warrantyAction('open', { id, ...v })} onDone={done} onClose={() => setMode(null)} />}
    </div>}

    {bearer === 'tenant' && <div className="space-y-1 text-xs">
      {routing.tenant_charge ? <p>{t('حُمّل المستأجر', 'Charged to the tenant')}: <strong>{sar(routing.tenant_charge.amount, isAr)}</strong> · {t('مستحق في', 'due on')} {dayText(routing.tenant_charge.due_on, isAr)}
        {Number(routing.tenant_charge.allocated) > 0 ? ` · ${t('سُدّد', 'paid')} ${sar(routing.tenant_charge.allocated, isAr)}` : ''}</p>
        : routing.can.charge && (billed > 0
          ? <button type="button" className="app-secondary" onClick={() => setMode(mode === 'charge' ? null : 'charge')}>{t('تحميل المستأجر التكلفة', 'Charge the tenant')}</button>
          : <p className="text-charcoal/60">{t('يُحمَّل المستأجر بعد فاتورة المقاول.', 'The tenant is charged once the contractor\'s bill is made.')}</p>)}
      {mode === 'charge' && <ChargeForm billed={billed} onSubmit={(v) => api.maintenanceAction('charge_tenant', { id, ...v })} onDone={done} onClose={() => setMode(null)} />}
    </div>}
    <Refusal text={error} />
  </Section>;
}

function FormButtons({ busy, action, onClose }: { busy: boolean; action: string; onClose: () => void }) {
  const t = useT();
  return <div className="flex flex-wrap gap-2 sm:col-span-3">
    <button type="submit" className="app-secondary" disabled={busy}>{action}</button>
    <button type="button" className="app-secondary" onClick={onClose}>{t('إلغاء', 'Close')}</button>
  </div>;
}

function BuyingForm({ title, onSubmit, onDone, onClose }: { title: string; onSubmit: (v: Row) => Promise<unknown>; onDone: () => Promise<void>; onClose: () => void }) {
  const t = useT();
  const [scope, setScope] = useState(title);
  const [needBy, setNeedBy] = useState('');
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void act(() => onSubmit({ scope, need_by: needBy || null }), onDone); }}>
    <label className="grid gap-1 text-xs sm:col-span-2">{t('ما يُشترى', 'What to buy')}<input className="form-input text-xs" value={scope} maxLength={2000} onChange={(e) => setScope(e.target.value)} required /></label>
    <label className="grid gap-1 text-xs">{t('مطلوب قبل (اختياري)', 'Needed by (optional)')}<input type="date" className="form-input text-xs" value={needBy} min={riyadhToday()} onChange={(e) => setNeedBy(e.target.value)} /></label>
    <FormButtons busy={busy} action={t('إحالة', 'Send')} onClose={onClose} />
    <div className="sm:col-span-3"><Refusal text={error} /></div>
  </form>;
}

function CostForm({ amount, onSubmit, onDone, onClose }: { amount: unknown; onSubmit: (v: Row) => Promise<unknown>; onDone: () => Promise<void>; onClose: () => void }) {
  const isAr = useIsAr();
  const t = useT();
  const [includes, setIncludes] = useState(true);
  const [rate, setRate] = useState('15');
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void act(() => onSubmit({ includes_vat: includes, vat_rate: rate }), onDone); }}>
    <p className="text-xs sm:col-span-3">{t('العرض المعتمد', 'The approved quote')}: <strong>{sar(amount, isAr)}</strong>. {t('يُحسب المبلغ قبل الضريبة والضريبة والإجمالي عند الإحالة.', 'The amount before VAT, the VAT and the total are worked out when it is sent.')}</p>
    <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={includes} onChange={(e) => setIncludes(e.target.checked)} />{t('المبلغ يشمل الضريبة', 'The amount includes VAT')}</label>
    <label className="grid gap-1 text-xs">{t('نسبة الضريبة ٪', 'VAT rate %')}<input className="form-input text-xs" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} required /></label>
    <FormButtons busy={busy} action={t('إحالة', 'Send')} onClose={onClose} />
    <p className="text-xs text-charcoal/60 sm:col-span-3">{t('يحتاج المقاول أن يكون مربوطاً بقائمة الموردين المشتركة (صفحة الأشخاص). يربطه من يدير أشخاص الأملاك ويرى قائمة الموردين في المشتريات أو المالية.',
      'The contractor must be linked to the shared supplier list (People page). Someone who manages Property\'s people and sees the supplier list in Procurement or Finance links it.')}</p>
    <div className="sm:col-span-3"><Refusal text={error} /></div>
  </form>;
}

function WarrantyClaim({ contractors, onSubmit, onDone, onClose }: { contractors: Row[]; onSubmit: (v: Row) => Promise<unknown>; onDone: () => Promise<void>; onClose: () => void }) {
  const isAr = useIsAr();
  const t = useT();
  const [f, setF] = useState<Record<string, string>>({ against: 'developer', contractor_party_id: '', reference: '', opened_on: riyadhToday(), note: '' });
  const { busy, error, act } = useAct();
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault();
    void act(() => onSubmit({ ...f, contractor_party_id: f.against === 'contractor' ? f.contractor_party_id || null : null }), onDone); }}>
    <label className="grid gap-1 text-xs">{t('الضمان على', 'Whose warranty')}<select className="form-input text-xs" value={f.against} onChange={(e) => set('against', e.target.value)}>
      {Object.keys(WARRANTY_AGAINST).map((k) => <option key={k} value={k}>{word(WARRANTY_AGAINST, k, isAr)}</option>)}</select></label>
    {f.against === 'contractor' && <label className="grid gap-1 text-xs">{t('المقاول', 'Contractor')}<select className="form-input text-xs" value={f.contractor_party_id} onChange={(e) => set('contractor_party_id', e.target.value)}>
      <option value="">—</option>{contractors.map((c) => <option key={String(c.id)} value={String(c.id)}>{text(c.name)}</option>)}</select></label>}
    <label className="grid gap-1 text-xs">{f.against === 'contractor' && f.contractor_party_id ? t('مرجع المطالبة لديه (اختياري)', 'Their claim reference (optional)') : t('مرجع المطالبة لديه', 'Their claim reference')}
      <input className="form-input text-xs" value={f.reference} maxLength={120} onChange={(e) => set('reference', e.target.value)} required={f.against !== 'contractor' || !f.contractor_party_id} /></label>
    <label className="grid gap-1 text-xs">{t('تاريخ المطالبة', 'Claimed on')}<input type="date" className="form-input text-xs" value={f.opened_on} max={riyadhToday()} onChange={(e) => set('opened_on', e.target.value)} required /></label>
    <label className="grid gap-1 text-xs sm:col-span-2">{t('ملاحظة (اختياري)', 'Note (optional)')}<input className="form-input text-xs" value={f.note} maxLength={2000} onChange={(e) => set('note', e.target.value)} /></label>
    {f.against === 'contractor' && <p className="text-xs text-charcoal/60 sm:col-span-3">{t('اختر المقاول أو اكتب المرجع.', 'Choose the contractor or write the reference.')}</p>}
    <FormButtons busy={busy} action={t('فتح المطالبة', 'Open the claim')} onClose={onClose} />
    <div className="sm:col-span-3"><Refusal text={error} /></div>
  </form>;
}

function WarrantyAnswer({ opened, onSubmit, onDone, onClose }: { opened: string; onSubmit: (v: Row) => Promise<unknown>; onDone: () => Promise<void>; onClose: () => void }) {
  const t = useT();
  const [st, setSt] = useState('');
  const [on, setOn] = useState(riyadhToday());
  const [note, setNote] = useState('');
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void act(() => onSubmit({ status: st, answered_on: on, note: note || null }), onDone); }}>
    <fieldset className="flex flex-wrap gap-3 text-xs sm:col-span-3"><legend className="sr-only">{t('رد الضامن', 'The answer')}</legend>
      <label className="flex items-center gap-1"><input type="radio" name="warranty" checked={st === 'accepted'} onChange={() => setSt('accepted')} required />{t('يغطيه الضمان', 'The warranty covers it')}</label>
      <label className="flex items-center gap-1"><input type="radio" name="warranty" checked={st === 'refused'} onChange={() => setSt('refused')} />{t('رفضه الضامن', 'The warranty refused it')}</label>
    </fieldset>
    <label className="grid gap-1 text-xs">{t('تاريخ الرد', 'Answered on')}<input type="date" className="form-input text-xs" value={on} min={opened.slice(0, 10) || undefined} max={riyadhToday()} onChange={(e) => setOn(e.target.value)} required /></label>
    <label className="grid gap-1 text-xs sm:col-span-2">{st === 'refused' ? t('سبب الرفض', 'Why it was refused') : t('ملاحظة (اختياري)', 'Note (optional)')}
      <input className="form-input text-xs" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} required={st === 'refused'} /></label>
    <FormButtons busy={busy} action={t('تسجيل', 'Record')} onClose={onClose} />
    <div className="sm:col-span-3"><Refusal text={error} /></div>
  </form>;
}

function ChargeForm({ billed, onSubmit, onDone, onClose }: { billed: number; onSubmit: (v: Row) => Promise<unknown>; onDone: () => Promise<void>; onClose: () => void }) {
  const isAr = useIsAr();
  const t = useT();
  const [amount, setAmount] = useState(billed.toFixed(2));
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void act(() => onSubmit({ amount }), onDone); }}>
    <label className="grid gap-1 text-xs">{t('المبلغ على المستأجر', 'Amount for the tenant')}<input className="form-input text-xs" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required /></label>
    <p className="text-xs sm:col-span-2">{t('حتى ما فُوتر على الطلب', 'Up to what the repair was billed')}: <strong>{sar(billed, isAr)}</strong>. {t('يُضاف مستحقاً على عقده ويعود إلى حساب الملاك.', 'It becomes a due on their lease and pays back the owners\' account.')}</p>
    <FormButtons busy={busy} action={t('تحميل', 'Charge')} onClose={onClose} />
    <div className="sm:col-span-3"><Refusal text={error} /></div>
  </form>;
}
