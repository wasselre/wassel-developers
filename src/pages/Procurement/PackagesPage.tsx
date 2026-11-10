/**
 * Procurement → «الحزم والعروض»: approved requests grouped under one scope, each supplier's quote
 * as received beside the adjusted comparison, and the award recommendation. A new scope version
 * or a revised quote voids the award made on the earlier one.
 */
import { useContext, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { procSar as sar } from '@/lib/procurement/labels';
import { ProcApiContext, procRequestKey, type ComparedQuote, type ProcPackage } from '@/lib/procurement/api';
import { AWARD_STATUS, AWARD_VOID, PACKAGE_STATUS, QUOTE_STATUS, TRADE_STATUS, VAT_BASIS, personName, supplierName, word, changeArrow } from '@/lib/procurement/labels';
import { AmountBlock, asciiNumber, Day, Empty, Files, Heading, HistoryButton, Loading, Note, OffBanner, Pill, QtyUnit, ReasonForm, Refusal, riyadhToday, Section, useAct, useIsAr, useProcLoad, useT } from './parts';

export default function PackagesPage() {
  const t = useT();
  const isAr = useIsAr();
  const [closed, setClosed] = useState(false);
  const { data, error, loading, reload } = useProcLoad((api) => api.packages({ closed }), [closed]);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  return <section className="space-y-4" aria-label={t('الحزم والعروض', 'Packages & quotes')}>
    <Heading title={t('الحزم والعروض', 'Packages & quotes')} text={t('عرض المورد يُحفظ كما ورد؛ المقارنة تعدَّل بجانبه مع ذكر السبب.', 'A supplier\'s quote is kept as received; the comparison is adjusted beside it, with a reason.')}
      onReload={() => void reload()} loading={loading}>
      <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} />{t('عرض المغلقة', 'Show closed')}</label>
      {data?.can.create && <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}><Plus size={14} />{t('حزمة جديدة', 'New package')}</button>}
    </Heading>
    <OffBanner on={data?.can.on} />
    {adding && data && <PackageForm ready={data.ready_requests} onDone={async () => { setAdding(false); await reload(); }} onClose={() => setAdding(false)} />}
    {data && data.ready_requests.length > 0 && !adding && <Note>{t(`${data.ready_requests.length} طلب معتمد بانتظار حزمة.`, `${data.ready_requests.length} approved request(s) waiting for a package.`)}</Note>}
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.packages.length === 0 && <Empty text={t('لا توجد حزم.', 'No packages.')} />}
    <ul className="grid grid-cols-1 gap-2">{(data?.packages ?? []).map((k) => <li key={k.id} className="min-w-0 rounded-xl border border-[#e3ccb866] bg-white p-3 text-sm">
      <button type="button" className="flex w-full flex-wrap items-center gap-2 text-start" aria-expanded={open === k.id} onClick={() => setOpen(open === k.id ? null : k.id)}>
        <strong className="text-[#6B4226]">{k.number}</strong><span className="min-w-0 break-words">{k.title}</span>
        <Pill tone={k.status === 'open' ? 'info' : 'quiet'} text={word(PACKAGE_STATUS, k.status, isAr)} />
        <span className="text-xs text-charcoal/60">{t('النطاق', 'Scope')} v{k.scope_version} · {t('العروض', 'Quotes')} {k.quotes_count}</span>
        {k.award && <Pill tone={k.award.status === 'approved' ? 'good' : 'warn'} text={`${word(AWARD_STATUS, k.award.status, isAr)} · ${supplierName(k.award.supplier, isAr)}`} />}
        {k.order && <Pill tone="info" text={`${k.order.number} v${k.order.version}`} />}
      </button>
      {open === k.id && <PackagePanel id={k.id} onChanged={() => void reload()} />}
    </li>)}</ul>
  </section>;
}

