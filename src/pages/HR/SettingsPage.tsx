/**
 * HR → «الإعدادات»: the workspace's switch (with a reason to switch off), the leave year, the
 * weekly rest days, public holidays, the checklist templates (hr.settings); and the leave policy
 * table, each row with its article, edited with hr.leave.policies. Whether a leave type counts
 * calendar or working days is a setting per type, because the law does not say.
 */
import { useContext, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { HrApiContext, type Row } from '@/lib/hr/api';
import { COUNTING, PAY, word } from '@/lib/hr/labels';
import { dayText, daysText, momentText, monthsText } from '@/lib/hr/format';
import { useHas } from '@/lib/access/useAccess';
import { Field, Heading, HistoryList, Loading, Note, Pill, ReasonForm, Refusal, Section, personName, text, useAct, useHrLoad, useIsAr, useT } from './parts';

const DAYS: Array<[number, string, string]> = [[7, 'الأحد', 'Sunday'], [1, 'الاثنين', 'Monday'], [2, 'الثلاثاء', 'Tuesday'], [3, 'الأربعاء', 'Wednesday'],
  [4, 'الخميس', 'Thursday'], [5, 'الجمعة', 'Friday'], [6, 'السبت', 'Saturday']];

export default function SettingsPage() {
  const t = useT();
  const { data, error, loading, reload } = useHrLoad((a) => a.settings(), []);
  const policies = useHas('hr', 'hr.leave.policies');
  const history = useHas('hr', 'hr.history.view');
  const can = (data?.can ?? {}) as Record<string, boolean>;
  return <section className="space-y-4" aria-label={t('الإعدادات', 'Settings')}>
    <Heading title={t('إعدادات الموارد البشرية', 'HR settings')} onReload={() => void reload()} loading={loading} />
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && can.edit && <Switch data={data} onChanged={() => void reload()} />}
    {data && can.edit && <General data={data} onChanged={() => void reload()} />}
    {data && can.edit && <Templates data={data} onChanged={() => void reload()} />}
    {policies && <Policies />}
    {history && <Section title={t('سجل الإعدادات والسياسة', 'Settings and policy history')}><HistoryList entity="settings" id={null} /></Section>}
  </section>;
}

function Switch({ data, onChanged }: { data: Row; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const [off, setOff] = useState(false);
  const { busy, error, act } = useAct();
  const on = data.enabled !== false;
  const sw = data.switch as Row | null;
  return <Section title={t('تشغيل مساحة العمل', 'Workspace switch')}>
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Pill tone={on ? 'good' : 'warn'} text={on ? t('تعمل', 'On') : t('متوقفة', 'Off')} />
      {sw?.changed_at ? <span className="text-xs text-charcoal/60">{momentText(String(sw.changed_at), isAr)} · {personName(sw.changed_by as Row | null, isAr)}{sw.reason ? ` · «${text(sw.reason)}»` : ''}</span> : null}
      {on ? <button type="button" className="app-secondary" onClick={() => setOff(true)}>{t('إيقاف', 'Switch off')}</button>
        : <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.saveSettings({}, true, null), onChanged)}>{t('تشغيل', 'Switch on')}</button>}
    </div>
    {off && <ReasonForm label={t('لماذا تتوقف الموارد البشرية؟', 'Why is HR switched off?')} action={t('إيقاف', 'Switch off')} onClose={() => setOff(false)}
      onSubmit={async (reason) => { await api.saveSettings({}, false, reason); setOff(false); onChanged(); }} />}
    <p className="text-[11px] text-charcoal/60">{t('وهي متوقفة تبقى القراءة متاحة وتنتظر التغييرات.', 'While it is off, reading works and changes wait.')}</p>
    <Refusal text={error} />
  </Section>;
}

