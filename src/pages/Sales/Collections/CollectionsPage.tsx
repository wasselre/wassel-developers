/**
 * Sales → «التحصيل» (docs/sales/brokers-and-collections.md): everything due and overdue
 * in the caller's scope, by project and owner. The rows, statuses and totals all come
 * from one SQL implementation (app_collection_list); this page adds nothing up.
 * Opening it also creates the reminder tasks that have come due.
 */
import { useCallback, useContext, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Banknote, ExternalLink, Loader2, RefreshCw, Settings2, Wallet } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useHas } from '@/lib/access/useAccess';
import {
  CollectionsApiContext, INSTALMENT_STATUS_LABEL, INSTALMENT_STATUS_TONE,
  type CollectionFilters, type CollectionList, type CollectionRow, type CollectionWindow,
} from '@/lib/commerce/collections';
import { commerceError } from '@/lib/commerce/errors';
import { dayText, daysText, instalmentsText, sar } from '@/lib/commerce/format';
import { CollectionRulesPanel } from '@/pages/Sales/Brokers/RulesPanels';
import PaymentForm from './PaymentForm';

const WINDOWS: Array<{ key: CollectionWindow; ar: string; en: string }> = [
  { key: 'open', ar: 'كل المستحق', en: 'All due' },
  { key: 'overdue', ar: 'المتأخر', en: 'Overdue' },
  { key: 'next_30', ar: 'خلال ٣٠ يوماً', en: 'Next 30 days' },
];

export default function CollectionsPage() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(CollectionsApiContext);
  const canRules = useHas('sales', 'collections.settings');
  const canList = useHas('sales', 'collections.view');
  const [filters, setFilters] = useState<CollectionFilters>({ project: '', owner: '', window: 'open' });
  const [list, setList] = useState<CollectionList | null>(null);
  const [rows, setRows] = useState<CollectionRow[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showRules, setShowRules] = useState(false);

  const load = useCallback(async (offset = 0) => {
    setLoading(true);
    try {
      const next = await api.list(filters, offset);
      setList(next); setRows((old) => (offset ? [...old, ...next.rows] : next.rows)); setError('');
    } catch (e) { setError(commerceError(e, isAr)); }
    finally { setLoading(false); }
  }, [api, filters, isAr]);
  useEffect(() => { if (canList) void load(); }, [load, canList]);
  // Reminders run with the ops tick where it is scheduled; opening this page runs the same
  // idempotent step, so tasks do not wait for a schedule. A failure only delays them.
  useEffect(() => {
    if (canList) api.runReminders().catch((e: unknown) => { console.error('Collection reminders did not run', e); });
  }, [api, canList]);
  const set = (patch: Partial<CollectionFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const totals = list?.totals;

  return <section className="space-y-4" aria-label={t('التحصيل', 'Collections')}>
    <div className="app-work-heading">
      <div>
        <p className="app-eyebrow">{t('الدفعات المستحقة', 'INSTALMENTS DUE')}</p>
        <h2>{t('التحصيل', 'Collections')}</h2>
        <p>{list?.scope === 'all' || !list ? t('كل الدفعات المستحقة والمتأخرة.', 'Everything due and overdue.') : t('الدفعات المستحقة والمتأخرة لعملائك.', 'Everything due and overdue for your clients.')}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {canRules && <button type="button" className="app-secondary" aria-pressed={showRules} onClick={() => setShowRules((v) => !v)}><Settings2 size={14} />{t('القواعد', 'Rules')}</button>}
        {canList && <button type="button" className="app-secondary" onClick={() => void load()} disabled={loading}>{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}{t('تحديث', 'Refresh')}</button>}
      </div>
    </div>
    {showRules && <CollectionRulesPanel />}

    {canList && <>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" aria-label={t('الإجماليات', 'Totals')}>
        <Card label={t('متأخر', 'Overdue')} amount={sar(totals?.overdue_amount ?? 0, isAr)} note={instalmentsText(totals?.overdue_count ?? 0, isAr)} tone="text-red-700" />
        <Card label={t('مستحق', 'Due')} amount={sar(totals?.due_amount ?? 0, isAr)} note={instalmentsText(totals?.due_count ?? 0, isAr)} tone="text-[#6B4226]" />
        <Card label={t('المتبقي', 'Outstanding')} amount={sar(totals?.outstanding ?? 0, isAr)} note={totals?.next_due_date ? `${t('الأقرب', 'Next')}: ${dayText(totals.next_due_date, isAr)}` : t('لا شيء مستحق', 'Nothing due')} tone="text-[#6B4226]" />
        <Card label={t('المحصّل', 'Collected')} amount={sar(totals?.paid ?? 0, isAr)} note={`${t('من', 'of')} ${sar(totals?.scheduled ?? 0, isAr)}`} tone="text-emerald-700" />
      </div>

      <div className="app-toolbar flex-wrap">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('العرض', 'View')}>
          {WINDOWS.map((w) => <button key={w.key} type="button" role="tab" aria-selected={filters.window === w.key} onClick={() => set({ window: w.key })}
            className={`rounded-xl border px-3 py-2 text-xs ${filters.window === w.key ? 'border-[#6B4226] bg-[#6B4226] text-white' : 'border-[#e3ccb8aa] bg-white text-charcoal'}`}>{isAr ? w.ar : w.en}</button>)}
        </div>
        <select value={filters.project} onChange={(e) => set({ project: e.target.value })} aria-label={t('المشروع', 'Project')}>
          <option value="">{t('كل المشاريع', 'All projects')}</option>
          {list?.projects.map((p) => <option key={p.id} value={p.id}>{p.name ?? p.id}</option>)}
        </select>
        {list && list.scope !== 'own' && <select value={filters.owner} onChange={(e) => set({ owner: e.target.value })} aria-label={t('المسؤول', 'Owner')}>
          <option value="">{t('كل المسؤولين', 'All owners')}</option>
          {list.owners.map((o) => <option key={o.id} value={o.id}>{(isAr ? o.name_ar : o.name_en) ?? o.name_ar ?? o.id}</option>)}
        </select>}
      </div>

      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {!list && !error && <p className="flex items-center gap-2 text-sm text-charcoal/60"><Loader2 size={16} className="animate-spin" />{t('جارٍ التحميل…', 'Loading…')}</p>}
      {list && rows.length === 0 && <div className="app-empty"><Wallet size={28} /><p>{t('لا توجد دفعات في هذا العرض.', 'No instalments in this view.')}</p></div>}
      <ul className="grid gap-2" aria-label={t('قائمة الدفعات', 'Instalments list')}>
        {list && rows.map((r) => <Row key={r.id} r={r} isAr={isAr} list={list} onChanged={() => void load()} />)}
      </ul>
      {list && rows.length < list.total && <button type="button" className="app-secondary" disabled={loading} onClick={() => void load(rows.length)}>{t(`عرض المزيد (${rows.length} من ${list.total})`, `Show more (${rows.length} of ${list.total})`)}</button>}
    </>}
  </section>;
}