function PackageForm({ ready, existing, onDone, onClose }: { ready: Array<{ id: string; number: string; title: string; project: { name: string | null } | null; cost_code: string | null }>;
  existing?: ProcPackage; onDone: () => Promise<void>; onClose: () => void }) {
  const t = useT();
  const api = useContext(ProcApiContext);
  const key = useMemo(() => procRequestKey(), []);
  const [title, setTitle] = useState(existing?.title ?? '');
  const [chosen, setChosen] = useState<string[]>(existing?.requests.map((r) => r.id) ?? []);
  const [note, setNote] = useState(existing?.scopes?.[0]?.note ?? '');
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const { busy, error, act } = useAct();
  const options = [...(existing?.requests ?? []).map((r) => ({ id: r.id, number: r.number, title: r.title, project: existing?.project ?? null, cost_code: existing?.cost_code ?? null })), ...ready];
  return <form className="space-y-2 rounded-xl border border-[#e3ccb866] bg-white p-3" onSubmit={(e) => {
    e.preventDefault();
    void act(async () => {
      const fileId = file ? await api.upload(file) : undefined;
      await api.packageAction('save', { ...(existing ? { id: existing.id, version: existing.version, reason } : { request_key: key }), title, request_ids: chosen,
        scope_note: note, ...(fileId ? { scope_file_id: fileId } : {}) });
    }, onDone);
  }}>
    <label className="grid gap-1 text-xs">{t('اسم الحزمة', 'Package name')}<input className="form-input text-xs" value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} required /></label>
    <fieldset className="space-y-1 text-xs">
      <legend className="font-semibold">{t('الطلبات (مشروع واحد ورمز تكلفة واحد)', 'Requests (one project and one cost code)')}</legend>
      {options.length === 0 && <p className="text-charcoal/60">{t('لا توجد طلبات معتمدة.', 'No approved requests.')}</p>}
      {options.map((r) => <label key={r.id} className="flex flex-wrap items-center gap-2">
        <input type="checkbox" checked={chosen.includes(r.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, r.id] : chosen.filter((x) => x !== r.id))} />
        <strong>{r.number}</strong><span className="min-w-0 break-words">{r.title}</span><span className="text-charcoal/60">{r.project?.name ?? '—'} · {r.cost_code ?? t('بلا رمز تكلفة', 'no cost code')}</span>
      </label>)}
    </fieldset>
    <label className="grid gap-1 text-xs">{t('نطاق العمل (ملاحظة)', 'Scope of work (note)')}<textarea className="form-input text-xs" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
    <label className="grid gap-1 text-xs">{t('ملف نطاق العمل', 'Scope file')}<input type="file" className="text-xs" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
    {existing && <label className="grid gap-1 text-xs">{t('سبب تغيير النطاق', 'Why the scope changes')}<input className="form-input text-xs" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>}
    {existing && <Note tone="warn">{t('تغيير الطلبات أو نطاق العمل ينشئ نسخة جديدة من النطاق ويلغي الترسية على النسخة السابقة.', 'Changing the requests or the scope makes a new scope version and voids the award on the earlier one.')}</Note>}
    <div className="flex flex-wrap gap-2"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button><button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button></div>
    <Refusal text={error} />
  </form>;
}

