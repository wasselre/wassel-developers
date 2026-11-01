/**
 * «كل المتابعات» tab in My Work: every follow-up the user can see — done,
 * current and upcoming — with the page search (client name, phone, notes) and
 * filters for when, status, type, rep, result and date range.
 */
import { useMemo, useState } from 'react';
import { ArrowUpRight, RotateCcw, UserRound } from 'lucide-react';
import type { AppRecord, User } from '@/types';
import { getFollowUpTypeConfig, getOutcome } from '@/lib/salesProcess';
import { withReturnTo } from '@/lib/navigation/returnOrigin';
import { useCollectionPagination } from '@/lib/records/useCollectionPagination';
import CollectionPager from '@/components/ui/CollectionPager';
import { buildFollowupRows, countByWhen, EMPTY_FILTERS, filterFollowupRows, type FollowupFilters, type FollowupRow } from '../lib/allFollowups';

const RETURN_TO = '/sales-workspace/work-queue';
const STATUS: Record<string, [string, string, string]> = {
  open: ['مفتوحة', 'Open', 'bg-sky-50 text-sky-800'], in_progress: ['قيد التنفيذ', 'In progress', 'bg-sky-50 text-sky-800'],
  completed: ['مكتملة', 'Completed', 'bg-emerald-50 text-emerald-800'], cancelled: ['ملغاة', 'Cancelled', 'bg-stone-100 text-stone-600'],
  skipped: ['متخطاة', 'Skipped', 'bg-stone-100 text-stone-600'],
};
const WHEN: Array<[FollowupFilters['when'], string, string]> = [
  ['all', 'الكل', 'All'], ['past', 'السابقة', 'Past'], ['current', 'الحالية', 'Current'], ['upcoming', 'القادمة', 'Upcoming'],
];
const fmt = (iso: string | null, isAr: boolean) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB',
  { timeZone: 'Asia/Riyadh', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

export default function AllFollowupsList({ followups, clients, users, now, search, isAr, navigate }: {
  followups: AppRecord[]; clients: ReadonlyMap<string, AppRecord>; users: User[]; now: number; search: string; isAr: boolean; navigate: (to: string) => void;
}) {
  const [f, setF] = useState<FollowupFilters>(EMPTY_FILTERS);
  const set = <K extends keyof FollowupFilters>(k: K, v: FollowupFilters[K]) => setF((p) => ({ ...p, [k]: v }));
  const rows = useMemo(() => buildFollowupRows(followups, clients, now), [followups, clients, now]);
  const filters = { ...f, search };
  const visible = useMemo(() => filterFollowupRows(rows, filters), [rows, JSON.stringify(filters)]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => countByWhen(filterFollowupRows(rows, { ...filters, when: 'all' })), [rows, JSON.stringify(filters)]); // eslint-disable-line react-hooks/exhaustive-deps
  const page = useCollectionPagination(visible, JSON.stringify([filters, isAr]));

  const userName = (id: string | null) => {
    const u = id ? users.find((x) => x.id === id) : undefined;
    return u ? (isAr ? u.name_ar || u.name_en : u.name_en || u.name_ar) || u.email : '';
  };
  const typeLabel = (k: string | null) => { const c = getFollowUpTypeConfig(k); return c ? (isAr ? c.label_ar : c.label_en) : k ?? ''; };
  const resultLabel = (v: string | null) => { const o = getOutcome(v); return o ? (isAr ? o.label_ar : o.label_en) : v ?? ''; };
  const options = useMemo(() => ({
    types: [...new Set(rows.map((r) => r.typeKey).filter(Boolean) as string[])].sort((a, b) => typeLabel(a).localeCompare(typeLabel(b))),
    reps: [...new Set(rows.map((r) => r.repId).filter(Boolean) as string[])].sort((a, b) => userName(a).localeCompare(userName(b))),
    results: [...new Set(rows.map((r) => r.result).filter(Boolean) as string[])].sort((a, b) => resultLabel(a).localeCompare(resultLabel(b))),
  }), [rows, users, isAr]); // eslint-disable-line react-hooks/exhaustive-deps
  const filtered = JSON.stringify(f) !== JSON.stringify(EMPTY_FILTERS);
  const t = (ar: string, en: string) => (isAr ? ar : en);

  return <div className="app-all-followups">
    <div className="app-af-when" role="group" aria-label={t('متى', 'When')}>
      {WHEN.map(([k, ar, en]) => <button key={k} type="button" aria-pressed={f.when === k} className={f.when === k ? 'active' : ''} onClick={() => set('when', k)}>
        {isAr ? ar : en}{k !== 'all' && <b>{counts[k]}</b>}</button>)}
    </div>
    <div className="app-af-filters">
      <label>{t('الحالة', 'Status')}<select value={f.status} onChange={(e) => set('status', e.target.value as FollowupFilters['status'])}>
        <option value="all">{t('الكل', 'All')}</option><option value="open">{t('مفتوحة', 'Open')}</option>
        <option value="completed">{t('مكتملة', 'Completed')}</option><option value="cancelled">{t('ملغاة', 'Cancelled')}</option></select></label>
      <label>{t('النوع', 'Type')}<select value={f.type} onChange={(e) => set('type', e.target.value)}>
        <option value="">{t('كل الأنواع', 'All types')}</option>{options.types.map((k) => <option key={k} value={k}>{typeLabel(k)}</option>)}</select></label>
      <label>{t('الموظف', 'Rep')}<select value={f.rep} onChange={(e) => set('rep', e.target.value)}>
        <option value="">{t('الكل', 'Everyone')}</option><option value="-">{t('بلا موظف', 'Unassigned')}</option>
        {options.reps.map((id) => <option key={id} value={id}>{userName(id) || id.slice(0, 8)}</option>)}</select></label>
      <label>{t('النتيجة', 'Result')}<select value={f.result} onChange={(e) => set('result', e.target.value)}>
        <option value="">{t('كل النتائج', 'All results')}</option>{options.results.map((v) => <option key={v} value={v}>{resultLabel(v)}</option>)}</select></label>
      <label>{t('من تاريخ', 'From')}<input type="date" value={f.from} onChange={(e) => set('from', e.target.value)} /></label>
      <label>{t('إلى تاريخ', 'To')}<input type="date" value={f.to} onChange={(e) => set('to', e.target.value)} /></label>
      {filtered && <button type="button" className="app-af-reset" onClick={() => setF(EMPTY_FILTERS)}><RotateCcw size={14} />{t('مسح الفلاتر', 'Clear filters')}</button>}
    </div>
    <p className="app-af-count" role="status">{t(`${visible.length} متابعة`, `${visible.length} follow-up${visible.length === 1 ? '' : 's'}`)}</p>
    <CollectionPager pagination={page} isAr={isAr} />
    <ul className="app-af-list">{visible.length ? page.items.map((r: FollowupRow) => {
      const st = STATUS[r.status] ?? STATUS.open!;
      return <li key={r.id}>
        <button type="button" className="app-af-main" onClick={() => navigate(withReturnTo(`/model/followups/${r.id}`, RETURN_TO))}>
          <span className="app-af-top">
            <strong>{r.clientName || t('عميل', 'Client')}</strong>
            {r.phone && <span dir="ltr" className="app-af-phone">{r.phone}</span>}
            <span className={`app-af-status ${st[2]}`}>{isAr ? st[0] : st[1]}</span>
            {r.badge && <span className="rounded-full bg-copper px-2.5 py-0.5 text-xs font-bold text-white">{r.badge}</span>}
          </span>
          <span className="app-af-meta">
            <span className="font-semibold text-copper">{typeLabel(r.typeKey)}</span>
            <span>{r.when === 'past' ? t('تمت ', 'Done ') : t('الموعد ', 'Due ')}{fmt(r.dateISO, isAr)}</span>
            {r.repId && <span><UserRound size={12} className="inline" /> {userName(r.repId)}</span>}
            {r.result && <span className="app-chip">{resultLabel(r.result)}</span>}
          </span>
          {r.notes && <small className="app-af-notes">{r.notes}</small>}
        </button>
        {r.clientId && <button type="button" className="app-af-client" aria-label={t('فتح العميل', 'Open client')} title={t('فتح العميل', 'Open client')}
          onClick={() => navigate(withReturnTo(`/model/clients/${r.clientId}`, RETURN_TO))}><ArrowUpRight size={16} /></button>}
      </li>;
    }) : <li className="app-af-empty">{t('لا توجد متابعات تطابق البحث والفلاتر.', 'No follow-ups match the search and filters.')}</li>}</ul>
  </div>;
}
