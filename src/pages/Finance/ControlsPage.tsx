/**
 * Finance → «الضوابط»: the company's Finance settings (budget basis, VAT rate offered, price tolerance,
 * closed-until date, the accounting export layout, switching Finance off), approval limits per role,
 * cost codes, and the change history. Each part opens by its own key; the database checks them again.
 */
import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { finRequestKey, type ExportColumn, type ExportLayout, type FinanceSettings } from '@/lib/finance/api';
import { BASIS, EXPORT_FIELDS, HISTORY_ACTION, HISTORY_ENTITY, word } from '@/lib/finance/labels';
import { money } from '@/lib/finance/money';
import { Empty, Field, Heading, Loading, Note, Pill, ReasonForm, Refusal, Section, day, nameOf, personName, useAct, useFinApi, useFinLoad, useIsAr, useT } from './parts';

function SettingsPanel({ s, onDone }: { s: FinanceSettings; onDone: () => Promise<void> }) {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr();
  const [f, setF] = useState({ budget_basis: s.budget_basis, default_vat_rate: s.default_vat_rate, price_tolerance: s.price_tolerance, closed_until: s.closed_until ?? '' });
  const [switching, setSwitching] = useState(false);
  const { busy, error, act } = useAct();
  return <Section title={t('الإعدادات', 'Settings')}>
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => {
      e.preventDefault();
      void act(() => api.saveSettings({ budget_basis: f.budget_basis, default_vat_rate: f.default_vat_rate, price_tolerance: f.price_tolerance, closed_until: f.closed_until || null }), onDone);
    }}>
      <Field label={t('أساس الميزانية', 'Budget basis')} hint={t('هل تُحسب الضريبة من الميزانية؟ يمكن لكل مشروع أن يختار غيره من صفحة تكاليفه.', 'Does VAT count against the budget? A project can choose otherwise.')}>
        <select className="form-input w-full text-xs" value={f.budget_basis} onChange={(e) => setF({ ...f, budget_basis: e.target.value as FinanceSettings['budget_basis'] })}>
          <option value="total">{word(BASIS, 'total', isAr)}</option><option value="before_vat">{word(BASIS, 'before_vat', isAr)}</option></select></Field>
      <Field label={t('نسبة الضريبة المقترحة %', 'VAT rate offered %')}><input className="form-input w-full text-xs" dir="ltr" inputMode="decimal" value={f.default_vat_rate} onChange={(e) => setF({ ...f, default_vat_rate: e.target.value })} /></Field>
      <Field label={t('هامش السعر المقبول (ر.س لكل وحدة)', 'Price tolerance (SAR per unit)')} hint={t('فرق سعر الوحدة عن الأمر الذي لا يوقف الفاتورة.', 'How far a unit price may exceed the order before the bill holds.')}>
        <input className="form-input w-full text-xs" dir="ltr" inputMode="decimal" value={f.price_tolerance} onChange={(e) => setF({ ...f, price_tolerance: e.target.value })} /></Field>
      <Field label={t('الفترة مقفلة حتى', 'Closed until')} hint={t('الترحيل بتاريخ قبله يُعلَّم ولا يُغيَّر تاريخه.', 'A posting dated before it is flagged; its date is never moved.')}>
        <input type="date" className="form-input w-full text-xs" value={f.closed_until} onChange={(e) => setF({ ...f, closed_until: e.target.value })} /></Field>
      <div className="sm:col-span-2"><button type="submit" className="app-button" disabled={busy || !s.can.settings}>{t('حفظ الإعدادات', 'Save settings')}</button></div>
    </form>
    <Refusal text={error} />
    <div className="flex flex-wrap items-center gap-2 border-t border-[#e3ccb855] pt-2 text-xs">
      <Pill tone={s.enabled ? 'good' : 'bad'} text={s.enabled ? t('المالية تعمل', 'Finance is on') : t('المالية متوقفة', 'Finance is off')} />
      <span className="text-charcoal/70">{t('عند الإيقاف تُسجّل الجهات المرسِلة موافقات المالية خارج التطبيق مع تاريخها.', 'While off, the sending workspaces record Finance\'s approvals from outside the app, with their date.')}</span>
      {s.can.settings && (s.enabled
        ? <button type="button" className="app-secondary" onClick={() => setSwitching(true)}>{t('إيقاف المالية', 'Switch Finance off')}</button>
        : <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.switchFinance(true, null), onDone)}>{t('تشغيل المالية', 'Switch Finance on')}</button>)}
    </div>
    {switching && <ReasonForm label={t('سبب الإيقاف', 'Why it is switched off')} action={t('إيقاف', 'Switch off')} onClose={() => setSwitching(false)}
      onSubmit={async (r) => { await api.switchFinance(false, r); setSwitching(false); await onDone(); }} />}
  </Section>;
}