function QuoteForm({ k, replaces, onDone, onClose }: { k: ProcPackage; replaces?: ComparedQuote; onDone: () => Promise<void>; onClose: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const parties = useProcLoad((a) => a.parties(null), []);
  const key = useMemo(() => procRequestKey(), []);
  const [f, setF] = useState({ supplier_party_id: replaces?.supplier.id ?? '', vat_basis: replaces?.vat_basis ?? 'exclusive', vat_rate: '15', received_on: riyadhToday(),
    valid_until: '', lead_time_days: replaces?.lead_time_days?.toString() ?? '', reference: '', exclusions: replaces?.exclusions ?? '' });
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [file, setFile] = useState<File | null>(null);
  const { busy, error, act } = useAct();
  const lines = k.comparison?.lines ?? [];
  return <form className="space-y-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => {
    e.preventDefault();
    void act(async () => {
      const fileId = file ? await api.upload(file) : null;
      await api.packageAction('quote_save', { package_id: k.id, ...f, lead_time_days: asciiNumber(f.lead_time_days), vat_rate: asciiNumber(f.vat_rate),
        original_file_id: fileId, request_key: key, ...(replaces ? { replaces_quote_id: replaces.quote_id } : {}),
        lines: lines.map((l) => ({ request_line_id: l.request_line_id, unit_price: asciiNumber(prices[l.request_line_id] ?? '') })) });
    }, onDone);
  }}>
    <p className="text-xs font-semibold">{replaces ? t('نسخة جديدة من العرض (العرض السابق يبقى كما ورد)', 'A new version of the quote (the earlier one stays as received)') : t('تسجيل عرض مورد كما ورد', 'Record a supplier\'s quote as received')}</p>
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="grid gap-1 text-xs">{t('المورد', 'Supplier')}<select className="form-input text-xs" value={f.supplier_party_id} disabled={!!replaces} onChange={(e) => setF({ ...f, supplier_party_id: e.target.value })} required>
        <option value="">—</option>{(parties.data?.parties ?? []).map((p) => <option key={p.id} value={p.id}>{supplierName(p, isAr)}</option>)}</select></label>
      <label className="grid gap-1 text-xs">{t('الأسعار', 'Prices')}<select className="form-input text-xs" value={f.vat_basis} onChange={(e) => setF({ ...f, vat_basis: e.target.value as 'exclusive' | 'inclusive' })}>
        <option value="exclusive">{word(VAT_BASIS, 'exclusive', isAr)}</option><option value="inclusive">{word(VAT_BASIS, 'inclusive', isAr)}</option></select></label>
      <label className="grid gap-1 text-xs">{t('نسبة الضريبة %', 'VAT rate %')}<input className="form-input text-xs" inputMode="decimal" dir="ltr" value={f.vat_rate} onChange={(e) => setF({ ...f, vat_rate: e.target.value })} /></label>
      <label className="grid gap-1 text-xs">{t('تاريخ الاستلام', 'Received on')}<input type="date" className="form-input text-xs" max={riyadhToday()} value={f.received_on} onChange={(e) => setF({ ...f, received_on: e.target.value })} /></label>
      <label className="grid gap-1 text-xs">{t('صالح حتى', 'Valid until')}<input type="date" className="form-input text-xs" value={f.valid_until} onChange={(e) => setF({ ...f, valid_until: e.target.value })} /></label>
      <label className="grid gap-1 text-xs">{t('مدة التوريد (أيام)', 'Lead time (days)')}<input className="form-input text-xs" inputMode="numeric" dir="ltr" value={f.lead_time_days} onChange={(e) => setF({ ...f, lead_time_days: e.target.value })} /></label>
      <label className="grid gap-1 text-xs">{t('رقم عرض المورد', 'Supplier\'s quote number')}<input className="form-input text-xs" value={f.reference} maxLength={80} onChange={(e) => setF({ ...f, reference: e.target.value })} /></label>
      <label className="grid gap-1 text-xs sm:col-span-2">{t('الاستثناءات', 'Exclusions')}<input className="form-input text-xs" value={f.exclusions} maxLength={2000} onChange={(e) => setF({ ...f, exclusions: e.target.value })} /></label>
    </div>
    <div className="overflow-x-auto"><table className="w-full min-w-[360px] text-xs">
      <thead><tr className="text-charcoal/60"><th className="p-1 text-start">{t('البند', 'Line')}</th><th className="p-1 text-start">{t('الكمية', 'Qty')}</th><th className="p-1 text-start">{t('سعر الوحدة كما كتبه المورد', 'Unit price as written')}</th></tr></thead>
      <tbody>{lines.map((l) => <tr key={l.request_line_id} className="border-t border-slate-100">
        <td className="p-1 break-words">{l.request_number} · {l.description}</td><td className="p-1"><QtyUnit qty={l.qty} unit={l.unit} /></td>
        <td className="p-1"><input className="form-input w-28 text-xs" inputMode="decimal" dir="ltr" placeholder={t('فارغ: لم يسعّر', 'empty: not quoted')} value={prices[l.request_line_id] ?? ''}
          onChange={(e) => setPrices({ ...prices, [l.request_line_id]: e.target.value })} /></td>
      </tr>)}</tbody>
    </table></div>
    <label className="grid gap-1 text-xs">{t('ملف العرض الأصلي', 'The original quote file')}<input type="file" className="text-xs" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
    <div className="flex flex-wrap gap-2"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ العرض', 'Save the quote')}</button><button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button></div>
    <Refusal text={error} />
  </form>;
}

