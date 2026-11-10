/**
 * Finance → «تكاليف المشاريع»: per project and cost code, the approved budget, what is reserved,
 * committed by issued orders, approved but not posted, posted and paid, each before VAT and total, with
 * the budget basis in force printed above (app_fin_costs). Below it the project's budget versions (a
 * change is a new approved version), and Procurement's funding requests and issued orders to answer.
 */
import { useMemo, useState } from 'react';
import { Check, PauseCircle, Plus, Trash2 } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { finRequestKey, type Budget, type BudgetVersion, type CostCode, type CostFigure, type Costs, type FundingRequest, type IssuedOrder } from '@/lib/finance/api';
import { BASIS, BUDGET_STATUS, FIGURE, RESERVATION_STATUS, word } from '@/lib/finance/labels';
import { money, vatPreview } from '@/lib/finance/money';
import { HANDOFF_STATUS_WORDS } from '@/lib/handoffs/api';
import { AmountLines, Empty, Field, HandoffFiles, Heading, Loading, Note, PairText, Pill, ReasonForm, Refusal, Section, day, nameOf, personName,
  useAct, useFinApi, useFinLoad, useIsAr, useMe, useT } from './parts';

const FIGURES: CostFigure[] = ['budget', 'reserved', 'committed', 'approved_not_posted', 'posted', 'paid', 'billed_outside_orders'];

function CostTable({ costs }: { costs: Costs }) {
  const isAr = useIsAr(); const t = useT();
  const strong = costs.basis;
  if (costs.lines.length === 0) return <Empty text={t('لا ميزانية معتمدة ولا حركات لهذا المشروع بعد.', 'No approved budget or movements for this project yet.')} />;
  return <div className="space-y-2">
    <p className="rounded-lg bg-[#f2eef9] px-3 py-2 text-xs text-[#6B4226]">
      {t('أساس الميزانية', 'Budget basis')}: <strong>{word(BASIS, costs.basis, isAr)}</strong> · {costs.basis_source === 'project' ? t('خاص بهذا المشروع', 'set for this project') : t('إعداد الشركة', 'company setting')}
      {' · '}{t('يظهر كل مبلغ قبل الضريبة ثم الإجمالي؛ العمود المعتمد بخط عريض.', 'Every figure shows before VAT, then the total; the column in force is bold.')}
    </p>
    <div className="grid gap-2 md:grid-cols-2">
      {costs.lines.map((l) => <article key={l.cost_code.id} className={`rounded-lg border p-3 ${l.over_budget ? 'border-red-300 bg-red-50/40' : 'border-[#e3ccb866]'}`}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold">{l.cost_code.code} · {nameOf(l.cost_code, isAr)}</h4>
          {l.over_budget && <Pill tone="bad" text={t('تجاوز الميزانية', 'Over budget')} />}
        </div>
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-xs">
          <dt className="sr-only">{t('البند', 'Figure')}</dt>
          <dd className="text-end text-[10px] uppercase tracking-wide text-charcoal/55">{t('قبل الضريبة · الإجمالي', 'Before VAT · Total')}</dd>
          {FIGURES.map((f) => <div key={f} className="contents"><dt className="text-charcoal/70">{word(FIGURE, f, isAr)}</dt><dd className="text-end"><PairText pair={l[f]} strong={strong} /></dd></div>)}
          <dt className="font-semibold">{word(FIGURE, 'available', isAr)}</dt>
          <dd className="text-end"><PairText pair={l.available} strong={strong} /></dd>
        </dl>
      </article>)}
    </div>
  </div>;
}

interface DraftLine { cost_code: string; before_vat: string; vat_rate: string; note: string }