function LimitsPanel({ s, onDone }: { s: FinanceSettings; onDone: () => Promise<void> }) {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr();
  const approvers = s.roles.filter((r) => r.approves);
  const [lim, setLim] = useState<Record<string, string>>(() => Object.fromEntries(approvers.map((r) => [r.key, s.approval_limits[r.key] ?? ''])));
  const { busy, error, act } = useAct();
  return <Section title={t('حدود اعتماد الفواتير', 'Bill approval limits')}>
    <p className="text-xs text-charcoal/70">{t('الحد على إجمالي الفاتورة شاملاً الضريبة. اتركه فارغاً لدور بلا حد.', 'The limit is on the bill\'s total including VAT. Leave it empty for a role with no limit.')}</p>
    {approvers.length === 0 ? <Empty text={t('لا أدوار تعتمد الفواتير.', 'No roles approve bills.')} /> : <form className="space-y-2" onSubmit={(e) => {
      e.preventDefault();
      void act(() => api.saveSettings({ approval_limits: Object.fromEntries(Object.entries(lim).filter(([, v]) => v.trim() !== '')) }), onDone);
    }}>
      {approvers.map((r) => <div key={r.key} className="flex flex-wrap items-end gap-2">
        <Field label={isAr ? r.name_ar : r.name_en} hint={s.approval_limits[r.key] ? `${t('الآن', 'Now')}: ${money(s.approval_limits[r.key], isAr)}` : t('الآن: بلا حد', 'Now: no limit')}>
          <input className="form-input w-44 text-xs" dir="ltr" inputMode="decimal" value={lim[r.key] ?? ''} disabled={!s.can.limits} onChange={(e) => setLim({ ...lim, [r.key]: e.target.value })} /></Field>
      </div>)}
      {s.can.limits && <button type="submit" className="app-button" disabled={busy}>{t('حفظ الحدود', 'Save limits')}</button>}
    </form>}
    <Refusal text={error} />
  </Section>;
}