function Card({ label, amount, note, tone }: { label: string; amount: string; note: string; tone: string }) {
  return <div className="rounded-xl border border-[#e3ccb8aa] bg-white p-3">
    <small className="block text-[11px] text-charcoal/60">{label}</small>
    <strong className={`block text-base ${tone}`}>{amount}</strong>
    <small className="block text-[11px] text-charcoal/50">{note}</small>
  </div>;
}

function Row({ r, isAr, list, onChanged }: { r: CollectionRow; isAr: boolean; list: CollectionList; onChanged: () => void }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  const canRecord = useHas('sales', 'collections.record');
  const canDeals = useCanAccessPage('sw_deals');
  const [paying, setPaying] = useState(false);
  const owner = (isAr ? r.owner.name_ar : r.owner.name_en) ?? r.owner.name_ar;
  return <li className="space-y-2 rounded-xl border border-[#e3ccb866] bg-white p-3">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <span className="min-w-[180px] flex-1">
        <strong className="block text-sm text-[#6B4226]">{r.client.name ?? t('عميل', 'Client')}</strong>
        <small className="block text-xs text-charcoal/60">{[r.project.name, r.unit.number && t(`وحدة ${r.unit.number}`, `Unit ${r.unit.number}`)].filter(Boolean).join(' · ')}</small>
        {owner && <small className="block text-[11px] text-charcoal/50">{owner}</small>}
      </span>
      <span className="text-xs text-charcoal/70">{isAr ? r.label_ar : r.label_en}
        <small className="block text-[11px] text-charcoal/50">{t('تستحق', 'Due')} {dayText(r.due_date, isAr)}</small></span>
      <span className="text-xs text-charcoal/70">{sar(r.outstanding, isAr)}
        <small className="block text-[11px] text-charcoal/50">{Number(r.paid) > 0 ? `${t('سُدّد', 'Paid')} ${sar(r.paid, isAr)} ${t('من', 'of')} ${sar(r.amount, isAr)}` : sar(r.amount, isAr)}</small></span>
      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${INSTALMENT_STATUS_TONE[r.status]}`}>{INSTALMENT_STATUS_LABEL[r.status][isAr ? 0 : 1]}{r.status === 'overdue' ? ` · ${daysText(r.days_late, isAr)}` : ''}</span>
      {canRecord && <button type="button" className="app-secondary" onClick={() => setPaying((v) => !v)}><Banknote size={13} />{t('تسجيل دفعة', 'Record payment')}</button>}
      {canDeals && <button type="button" className="app-secondary" onClick={() => navigate(`/sales-workspace/deals?deal=${r.reservation_id}`)}><ExternalLink size={13} />{t('فتح الصفقة', 'Open the deal')}</button>}
    </div>
    {paying && <PaymentForm isAr={isAr} reservation={r.reservation_id} instalment={r.id} outstanding={r.outstanding} rules={list.rules} onClose={() => setPaying(false)} onDone={() => { setPaying(false); onChanged(); }} />}
  </li>;
}