function BudgetEditor({ project, budget, codes, onDone, defaultRate }: { project: string; budget: Budget; codes: CostCode[]; onDone: () => Promise<void>; defaultRate: string }) {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr();
  const draft = budget.versions.find((v) => v.status === 'draft');
  const approved = budget.versions.find((v) => v.status === 'approved');
  const start = (from: BudgetVersion | undefined): DraftLine[] => (from?.lines ?? []).map((l) => ({ cost_code: l.cost_code.code, before_vat: l.before_vat, vat_rate: l.vat_rate, note: l.note ?? '' }));
  const [lines, setLines] = useState<DraftLine[]>(() => (draft ? start(draft) : start(approved)).concat(draft || approved ? [] : [{ cost_code: '', before_vat: '', vat_rate: defaultRate, note: '' }]));
  const [note, setNote] = useState(draft?.note ?? '');
  const [key] = useState(() => finRequestKey('budget'));
  const { busy, error, act } = useAct();
  const set = (i: number, patch: Partial<DraftLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return <form className="space-y-2 rounded-lg bg-cream/30 p-3" onSubmit={(e) => {
    e.preventDefault();
    void act(() => api.saveBudgetDraft(project, draft?.id ?? null, draft?.version ?? null,
      lines.filter((l) => l.cost_code).map((l) => ({ cost_code: l.cost_code, before_vat: l.before_vat, vat_rate: l.vat_rate, note: l.note || null })), note || null, draft ? null : key), onDone);
  }}>
    <p className="text-xs font-semibold">{draft ? t(`المسودة (نسخة ${draft.version_no})`, `Draft (version ${draft.version_no})`) : t('نسخة جديدة تبدأ من المعتمدة', 'A new version, starting from the approved one')}</p>
    {lines.map((l, i) => {
      const p = vatPreview(l.before_vat, l.vat_rate);
      return <div key={i} className="grid gap-2 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.6fr)_auto] sm:items-end">
        <Field label={t('بند التكلفة', 'Cost code')}>
          <select className="form-input w-full text-xs" value={l.cost_code} onChange={(e) => set(i, { cost_code: e.target.value })} required>
            <option value="">{t('اختر', 'Choose')}</option>
            {codes.map((c) => <option key={c.id} value={c.code}>{c.code} · {nameOf(c, isAr)}</option>)}
          </select>
        </Field>
        <Field label={t('قبل الضريبة (ر.س)', 'Before VAT (SAR)')} hint={p ? `${t('الضريبة', 'VAT')} ${money(p.vat, isAr)} · ${t('الإجمالي', 'Total')} ${money(p.total, isAr)}` : undefined}>
          <input className="form-input w-full text-xs" dir="ltr" inputMode="decimal" value={l.before_vat} onChange={(e) => set(i, { before_vat: e.target.value })} required />
        </Field>
        <Field label={t('الضريبة %', 'VAT %')}><input className="form-input w-full text-xs" dir="ltr" inputMode="decimal" value={l.vat_rate} onChange={(e) => set(i, { vat_rate: e.target.value })} required /></Field>
        <button type="button" className="app-secondary" aria-label={t('حذف السطر', 'Remove line')} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
      </div>;
    })}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="app-secondary" onClick={() => setLines((ls) => [...ls, { cost_code: '', before_vat: '', vat_rate: defaultRate, note: '' }])}><Plus size={14} />{t('سطر', 'Line')}</button>
    </div>
    <Field label={t('ملاحظة النسخة', 'Version note')}><input className="form-input w-full text-xs" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></Field>
    <div className="flex flex-wrap items-center gap-2">
      <button type="submit" className="app-button" disabled={busy || lines.length === 0}>{t('حفظ المسودة', 'Save draft')}</button>
      <span className="text-[11px] text-charcoal/60">{t('يعتمدها شخص غيرك.', 'Someone else approves it.')}</span>
    </div>
    <Refusal text={error} />
  </form>;
}

function BudgetPanel({ project, codes, defaultRate }: { project: string; codes: CostCode[]; defaultRate: string }) {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr();
  const { data, error, loading, reload } = useFinLoad((a) => a.budget(project), [project]);
  const [editing, setEditing] = useState(false);
  const [discarding, setDiscarding] = useState<string | null>(null);
  const { busy, error: actError, act } = useAct();
  if (error) return <Refusal text={error} />;
  if (!data) return <Loading />;
  const draft = data.versions.find((v) => v.status === 'draft');
  return <Section title={t('نسخ الميزانية', 'Budget versions')} actions={data.can.draft && <button type="button" className="app-secondary" onClick={() => setEditing((x) => !x)}>
    {editing ? t('إغلاق', 'Close') : draft ? t('تعديل المسودة', 'Edit draft') : t('نسخة جديدة', 'New version')}</button>}>
    {editing && <BudgetEditor project={project} budget={data} codes={codes} defaultRate={defaultRate} onDone={async () => { setEditing(false); await reload(); }} />}
    {loading && <Loading />}
    {data.versions.length === 0 ? <Empty text={t('لا نسخ بعد.', 'No versions yet.')} /> : <ul className="space-y-2">{data.versions.map((v) => <li key={v.id} className="rounded-lg border border-[#e3ccb866] p-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <strong>{t('نسخة', 'Version')} {v.version_no}</strong>
        <Pill tone={v.status === 'approved' ? 'good' : v.status === 'draft' ? 'warn' : 'quiet'} text={word(BUDGET_STATUS, v.status, isAr)} />
        <span>{t('أعدّها', 'Prepared by')} {personName(v.prepared_by, isAr)} · {day(v.prepared_at, isAr)}</span>
        {v.approved_by && <span>· {t('اعتمدها', 'approved by')} {personName(v.approved_by, isAr)}</span>}
        <span className="ms-auto tabular-nums">{money(v.totals.before_vat, isAr)} · <strong>{money(v.totals.total, isAr)}</strong></span>
      </div>
      {v.note && <p className="mt-1 text-charcoal/70">{v.note}</p>}
      {v.discard_reason && <p className="mt-1 text-charcoal/70">{t('سبب الاستبعاد', 'Discarded because')}: {v.discard_reason}</p>}
      <ul className="mt-1 grid gap-0.5">{v.lines.map((l) => <li key={l.id} className="flex flex-wrap justify-between gap-2"><span>{l.cost_code.code} · {nameOf(l.cost_code, isAr)}</span>
        <span className="tabular-nums">{money(l.before_vat, isAr)} · {money(l.total, isAr)}</span></li>)}</ul>
      {v.status === 'draft' && <div className="mt-2 flex flex-wrap gap-2">
        {data.can.approve && (v.prepared_by?.id === data.can.me
          ? <span className="text-charcoal/60">{t('أعددتَ هذه المسودة، فيعتمدها زميل.', 'You prepared this draft, so a colleague approves it.')}</span>
          : <button type="button" className="app-button" disabled={busy} onClick={() => void act(() => api.approveBudget(v.id, v.version), reload)}><Check size={14} />{t('اعتماد النسخة', 'Approve version')}</button>)}
        {(data.can.draft || data.can.approve) && <button type="button" className="app-secondary" onClick={() => setDiscarding(v.id)}>{t('استبعاد', 'Discard')}</button>}
      </div>}
      {discarding === v.id && <ReasonForm label={t('سبب الاستبعاد', 'Why it is discarded')} action={t('استبعاد', 'Discard')} onClose={() => setDiscarding(null)}
        onSubmit={async (r) => { await api.discardBudget(v.id, r); setDiscarding(null); await reload(); }} />}
    </li>)}</ul>}
    <Refusal text={actError} />
  </Section>;
}

function FundingCard({ h, codes, canDecide, onDone }: { h: FundingRequest; codes: CostCode[]; canDecide: boolean; onDone: () => Promise<void> }) {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr(); const me = useMe();
  const [code, setCode] = useState<string>('');
  const [holding, setHolding] = useState(false);
  const { busy, error, act } = useAct();
  const p = h.payload as Record<string, unknown>;
  const res = h.reservation;
  const answerable = canDecide && h.can.answer && (!res || res.status === 'held' || res.status === 'reserved');
  return <li className="space-y-2 rounded-lg border border-[#e3ccb866] p-3 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <strong>{String(p.order_number ?? '—')}</strong><span>{t('نسخة', 'version')} {String(p.order_version ?? '—')}</span>
      <Pill tone={h.status === 'answered' ? 'good' : h.status === 'superseded' ? 'quiet' : 'warn'} text={HANDOFF_STATUS_WORDS[h.status][isAr ? 0 : 1]} />
      {res && <Pill tone={res.status === 'reserved' ? 'good' : res.status === 'held' ? 'bad' : 'quiet'} text={word(RESERVATION_STATUS, res.status, isAr)} />}
      {h.answered_mode === 'manual' && <Pill tone="info" text={t('بإثبات يدوي', 'By evidence')} />}
    </div>
    <div className="grid gap-2 sm:grid-cols-2">
      <div className="space-y-0.5">
        <p>{t('المشروع', 'Project')}: {h.project?.name ?? '—'}</p>
        <p>{t('المورد', 'Supplier')}: {nameOf(h.supplier, isAr)}</p>
        <p>{t('بند التكلفة', 'Cost code')}: {String(p.cost_code ?? '—')} {!h.cost_code_known && <Pill tone="warn" text={t('غير معروف', 'Unknown')} />}</p>
        {h.available && <p>{t('المتاح الآن', 'Available now')}: <PairText pair={h.available} strong={h.available.basis} /></p>}
      </div>
      <AmountLines amount={p.amount as never} />
    </div>
    {res?.hold_reason && <p className="text-charcoal/70">{t('سبب الإيقاف', 'Held because')}: {res.hold_reason}</p>}
    {answerable && <div className="flex flex-wrap items-end gap-2">
      {!h.cost_code_known && <Field label={t('اختر بند التكلفة', 'Choose the cost code')}>
        <select className="form-input text-xs" value={code} onChange={(e) => setCode(e.target.value)}>
          <option value="">{t('اختر', 'Choose')}</option>{codes.map((c) => <option key={c.id} value={c.code}>{c.code} · {nameOf(c, isAr)}</option>)}
        </select></Field>}
      {res?.status !== 'reserved' && <button type="button" className="app-button" disabled={busy || (!h.cost_code_known && !code)}
        onClick={() => void act(() => api.decideFunding(h.id, 'reserve', null, code || null), onDone)}><Check size={14} />{t('حجز المبلغ', 'Reserve')}</button>}
      <button type="button" className="app-secondary" onClick={() => setHolding(true)}><PauseCircle size={14} />{t('إيقاف مع السبب', 'Hold with a reason')}</button>
    </div>}
    {!h.can.answer && h.status === 'open' && (!h.receiver_on
      ? <p className="text-charcoal/60">{t('المالية متوقفة؛ يُسجَّل الرد لدى المشتريات بإثبات.', 'Finance is off; Procurement records the answer with evidence.')}</p>
      : !!me && h.opened_by?.id === me && <p className="text-charcoal/60">{t('أرسلتَ هذا الطلب بنفسك، فيجيب عنه زميل.', 'You sent this request, so a colleague answers it.')}</p>)}
    {holding && <ReasonForm label={t('سبب الإيقاف (يصل إلى المشتريات)', 'Why it is held (Procurement sees this)')} action={t('إيقاف', 'Hold')} onClose={() => setHolding(false)}
      onSubmit={async (r) => { await api.decideFunding(h.id, 'hold', r, code || null); setHolding(false); await onDone(); }} />}
    <Refusal text={error} />
  </li>;
}

function OrderCard({ h, canDecide, onDone }: { h: IssuedOrder; canDecide: boolean; onDone: () => Promise<void> }) {
  const api = useFinApi(); const t = useT();
  const { busy, error, act } = useAct();
  const p = h.payload as Record<string, unknown>;
  return <li className="space-y-2 rounded-lg border border-[#e3ccb866] p-3 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <strong>{String(p.order_number ?? '—')}</strong><span>{t('نسخة', 'version')} {String(p.order_version ?? '—')}</span>
      <Pill tone={h.commitment ? 'good' : 'warn'} text={h.commitment ? t('التزام', 'Committed') : t('بانتظار الالتزام', 'To commit')} />
      {h.commitment?.funding_by_evidence && <Pill tone="info" text={t('تمويل بإثبات يدوي', 'Funded by evidence')} />}
    </div>
    <AmountLines amount={p.amount as never} />
    {h.commitment && Number(h.commitment.released_remainder.total) > 0 && <p>{t('أُفرج عن المتبقي من الحجز', 'Released from the reservation')}: <PairText pair={h.commitment.released_remainder} /></p>}
    <HandoffFiles files={h.files} />
    {!h.commitment && h.answered_mode === 'manual' && <p className="text-charcoal/70">{t('صدر بإثبات يدوي أثناء إيقاف المالية؛ حوّله إلى التزام لتحتسبه الميزانية.', 'Issued by evidence while Finance was off; commit it so the budget counts it.')}</p>}
    {!h.commitment && canDecide && h.can_commit && <button type="button" className="app-button" disabled={busy} onClick={() => void act(() => api.commit(h.id), onDone)}>
      <Check size={14} />{t('تحويل الحجز إلى التزام', 'Commit the reservation')}</button>}
    <Refusal text={error} />
  </li>;
}

function FundingPanel({ codes, canDecide }: { codes: CostCode[]; canDecide: boolean }) {
  const t = useT();
  const { data, error, loading, reload } = useFinLoad((a) => a.funding(true), []);
  if (error) return <Refusal text={error} />;
  if (!data) return <Loading />;
  // Funding requests and issued orders show to holders of their keys (D-6): without the decision key, an empty
  // list says nothing about what is waiting, so the panel only shows the handoffs this person does see.
  if (!canDecide && data.requests.length === 0 && data.orders.length === 0) return null;
  return <div className="grid gap-3 lg:grid-cols-2">
    <Section title={t('طلبات التمويل من المشتريات', 'Funding requests from Procurement')}>
      {loading && <Loading />}
      {data.requests.length === 0 ? <Empty text={t('لا طلبات مفتوحة.', 'No open requests.')} /> :
        <ul className="space-y-2">{data.requests.map((h) => <FundingCard key={h.id} h={h} codes={codes} canDecide={data.can.decide} onDone={reload} />)}</ul>}
    </Section>
    <Section title={t('أوامر صادرة', 'Issued orders')}>
      {data.orders.length === 0 ? <Empty text={t('لا أوامر بانتظار الالتزام.', 'No orders waiting to be committed.')} /> :
        <ul className="space-y-2">{data.orders.map((h) => <OrderCard key={h.id} h={h} canDecide={data.can.decide} onDone={reload} />)}</ul>}
    </Section>
  </div>;
}

export default function CostsPage() {
  const t = useT(); const isAr = useIsAr();
  const [search, setSearch] = useState('');
  const [project, setProject] = useState<string>('');
  const canCosts = useHas('finance', 'finance.costs.view');
  const canDecide = useHas('finance', 'finance.reservations.decide');
  const canDraft = useHas('finance', 'finance.budgets.manage');
  const canApprove = useHas('finance', 'finance.budgets.approve');
  const canFunding = canDecide || canCosts;
  const canBudget = canDraft || canApprove || canCosts;
  const projects = useFinLoad((a) => a.projects(search || null), [search]);
  const codes = useFinLoad((a) => a.costCodes(false), []);
  const settings = useFinLoad((a) => a.settings().catch(() => null), []);
  const costs = useFinLoad((a) => (project && canCosts ? a.costs(project) : Promise.resolve(null)), [project, canCosts]);
  const chosen = useMemo(() => projects.data?.find((p) => p.id === project), [projects.data, project]);
  return <section className="space-y-4" aria-label={t('تكاليف المشاريع', 'Project costs')}>
    <Heading eyebrow={t('المالية', 'FINANCE')} title={t('تكاليف المشاريع', 'Project costs')}
      text={t('الميزانية لكل بند تكلفة، وما حُجز والتُزم به ورُحّل وسُدّد، قبل الضريبة وشاملها.', 'The budget per cost code, and what is reserved, committed, posted and paid, before VAT and with it.')}
      onReload={() => { void projects.reload(); void costs.reload(); }} loading={projects.loading || costs.loading} />
    <Refusal text={projects.error || codes.error} />
    <div className="flex flex-wrap items-end gap-2">
      <Field label={t('بحث عن مشروع', 'Find a project')}><input className="form-input w-56 max-w-full text-xs" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
      <Field label={t('المشروع', 'Project')}>
        <select className="form-input w-64 max-w-full text-xs" value={project} onChange={(e) => setProject(e.target.value)}>
          <option value="">{t('اختر مشروعاً', 'Choose a project')}</option>
          {(projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name ?? '—'}{p.has_budget ? '' : ` · ${t('بلا ميزانية', 'no budget')}`}{p.draft ? ` · ${t('مسودة', 'draft')}` : ''}</option>)}
        </select>
      </Field>
      {chosen && <Pill tone="info" text={`${t('الأساس', 'Basis')}: ${word(BASIS, chosen.basis, isAr)}`} />}
    </div>
    {project && canCosts && <Section title={chosen?.name ?? t('المشروع', 'Project')}>
      <Refusal text={costs.error} />
      {!costs.data && !costs.error ? <Loading /> : costs.data && <CostTable costs={costs.data} />}
    </Section>}
    {project && canBudget && <BudgetPanel project={project} codes={codes.data?.codes ?? []} defaultRate={settings.data?.default_vat_rate ?? '15.00'} />}
    {!project && <Note>{t('اختر مشروعاً لترى تكاليفه وميزانيته.', 'Choose a project to see its costs and budget.')}</Note>}
    {canFunding && <FundingPanel codes={codes.data?.codes ?? []} canDecide={canDecide} />}
  </section>;
}