function LayoutPanel({ s, onDone }: { s: FinanceSettings; onDone: () => Promise<void> }) {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr();
  const [layout, setLayout] = useState<ExportLayout>(s.export_layout);
  useEffect(() => setLayout(s.export_layout), [s.export_layout]);
  const { busy, error, act } = useAct();
  const cols = layout.columns;
  const setCols = (c: ExportColumn[]) => setLayout({ ...layout, columns: c });
  const move = (i: number, d: number) => { const c = [...cols]; const [x] = c.splice(i, 1); c.splice(i + d, 0, x!); setCols(c); };
  const unused = Object.keys(EXPORT_FIELDS).filter((k) => !cols.some((c) => c.key === k));
  return <Section title={t('تنسيق ملف التصدير', 'Export file layout')} actions={<Pill text={`v${s.export_layout.version}`} />}>
    <p className="text-xs text-charcoal/70">{t('يطابق ملف الاستيراد في نظامك المحاسبي: الأعمدة وعناوينها وترتيبها ونوع الملف وصيغة التاريخ. كل تغيير نسخة جديدة، وتبقى الدفعات السابقة بتنسيقها.', 'It matches your accounting system\'s import file: the columns, their headers and order, the file type and the date format. Each change is a new version; earlier batches keep theirs.')}</p>
    <form className="space-y-2" onSubmit={(e) => {
      e.preventDefault();
      void act(() => api.saveSettings({ export_layout: { file_type: layout.file_type, delimiter: layout.delimiter, date_format: layout.date_format, columns: layout.columns } }), onDone);
    }}>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label={t('نوع الملف', 'File type')}><select className="form-input w-full text-xs" value={layout.file_type} onChange={(e) => setLayout({ ...layout, file_type: e.target.value as ExportLayout['file_type'] })}>
          <option value="csv">CSV</option><option value="xlsx">Excel (XLSX)</option></select></Field>
        <Field label={t('صيغة التاريخ', 'Date format')}><select className="form-input w-full text-xs" value={layout.date_format} onChange={(e) => setLayout({ ...layout, date_format: e.target.value as ExportLayout['date_format'] })}>
          {(['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY', 'DD-MM-YYYY'] as const).map((d) => <option key={d} value={d}>{d}</option>)}</select></Field>
        {layout.file_type === 'csv' && <Field label={t('الفاصل', 'Delimiter')}><select className="form-input w-full text-xs" value={layout.delimiter} onChange={(e) => setLayout({ ...layout, delimiter: e.target.value })}>
          <option value=",">,</option><option value=";">;</option><option value={'\t'}>{t('مسافة جدولة', 'Tab')}</option></select></Field>}
      </div>
      <ul className="space-y-1">{cols.map((c, i) => <li key={c.key + i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2 text-xs">
        <span className="truncate">{word(EXPORT_FIELDS, c.key, isAr)}</span>
        <input className="form-input w-full text-xs" dir="ltr" value={c.header} maxLength={80} aria-label={t('عنوان العمود', 'Column header')}
          onChange={(e) => setCols(cols.map((x, j) => (j === i ? { ...x, header: e.target.value } : x)))} />
        <span className="flex gap-1">
          <button type="button" className="app-secondary" disabled={i === 0} aria-label={t('أعلى', 'Up')} onClick={() => move(i, -1)}><ArrowUp size={12} /></button>
          <button type="button" className="app-secondary" disabled={i === cols.length - 1} aria-label={t('أسفل', 'Down')} onClick={() => move(i, 1)}><ArrowDown size={12} /></button>
          <button type="button" className="app-secondary" disabled={cols.length <= 1} aria-label={t('حذف', 'Remove')} onClick={() => setCols(cols.filter((_, j) => j !== i))}><Trash2 size={12} /></button>
        </span>
      </li>)}</ul>
      {unused.length > 0 && <Field label={t('إضافة عمود', 'Add a column')}><select className="form-input w-64 max-w-full text-xs" value="" onChange={(e) => e.target.value && setCols([...cols, { key: e.target.value, header: EXPORT_FIELDS[e.target.value]![1] }])}>
        <option value="">{t('اختر', 'Choose')}</option>{unused.map((k) => <option key={k} value={k}>{word(EXPORT_FIELDS, k, isAr)}</option>)}</select></Field>}
      {s.can.settings && <button type="submit" className="app-button" disabled={busy}>{t('حفظ التنسيق', 'Save the layout')}</button>}
    </form>
    <Refusal text={error} />
  </Section>;
}

function CodesPanel() {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr();
  const { data, error, reload } = useFinLoad((a) => a.costCodes(true), []);
  const [f, setF] = useState({ code: '', name_ar: '', name_en: '' });
  const [key, setKey] = useState(() => finRequestKey('code'));
  const [retiring, setRetiring] = useState<string | null>(null);
  const { busy, error: actError, act } = useAct();
  if (error) return <Refusal text={error} />;
  if (!data) return <Loading />;
  return <Section title={t('بنود التكلفة', 'Cost codes')}>
    {data.can.manage && <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
      e.preventDefault();
      void act(() => api.saveCostCode(null, null, f, key), async () => { setF({ code: '', name_ar: '', name_en: '' }); setKey(finRequestKey('code')); await reload(); });
    }}>
      <Field label={t('الرمز', 'Code')}><input className="form-input w-28 text-xs" dir="ltr" value={f.code} maxLength={30} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} required /></Field>
      <Field label={t('الاسم بالعربية', 'Arabic name')}><input className="form-input w-44 text-xs" value={f.name_ar} onChange={(e) => setF({ ...f, name_ar: e.target.value })} /></Field>
      <Field label={t('الاسم بالإنجليزية', 'English name')}><input className="form-input w-44 text-xs" value={f.name_en} onChange={(e) => setF({ ...f, name_en: e.target.value })} /></Field>
      <button type="submit" className="app-button" disabled={busy}><Plus size={14} />{t('إضافة', 'Add')}</button>
    </form>}
    <p className="text-[11px] text-charcoal/60">{t('لا تُحذف البنود؛ تُوقف مع السبب.', 'Codes are never deleted, only retired with a reason.')}</p>
    <ul className="space-y-1">{data.codes.map((c) => <li key={c.id} className="flex flex-wrap items-center gap-2 text-xs">
      <strong dir="ltr">{c.code}</strong><span>{nameOf(c, isAr)}</span>{c.status === 'retired' && <Pill text={t('موقوف', 'Retired')} />}
      {c.retire_reason && <span className="text-charcoal/60">{c.retire_reason}</span>}
      {data.can.manage && (c.status === 'active'
        ? <button type="button" className="app-secondary" onClick={() => setRetiring(c.id)}>{t('إيقاف', 'Retire')}</button>
        : <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.saveCostCode(c.id, c.version ?? 1, { status: 'active' }), reload)}>{t('إعادة تفعيل', 'Make active')}</button>)}
      {retiring === c.id && <ReasonForm label={t('سبب الإيقاف', 'Why it is retired')} action={t('إيقاف', 'Retire')} onClose={() => setRetiring(null)}
        onSubmit={async (r) => { await api.saveCostCode(c.id, c.version ?? 1, { status: 'retired', retire_reason: r }); setRetiring(null); await reload(); }} />}
    </li>)}</ul>
    <Refusal text={actError} />
  </Section>;
}