function Comparison({ k, onAdjust, onRevise, onWithdraw, onRecommend }: { k: ProcPackage; onAdjust: (q: ComparedQuote) => void; onRevise: (q: ComparedQuote) => void;
  onWithdraw: (q: ComparedQuote) => void; onRecommend: (q: ComparedQuote) => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const quotes = k.comparison?.quotes ?? [];
  const lines = k.comparison?.lines ?? [];
  if (quotes.length === 0) return <p className="text-xs text-charcoal/60">{t('لا توجد عروض بعد.', 'No quotes yet.')}</p>;
  return <div className="space-y-2">
    <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-xs">
      <thead><tr className="align-bottom text-charcoal/60">
        <th className="p-1 text-start">{t('البند', 'Line')}</th>
        {quotes.map((q) => <th key={q.quote_id} className="p-1 text-start">
          <span className="block font-semibold text-charcoal">{supplierName(q.supplier, isAr)}</span>
          <span>v{q.version_no} · {word(VAT_BASIS, q.vat_basis, isAr)}</span>
          {!q.on_current_scope && <span className="block text-amber-700">{t('على نطاق سابق', 'On an earlier scope')}</span>}
        </th>)}
      </tr></thead>
      <tbody>
        {lines.map((l) => <tr key={l.request_line_id} className="border-t border-slate-100">
          <td className="p-1 break-words">{l.description} <span className="text-charcoal/60">(<QtyUnit qty={l.qty} unit={l.unit} />)</span></td>
          {quotes.map((q) => { const c = q.lines[l.request_line_id]; return <td key={q.quote_id} className="p-1">
            {c?.amount ? <><bdi title={t('كما كتبه المورد', 'As written')} dir="ltr">{c.unit_price_quoted}</bdi> {changeArrow(isAr)} <strong>{sar(c.amount, isAr)}</strong></> : <span className="text-red-700">{t('لم يسعّر', 'Not quoted')}</span>}
          </td>; })}
        </tr>)}
        <tr className="border-t-2 border-slate-200"><td className="p-1 font-semibold">{t('قبل الضريبة (كما ورد)', 'Before VAT (as received)')}</td>{quotes.map((q) => <td key={q.quote_id} className="p-1">{sar(q.amount.before_vat, isAr)}</td>)}</tr>
        <tr><td className="p-1">{t('الضريبة', 'VAT')}</td>{quotes.map((q) => <td key={q.quote_id} className="p-1">{Number(q.amount.vat_rate)}% · {sar(q.amount.vat, isAr)}</td>)}</tr>
        <tr><td className="p-1">{t('الإجمالي شامل الضريبة', 'Total with VAT')}</td>{quotes.map((q) => <td key={q.quote_id} className="p-1">{sar(q.amount.total, isAr)}</td>)}</tr>
        <tr><td className="p-1">{t('تعديلات المقارنة', 'Comparison adjustments')}</td>{quotes.map((q) => <td key={q.quote_id} className="p-1">{sar(q.adjustments_total, isAr)}</td>)}</tr>
        <tr className="bg-[#f7f2ec]"><td className="p-1 font-semibold">{t('المقارَن قبل الضريبة', 'Compared, before VAT')}</td>{quotes.map((q) => <td key={q.quote_id} className="p-1 font-semibold">
          {sar(q.compared_before_vat, isAr)} {q.lowest && <Pill tone="good" text={t('الأقل كاملاً', 'Lowest complete')} />}{q.missing_lines > 0 && <Pill tone="warn" text={t(`${q.missing_lines} بند لم يسعّر`, `${q.missing_lines} line(s) not quoted`)} />}
        </td>)}</tr>
        <tr><td className="p-1">{t('مدة التوريد', 'Lead time')}</td>{quotes.map((q) => <td key={q.quote_id} className="p-1">{q.lead_time_days ?? '—'} {t('يوم', 'days')}</td>)}</tr>
        <tr><td className="p-1">{t('صالح حتى', 'Valid until')}</td>{quotes.map((q) => <td key={q.quote_id} className="p-1"><Day value={q.valid_until} /></td>)}</tr>
        <tr><td className="p-1">{t('الاستثناءات', 'Exclusions')}</td>{quotes.map((q) => <td key={q.quote_id} className="p-1 break-words">{q.exclusions ?? '—'}</td>)}</tr>
        <tr><td className="p-1">{t('حالة المورد', 'Supplier status')}</td>{quotes.map((q) => <td key={q.quote_id} className="p-1"><Pill tone={q.supplier.trade_status === 'suspended' ? 'bad' : q.supplier.trade_status === 'approved' ? 'good' : 'quiet'} text={word(TRADE_STATUS, q.supplier.trade_status, isAr)} /></td>)}</tr>
        {k.can?.quote && <tr><td className="p-1" />{quotes.map((q) => <td key={q.quote_id} className="space-y-1 p-1">
          {q.original_file_id && <button type="button" className="block underline" onClick={() => void api.openFile(q.original_file_id!)}>{t('العرض الأصلي', 'Original quote')}</button>}
          <button type="button" className="app-secondary" onClick={() => onAdjust(q)}>{t('تعديل المقارنة', 'Adjust')}</button>
          <button type="button" className="app-secondary" onClick={() => onRevise(q)}>{t('نسخة جديدة', 'New version')}</button>
          <button type="button" className="app-secondary" onClick={() => onWithdraw(q)}>{t('سحب', 'Withdraw')}</button>
          {k.can?.recommend && q.on_current_scope && <button type="button" className="app-secondary" onClick={() => onRecommend(q)}>{t('التوصية بالترسية', 'Recommend award')}</button>}
        </td>)}</tr>}
      </tbody>
    </table></div>
    {quotes.some((q) => q.adjustments.length > 0) && <ul className="space-y-1 text-xs">{quotes.flatMap((q) => q.adjustments.map((a) => <li key={a.id} className={a.withdrawn_at ? 'text-charcoal/50 line-through' : ''}>
      {supplierName(q.supplier, isAr)}: {sar(a.amount, isAr)} · {a.reason} · {personName(a.by, isAr)}{a.withdrawn_at ? ` · ${t('سُحب', 'withdrawn')}: ${a.withdraw_reason ?? ''}` : ''}
    </li>))}</ul>}
  </div>;
}

function AdjustForm({ q, k, onDone, onClose }: { q: ComparedQuote; k: ProcPackage; onDone: () => Promise<void>; onClose: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const [f, setF] = useState({ amount: '', reason: '', request_line_id: '' });
  const { busy, error, act } = useAct();
  return <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => {
    e.preventDefault();
    void act(() => api.packageAction('adjust', { quote_id: q.quote_id, amount: asciiNumber(f.amount), reason: f.reason, request_line_id: f.request_line_id || null }), onDone);
  }}>
    <p className="w-full text-xs font-semibold">{t('تعديل مقارنة', 'Comparison adjustment')} · {supplierName(q.supplier, isAr)}</p>
    <label className="grid gap-1 text-xs">{t('المبلغ قبل الضريبة (سالب للخصم)', 'Amount before VAT (negative to deduct)')}<input className="form-input w-32 text-xs" inputMode="decimal" dir="ltr" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs">{t('البند', 'Line')}<select className="form-input text-xs" value={f.request_line_id} onChange={(e) => setF({ ...f, request_line_id: e.target.value })}>
      <option value="">{t('العرض كله', 'Whole quote')}</option>{(k.comparison?.lines ?? []).map((l) => <option key={l.request_line_id} value={l.request_line_id}>{l.description}</option>)}</select></label>
    <label className="grid min-w-[200px] flex-1 gap-1 text-xs">{t('السبب', 'Reason')}<input className="form-input text-xs" value={f.reason} maxLength={500} onChange={(e) => setF({ ...f, reason: e.target.value })} required /></label>
    <button type="submit" className="app-secondary" disabled={busy}>{t('إضافة', 'Add')}</button><button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button>
    <Refusal text={error} />
  </form>;
}

function RecommendForm({ q, k, onDone, onClose }: { q: ComparedQuote; k: ProcPackage; onDone: () => Promise<void>; onClose: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const [reason, setReason] = useState(q.lowest ? (isAr ? 'أقل عرض كامل' : 'Lowest complete quote') : '');
  const [single, setSingle] = useState('');
  const { busy, error, act } = useAct();
  const onlyOne = (k.comparison?.quotes ?? []).filter((x) => x.on_current_scope).length === 1;
  return <form className="space-y-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault(); void act(() => api.packageAction('recommend', { package_id: k.id, quote_id: q.quote_id, reason, single_source_reason: single }), onDone); }}>
    <p className="text-xs font-semibold">{t('التوصية بترسية', 'Recommend the award to')} {supplierName(q.supplier, isAr)} · v{q.version_no} · <AmountBlock amount={q.amount} compact /></p>
    <label className="grid gap-1 text-xs">{t('لماذا هذا المورد', 'Why this supplier')}<input className="form-input text-xs" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} required /></label>
    {onlyOne && <label className="grid gap-1 text-xs">{t('عرض واحد فقط: لماذا لم يُطلب غيره', 'Only one quote: why no other was sought')}<input className="form-input text-xs" value={single} maxLength={1000} onChange={(e) => setSingle(e.target.value)} /></label>}
    <Note>{t('يعتمد الترسيةَ شخصٌ غيرك وغير من رفع طلبات الحزمة.', 'Someone other than you and the package\'s requesters approves the award.')}</Note>
    <div className="flex flex-wrap gap-2"><button type="submit" className="app-secondary" disabled={busy}>{t('إرسال التوصية', 'Send the recommendation')}</button><button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button></div>
    <Refusal text={error} />
  </form>;
}

function PackagePanel({ id, onChanged }: { id: string; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const navigate = useNavigate();
  const { data: k, error, reload } = useProcLoad((a) => a.package(id), [id]);
  const ready = useProcLoad((a) => a.packages({}), []);
  const [mode, setMode] = useState<{ kind: 'edit' | 'quote' | 'adjust' | 'revise' | 'withdraw' | 'recommend' | 'reject' | 'withdraw_award' | 'cancel'; q?: ComparedQuote } | null>(null);
  const { busy, error: actError, act } = useAct();
  const done = async () => { setMode(null); await reload(); onChanged(); };
  if (error) return <Refusal text={error} />;
  if (!k) return <Loading />;
  const can = k.can!;
  return <div className="mt-3 space-y-3 border-t border-[#e3ccb866] pt-3 text-sm">
    <p className="text-xs text-charcoal/70">{k.project?.name ?? '—'} · {t('رمز التكلفة', 'Cost code')} <span dir="ltr">{k.cost_code ?? '—'}</span> · {k.requests.map((r) => r.number).join('، ')}</p>
    <Section title={t('النطاق', 'Scope')} actions={can.edit && <button type="button" className="app-secondary" onClick={() => setMode({ kind: 'edit' })}>{t('تغيير النطاق أو الطلبات', 'Change the scope or requests')}</button>}>
      <ul className="space-y-1 text-xs">{(k.scopes ?? []).map((s) => <li key={s.version} className={s.version === k.scope_version ? 'font-semibold' : 'text-charcoal/60'}>
        v{s.version} · {s.note ?? '—'} {s.file_id && <button type="button" className="underline" onClick={() => void api.openFile(s.file_id!)}>{t('الملف', 'file')}</button>} · {personName(s.by, isAr)}{s.reason ? ` · ${s.reason}` : ''}
      </li>)}</ul>
      {mode?.kind === 'edit' && <PackageForm existing={k} ready={ready.data?.ready_requests ?? []} onDone={done} onClose={() => setMode(null)} />}
    </Section>
    <Section title={t('المقارنة', 'Comparison')} actions={can.quote && <button type="button" className="app-secondary" onClick={() => setMode({ kind: 'quote' })}><Plus size={13} />{t('عرض مورد', 'Supplier quote')}</button>}>
      {mode?.kind === 'quote' && <QuoteForm k={k} onDone={done} onClose={() => setMode(null)} />}
      {mode?.kind === 'revise' && mode.q && <QuoteForm k={k} replaces={mode.q} onDone={done} onClose={() => setMode(null)} />}
      {mode?.kind === 'adjust' && mode.q && <AdjustForm q={mode.q} k={k} onDone={done} onClose={() => setMode(null)} />}
      {mode?.kind === 'recommend' && mode.q && <RecommendForm q={mode.q} k={k} onDone={done} onClose={() => setMode(null)} />}
      {mode?.kind === 'withdraw' && mode.q && <ReasonForm label={t('سبب سحب العرض', 'Why is the quote withdrawn?')} action={t('سحب', 'Withdraw')} onClose={() => setMode(null)}
        onSubmit={async (reason) => { await api.packageAction('quote_withdraw', { quote_id: mode.q!.quote_id, reason }); await done(); }} />}
      <Comparison k={k} onAdjust={(q) => setMode({ kind: 'adjust', q })} onRevise={(q) => setMode({ kind: 'revise', q })} onWithdraw={(q) => setMode({ kind: 'withdraw', q })} onRecommend={(q) => setMode({ kind: 'recommend', q })} />
    </Section>
    <Section title={t('الترسية', 'Award')}>
      {!k.award && <p className="text-xs text-charcoal/60">{t('لا توجد ترسية قائمة.', 'No live award.')}</p>}
      {k.award && <div className="space-y-1 text-xs">
        <p><Pill tone={k.award.status === 'approved' ? 'good' : 'warn'} text={word(AWARD_STATUS, k.award.status, isAr)} /> {supplierName(k.award.supplier, isAr)} · {t('عرض', 'quote')} v{k.award.quote_version} · {t('نطاق', 'scope')} v{k.award.scope_version}</p>
        <p>{t('السبب', 'Reason')}: {k.award.reason}{k.award.single_source ? ` · ${t('مصدر وحيد', 'Single source')}: ${k.award.single_source_reason ?? ''}` : ''}</p>
        <p>{t('أوصى بها', 'Recommended by')} {personName(k.award.recommended_by, isAr)}{k.award.decided_by ? ` · ${t('اعتمدها', 'approved by')} ${personName(k.award.decided_by, isAr)}` : ''}</p>
        <div className="flex flex-wrap gap-2">
          {can.decide_award && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.packageAction('award_decide', { award_id: k.award!.id, approve: true }), done)}>{t('اعتماد الترسية', 'Approve the award')}</button>}
          {can.decide_award && <button type="button" className="app-secondary" onClick={() => setMode({ kind: 'reject' })}>{t('رفض', 'Reject')}</button>}
          {can.withdraw_award && <button type="button" className="app-secondary" onClick={() => setMode({ kind: 'withdraw_award' })}>{t('سحب الترسية', 'Withdraw the award')}</button>}
          {can.draft_order && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.orderAction('draft', { package_id: k.id, request_key: procRequestKey() }), () => navigate('/procurement/orders'))}>
            {k.order ? t('تحديث مسودة الأمر بالترسية الجديدة', 'Bring the draft order onto the new award') : t('إعداد أمر الشراء', 'Draft the purchase order')}</button>}
        </div>
      </div>}
      {mode?.kind === 'reject' && <ReasonForm label={t('سبب الرفض', 'Why is it rejected?')} action={t('رفض', 'Reject')} onClose={() => setMode(null)}
        onSubmit={async (note) => { await api.packageAction('award_decide', { award_id: k.award!.id, approve: false, note }); await done(); }} />}
      {mode?.kind === 'withdraw_award' && <ReasonForm label={t('سبب سحب الترسية', 'Why is the award withdrawn?')} action={t('سحب', 'Withdraw')} onClose={() => setMode(null)}
        onSubmit={async (reason) => { await api.packageAction('award_withdraw', { award_id: k.award!.id, reason }); await done(); }} />}
      {(k.awards ?? []).filter((a) => a.status === 'void' || a.status === 'rejected').length > 0 && <ul className="space-y-1 text-xs text-charcoal/60">
        {(k.awards ?? []).filter((a) => a.status === 'void' || a.status === 'rejected').map((a) => <li key={a.id}>
          {word(AWARD_STATUS, a.status, isAr)} · {supplierName(a.supplier, isAr)} v{a.quote_version} · {a.void_reason ? word(AWARD_VOID, a.void_reason, isAr) : a.decision_note ?? ''}
        </li>)}</ul>}
    </Section>
    {(k.quote_history ?? []).length > 0 && <Section title={t('كل نسخ العروض', 'Every quote version')}>
      <ul className="space-y-1 text-xs">{(k.quote_history ?? []).map((q) => <li key={q.id}>
        {supplierName(q.supplier, isAr)} v{q.version_no} ({t('نطاق', 'scope')} v{q.scope_version}) · <Pill text={word(QUOTE_STATUS, q.status, isAr)} /> · <AmountBlock amount={q.amount} compact /> · <Day value={q.received_on} />
      </li>)}</ul>
    </Section>}
    <Section title={t('الملفات', 'Files')}><Files files={k.files} /></Section>
    <div className="flex flex-wrap gap-2">
      {can.cancel && <button type="button" className="app-secondary" onClick={() => setMode({ kind: 'cancel' })}>{t('إلغاء الحزمة', 'Cancel the package')}</button>}
      {can.history && <HistoryButton entity="package" id={k.id} />}
    </div>
    {mode?.kind === 'cancel' && <ReasonForm label={t('سبب الإلغاء (تعود الطلبات للانتظار)', 'Why is it cancelled? (its requests go back to waiting)')} action={t('إلغاء الحزمة', 'Cancel the package')} onClose={() => setMode(null)}
      onSubmit={async (reason) => { await api.packageAction('cancel', { id: k.id, version: k.version, reason }); await done(); }} />}
    <Refusal text={actError} />
  </div>;
}