function General({ data, onChanged }: { data: Row; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const [year, setYear] = useState(String(data.leave_year ?? 'hire_date'));
  const [weekend, setWeekend] = useState<number[]>(((data.weekend as number[]) ?? [5, 6]).map(Number));
  const [fixed, setFixed] = useState(data.fixed_holidays !== false);
  const [holidays, setHolidays] = useState<Row[]>(((data.holidays as Row[]) ?? []).map((h) => ({ ...h })));
  const { busy, error, act } = useAct();
  useEffect(() => { setHolidays(((data.holidays as Row[]) ?? []).map((h) => ({ ...h }))); }, [data.holidays]);
  const setH = (i: number, k: string, v: string) => setHolidays((x) => x.map((h, j) => (j === i ? { ...h, [k]: v } : h)));
  return <Section title={t('الإجازات والعطل', 'Leave and holidays')}>
    <form className="space-y-3" onSubmit={(e) => {
      e.preventDefault();
      void act(() => api.saveSettings({ leave_year: year, weekend, fixed_holidays: fixed, holidays: holidays.map((h) => ({ ...h, to: h.to || h.from })) }), onChanged);
    }}>
      <Field label={t('سنة الإجازة', 'Leave year')}><select className="form-input max-w-xs text-xs" value={year} onChange={(e) => setYear(e.target.value)}>
        <option value="hire_date">{t('من تاريخ بداية خدمة كل موظف', 'From each person\'s start date')}</option>
        <option value="calendar">{t('السنة الميلادية', 'The calendar year')}</option></select></Field>
      <div className="space-y-1 text-xs"><p>{t('أيام الراحة الأسبوعية', 'Weekly rest days')}</p>
        <div className="flex flex-wrap gap-3">{DAYS.map(([n, ar, en]) => <label key={n} className="flex items-center gap-1">
          <input type="checkbox" checked={weekend.includes(n)} onChange={(e) => setWeekend((w) => (e.target.checked ? [...w, n] : w.filter((x) => x !== n)))} />{isAr ? ar : en}</label>)}</div></div>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={fixed} onChange={(e) => setFixed(e.target.checked)} />
        {t('يوم التأسيس (22 فبراير) واليوم الوطني (23 سبتمبر) كل سنة', 'Founding Day (22 February) and National Day (23 September) every year')}</label>
      <div className="space-y-1 text-xs">
        <p>{t('عطل بتاريخها (عيد الفطر 4 أيام وعيد الأضحى 4 أيام، حسب التقويم الهجري كل سنة، وأي يوم تعويض)', 'Dated holidays (Eid al-Fitr 4 days and Eid al-Adha 4 days, by the Hijri calendar each year, and any day in lieu)')}</p>
        {holidays.map((h, i) => <div key={i} className="flex flex-wrap items-end gap-2">
          <input type="date" className="form-input text-xs" value={text(h.from)} onChange={(e) => setH(i, 'from', e.target.value)} aria-label={t('من', 'From')} required />
          <input type="date" className="form-input text-xs" value={text(h.to)} min={text(h.from)} onChange={(e) => setH(i, 'to', e.target.value)} aria-label={t('إلى', 'To')} />
          <input className="form-input min-w-0 flex-1 text-xs" value={text(h.name_ar)} placeholder={t('الاسم بالعربية', 'Name in Arabic')} onChange={(e) => setH(i, 'name_ar', e.target.value)} required />
          <input className="form-input min-w-0 flex-1 text-xs" value={text(h.name_en)} placeholder={t('الاسم بالإنجليزية', 'Name in English')} onChange={(e) => setH(i, 'name_en', e.target.value)} required />
          <button type="button" className="app-secondary" aria-label={t('حذف', 'Remove')} onClick={() => setHolidays((x) => x.filter((_, j) => j !== i))}><Trash2 size={13} /></button>
        </div>)}
        <button type="button" className="app-secondary" onClick={() => setHolidays((x) => [...x, { from: '', to: '', name_ar: '', name_en: '' }])}><Plus size={13} />{t('عطلة', 'Holiday')}</button>
      </div>
      <Note>{t('العطل داخل الإجازة السنوية تمددها ولا تُحسب منها. إذا وافقت العطلة يوم راحة أضف يوم التعويض هنا.',
        'Holidays inside annual leave extend it and are not counted. When a holiday falls on a rest day, add its day in lieu here.')}</Note>
      <button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button>
      <Refusal text={error} />
    </form>
    {holidays.length > 0 && <p className="text-[11px] text-charcoal/50">{holidays.map((h) => `${text(isAr ? h.name_ar : h.name_en)} ${dayText(text(h.from), isAr)}`).join(' · ')}</p>}
  </Section>;
}

function Templates({ data, onChanged }: { data: Row; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const kinds: Array<[string, string, string]> = [['joining_tasks', 'قائمة الانضمام', 'Joining checklist'], ['leaving_tasks', 'قائمة المغادرة', 'Leaving checklist'], ['change_tasks', 'قائمة التغيير', 'Change checklist']];
  const [kind, setKind] = useState('joining_tasks');
  const [items, setItems] = useState<Row[]>([]);
  const { busy, error, act } = useAct();
  useEffect(() => { setItems(((data[kind] as Row[]) ?? []).map((x) => ({ ...x }))); }, [data, kind]);
  const setI = (i: number, k: string, v: unknown) => setItems((x) => x.map((it, j) => (j === i ? { ...it, [k]: v } : it)));
  return <Section title={t('بنود القوائم', 'Checklist items')} actions={<select className="form-input text-xs" value={kind} onChange={(e) => setKind(e.target.value)}>
    {kinds.map(([k, ar, en]) => <option key={k} value={k}>{isAr ? ar : en}</option>)}</select>}>
    <form className="space-y-2" onSubmit={(e) => {
      e.preventDefault();
      const clean = items.map((it, i) => ({ key: text(it.key) || `item_${i + 1}`, title_ar: text(it.title_ar), title_en: text(it.title_en), required: Boolean(it.required), evidence: Boolean(it.evidence) }));
      void act(() => api.saveSettings({ [kind]: clean }), onChanged);
    }}>
      {items.map((it, i) => <div key={i} className="flex flex-wrap items-center gap-2 text-xs">
        <input className="form-input min-w-0 flex-1 text-xs" value={text(it.title_ar)} placeholder={t('البند بالعربية', 'Item in Arabic')} onChange={(e) => setI(i, 'title_ar', e.target.value)} required />
        <input className="form-input min-w-0 flex-1 text-xs" value={text(it.title_en)} placeholder={t('البند بالإنجليزية', 'Item in English')} onChange={(e) => setI(i, 'title_en', e.target.value)} required />
        <label className="flex items-center gap-1"><input type="checkbox" checked={Boolean(it.required)} onChange={(e) => setI(i, 'required', e.target.checked)} />{t('مطلوب', 'Required')}</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={Boolean(it.evidence)} onChange={(e) => setI(i, 'evidence', e.target.checked)} />{t('إثبات', 'Evidence')}</label>
        <button type="button" className="app-secondary" aria-label={t('حذف', 'Remove')} onClick={() => setItems((x) => x.filter((_, j) => j !== i))}><Trash2 size={13} /></button>
      </div>)}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="app-secondary" onClick={() => setItems((x) => [...x, { key: `item_${x.length + 1}_${Date.now() % 10000}`, title_ar: '', title_en: '', required: true, evidence: false }])}><Plus size={13} />{t('بند', 'Item')}</button>
        <button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button>
      </div>
      <p className="text-[11px] text-charcoal/60">{t('تُضاف تلقائياً بنود حساب الدخول والمراجعة القانونية وحزمة آخر شهر حين تلزم.', 'The sign-in, Legal review and last-month pay pack items are added by themselves when needed.')}</p>
      <Refusal text={error} />
    </form>
  </Section>;
}

function Policies() {
  const t = useT();
  const isAr = useIsAr();
  const { data, error, reload } = useHrLoad((a) => a.leaveTypes(), []);
  const [open, setOpen] = useState<string | null>(null);
  return <Section title={t('سياسة الإجازات', 'Leave policy')}>
    <Note>{t('القيم الافتراضية من نظام العمل ولائحته التنفيذية (تعديلات 1446هـ). يُعدَّل كل سطر وتبقى مادته؛ يُحفظ ما كان عليه في السجل.',
      'The defaults come from the Labour Law and its executive regulations (2024 amendments). Every row can be edited and keeps its article; what it was stays in the history.')}</Note>
    <Refusal text={error} />
    {!data && !error && <Loading />}
    <ul className="space-y-2">{data?.map((lt) => <li key={String(lt.key)} className="min-w-0 rounded-lg border border-[#e3ccb844] p-2 text-xs">
      <button type="button" className="flex w-full flex-wrap items-center gap-2 text-start" onClick={() => setOpen(open === lt.key ? null : String(lt.key))} aria-expanded={open === lt.key}>
        <strong className="text-[#6B4226]">{text(isAr ? lt.name_ar : lt.name_en)}</strong>
        <span>{[Number(lt.length_months) ? monthsText(Number(lt.length_months), isAr) : '', Number(lt.length_days) ? daysText(Number(lt.length_days), isAr) : '']
          .filter(Boolean).join(isAr ? ' و' : ' and ')}</span>
        <Pill text={word(PAY, String(lt.pay), isAr)} /><Pill text={word(COUNTING, String(lt.counting), isAr)} />
        <span className="text-charcoal/60">{t('المادة', 'Article')} {text(lt.article)}</span>
        {!lt.active && <Pill tone="warn" text={t('موقوف', 'Off')} />}
      </button>
      <p className="mt-1 text-charcoal/70">{text(isAr ? lt.conditions_ar : lt.conditions_en)}</p>
      {open === lt.key && <PolicyForm type={lt} onDone={() => { setOpen(null); void reload(); }} />}
    </li>)}</ul>
  </Section>;
}

function PolicyForm({ type, onDone }: { type: Row; onDone: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const [f, setF] = useState<Record<string, string>>({
    name_ar: text(type.name_ar), name_en: text(type.name_en), length_months: text(type.length_months), length_days: text(type.length_days),
    pay: text(type.pay), counting: text(type.counting), article: text(type.article), conditions_ar: text(type.conditions_ar), conditions_en: text(type.conditions_en),
  });
  const [active, setActive] = useState(Boolean(type.active));
  const [rules, setRules] = useState(JSON.stringify(type.rules ?? {}, null, 1));
  const [local, setLocal] = useState('');
  const { busy, error, act } = useAct();
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  return <form className="mt-2 grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => {
    e.preventDefault();
    let parsed: unknown;
    try { parsed = JSON.parse(rules); } catch { setLocal(t('القواعد ليست JSON صحيحاً.', 'The rules are not valid JSON.')); return; }
    setLocal('');
    void act(() => api.saveLeaveType(String(type.key), Number(type.version), { ...f, active, rules: parsed }), onDone);
  }}>
    <Field label={t('الاسم بالعربية', 'Name in Arabic')}><input className="form-input text-xs" value={f.name_ar} onChange={(e) => set('name_ar', e.target.value)} /></Field>
    <Field label={t('الاسم بالإنجليزية', 'Name in English')}><input className="form-input text-xs" value={f.name_en} onChange={(e) => set('name_en', e.target.value)} /></Field>
    <Field label={t('المادة', 'Article')}><input className="form-input text-xs" value={f.article} onChange={(e) => set('article', e.target.value)} /></Field>
    <Field label={t('المدة: أشهر', 'Length: months')}><input type="number" min={0} max={12} className="form-input text-xs" value={f.length_months} onChange={(e) => set('length_months', e.target.value)} /></Field>
    <Field label={t('المدة: أيام', 'Length: days')}><input type="number" min={0} max={366} className="form-input text-xs" value={f.length_days} onChange={(e) => set('length_days', e.target.value)} /></Field>
    <Field label={t('الأجر', 'Pay')}><select className="form-input text-xs" value={f.pay} onChange={(e) => set('pay', e.target.value)}>
      {['full', 'tiered', 'none', 'conditional'].map((k) => <option key={k} value={k}>{word(PAY, k, isAr)}</option>)}</select></Field>
    <Field label={t('طريقة العد', 'Counting')}><select className="form-input text-xs" value={f.counting} onChange={(e) => set('counting', e.target.value)}>
      {['calendar', 'working'].map((k) => <option key={k} value={k}>{word(COUNTING, k, isAr)}</option>)}</select></Field>
    <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />{t('متاح للطلب', 'Can be asked for')}</label>
    <Field label={t('الشروط بالعربية', 'Conditions in Arabic')} wide><textarea className="form-input text-xs" rows={2} value={f.conditions_ar} onChange={(e) => set('conditions_ar', e.target.value)} /></Field>
    <Field label={t('الشروط بالإنجليزية', 'Conditions in English')} wide><textarea className="form-input text-xs" rows={2} value={f.conditions_en} onChange={(e) => set('conditions_en', e.target.value)} /></Field>
    <Field label={t('القواعد (للمختص)', 'Rules (for a specialist)')} wide><textarea className="form-input font-mono text-[11px]" dir="ltr" rows={3} value={rules} onChange={(e) => setRules(e.target.value)} /></Field>
    <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button>
      <button type="button" className="app-secondary" onClick={onDone}>{t('إغلاق', 'Close')}</button></div>
    <div className="sm:col-span-2 lg:col-span-3"><Refusal text={local || error} /></div>
  </form>;
}