function HistoryPanel() {
  const t = useT(); const isAr = useIsAr();
  const { data, error } = useFinLoad((a) => a.history(null, null), []);
  if (error) return <Refusal text={error} />;
  if (!data) return <Loading />;
  return <Section title={t('سجل التغييرات', 'Change history')}>
    {data.length === 0 ? <Empty text={t('لا تغييرات بعد.', 'No changes yet.')} /> : <ul className="space-y-0.5 text-xs">{data.map((h, i) => <li key={i} className="flex flex-wrap gap-2">
      <span className="text-charcoal/60">{day(h.at, isAr)}</span><span>{word(HISTORY_ENTITY, h.entity, isAr)}</span><strong>{word(HISTORY_ACTION, h.action, isAr)}</strong>
      <span>{personName(h.by, isAr)}</span>{h.reason && <span className="text-charcoal/70">· {h.reason}</span>}
    </li>)}</ul>}
  </Section>;
}

export default function ControlsPage() {
  const t = useT();
  const canSettings = useHas('finance', 'finance.settings');
  const canLimits = useHas('finance', 'finance.limits.manage');
  const canCodes = useHas('finance', 'finance.cost_codes.manage');
  const canHistory = useHas('finance', 'finance.history.view');
  const { data, error, loading, reload } = useFinLoad((a) => (canSettings || canLimits ? a.settings() : Promise.resolve(null)), [canSettings, canLimits]);
  return <section className="space-y-4" aria-label={t('الضوابط', 'Controls')}>
    <Heading eyebrow={t('المالية', 'FINANCE')} title={t('الضوابط', 'Controls')}
      text={t('إعدادات المالية وحدود الاعتماد وبنود التكلفة وتنسيق التصدير وسجل التغييرات.', 'Finance settings, approval limits, cost codes, the export layout and the change history.')}
      onReload={() => void reload()} loading={loading} />
    <Refusal text={error} />
    {(canSettings || canLimits) && !data && !error && <Loading />}
    {data && <div className="grid gap-3 lg:grid-cols-2">
      {canSettings && <SettingsPanel s={data} onDone={reload} />}
      {canLimits && <LimitsPanel s={data} onDone={reload} />}
      {canSettings && <div className="lg:col-span-2"><LayoutPanel s={data} onDone={reload} /></div>}
    </div>}
    {canSettings && data && (data.export_layout?.version ?? 1) <= 1 && <Note>{t('ينتظر التنسيق نموذج ملف الاستيراد من نظامكم المحاسبي؛ التنسيق الافتراضي ملف CSV بأعمدة شائعة.', 'The layout waits for a sample import file from your accounting system; the default is a CSV with common columns.')}</Note>}
    {canCodes && <CodesPanel />}
    {canHistory && <HistoryPanel />}
  </section>;
}
