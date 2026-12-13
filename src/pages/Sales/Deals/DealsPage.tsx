/**
 * Sales → «الصفقات» (docs/sales/deals.md): every reservation from the request
 * to the keys handover, grouped by stage, with what each one waits for. Agents
 * see their own clients' deals; whoever manages reservations sees all
 * (app_deals). A row opens the deal panel; ?deal=<id> opens it from a link. Each stage's count is
 * exactly the list its chip shows under the other filters. Reservation requests from the company
 * website sit above, for whoever holds reservation_requests.view (docs/sales/lead-to-keys.md).
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { canReturn } from '@/components/ui/standard/useBackWithState';
import { latin, restoreRowFocus } from '@/pages/Sales/Brokers/brokersStandard';
import { AlertTriangle, Handshake, Loader2, RefreshCw } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { signDownloadUrl, uploadFile } from '@/lib/files/client';
import {
  arabicDays, CARD_FLAGS, DealsApiContext, dealFlags, dealLines, dealStage, daysSince, DEFAULT_FILTERS, FLAG_LABEL, filterDeals, lastMoveAt, money, stageCounts, STAGE_LABEL,
  type DealFilters, type DealRow, type DealsList, type DealStage,
} from '@/lib/deals/deals';
import DealPanel, { type DealFiles } from './DealPanel';
import ReservationRequests from './ReservationRequests';

const defaultFiles: DealFiles = {
  upload: async (file, reservation) => (await uploadFile(file, { modelId: reservation.model_id, recordId: reservation.id })).id,
  open: async (fileId) => { window.open((await signDownloadUrl(fileId)).url, '_blank', 'noopener'); },
};
const SHOWN: Array<DealStage | 'open'> = ['open', 'requested', 'confirmed', 'financing', 'transfer', 'handover', 'completed', 'refund', 'closed'];

export default function DealsPage({ files = defaultFiles }: { files?: DealFiles }) {
  const api = useContext(DealsApiContext);
  const isAr = useAppStore((s) => s.language) === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [list, setList] = useState<DealsList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState<DealFilters>(DEFAULT_FILTERS);
  const [params, setParams] = useSearchParams();
  const openId = params.get('deal');
  const seesRequests = useHas('sales', 'reservation_requests.view');
  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    try { setList(await api.list()); setError(null); setVersion((v) => v + 1); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);

  const rows = list?.deals ?? [];
  const now = new Date();
  const counts = useMemo(() => stageCounts(rows, new Date(), filters), [rows, filters]);
  const shown = useMemo(() => filterDeals(rows, filters), [rows, filters]);
  const projects = useMemo(() => uniq(rows.map((d) => [d.project.id, d.project.name] as const)), [rows]);
  const agents = useMemo(() => uniq(rows.map((d) => [d.sales_rep.id, isAr ? d.sales_rep.name_ar : d.sales_rep.name_en ?? d.sales_rep.name_ar] as const)), [rows, isAr]);
  const open = rows.find((d) => d.id === openId) ?? null;
  // C1: opening a deal adds a history entry, so the phone's back returns to the list; the in-page back goes back to
  // that entry when this page pushed it, and otherwise (a deal opened from a link) opens the list directly.
  const navigate = useNavigate();
  const pushed = useRef(false);
  const lastOpened = useRef('');
  const setOpen = (id: string | null) => {
    if (id) {
      pushed.current = true;
      lastOpened.current = rows.find((d) => d.id === id)?.client.name ?? '';
      setParams((p) => { const n = new URLSearchParams(p); n.set('deal', id); return n; });
      return;
    }
    if (pushed.current && canReturn()) { pushed.current = false; navigate(-1); return; }
    pushed.current = false;
    setParams((p) => { const n = new URLSearchParams(p); n.delete('deal'); return n; }, { replace: true });
  };
  // C2: back on the list puts focus on the deal that was open, unless the person already moved focus.
  useEffect(() => {
    if (openId || !lastOpened.current) return;
    const name = lastOpened.current;
    lastOpened.current = '';
    restoreRowFocus(name);
  }, [openId]);
  const set = (patch: Partial<DealFilters>) => setFilters((f) => ({ ...f, ...patch }));

  if (open) return <DealPanel row={open} isAr={isAr} files={files} onClose={() => setOpen(null)} onChanged={() => void load()} />;

  return (
    <section className="space-y-4" aria-label={t('الصفقات', 'Deals')}>
      <div className="app-work-heading">
        <div>
          <p className="app-eyebrow">{t('من الحجز حتى التسليم', 'FROM RESERVATION TO HANDOVER')}</p>
          <h2>{t('الصفقات', 'Deals')}</h2>
          <p>{list?.can_manage ? t('كل حجوزات المبيعات وما تنتظره كل صفقة.', 'Every reservation in Sales and what each deal waits for.') : t('حجوزات عملائك وما تنتظره كل صفقة.', 'Your clients’ reservations and what each deal waits for.')}</p>
        </div>
        <button type="button" className="app-secondary" onClick={() => void load()} disabled={loading}>
          {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}{t('تحديث', 'Refresh')}</button>
      </div>

      {seesRequests && <ReservationRequests isAr={isAr} version={version} onOpenDeal={(id) => setOpen(id)} onChanged={() => void load()} />}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('مراحل الصفقات', 'Deal stages')}>
        {SHOWN.map((s) => <button key={s} type="button" role="tab" aria-selected={filters.stage === s}
          onClick={() => set({ stage: s })}
          className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${filters.stage === s ? 'border-[#6b4226] bg-[#6b4226] text-white' : 'border-[#e8d9c0aa] bg-white text-charcoal'}`}>
          {s === 'open' ? t('كل المفتوحة', 'All open') : STAGE_LABEL[s][isAr ? 0 : 1]}
          <b className={`rounded-md px-1.5 ${filters.stage === s ? 'bg-white/20' : 'bg-[#f0e7d7] text-[#6b4226]'}`}>{counts[s]}</b>
        </button>)}
      </div>

      <div className="app-toolbar flex-wrap">
        <input type="search" value={filters.search} onChange={(e) => set({ search: e.target.value })} placeholder={t('ابحث بالعميل أو الجوال أو المشروع أو الوحدة', 'Search client, phone, project or unit')} aria-label={t('بحث', 'Search')} />
        <select value={filters.project} onChange={(e) => set({ project: e.target.value })} aria-label={t('المشروع', 'Project')}>
          <option value="">{t('كل المشاريع', 'All projects')}</option>
          {projects.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        {list?.can_manage && <select value={filters.agent} onChange={(e) => set({ agent: e.target.value })} aria-label={t('الموظف', 'Agent')}>
          <option value="">{t('كل الموظفين', 'All agents')}</option>
          {agents.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>}
        <select value={filters.method} onChange={(e) => set({ method: e.target.value as DealFilters['method'] })} aria-label={t('طريقة الدفع', 'Payment method')}>
          <option value="">{t('كل طرق الدفع', 'Any payment method')}</option>
          <option value="cash">{t('نقداً', 'Cash')}</option>
          <option value="financing">{t('تمويل بنكي', 'Bank financing')}</option>
        </select>
        <label className="app-check"><input type="checkbox" checked={filters.needsAction} onChange={(e) => set({ needsAction: e.target.checked })} />
          {t('تحتاج إجراء', 'Needs action')} <b className="rounded-md bg-amber-100 px-1.5 text-amber-800">{counts.needs_action}</b></label>
      </div>

      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {!list && !error && <p className="flex items-center gap-2 text-sm text-charcoal/60"><Loader2 size={16} className="animate-spin" />{t('جارٍ تحميل الصفقات…', 'Loading deals…')}</p>}
      {list && shown.length === 0 && <div className="app-empty"><Handshake size={28} /><p>{rows.length === 0
        ? t('لا توجد حجوزات بعد. أنشئ حجزاً من «الأدوات» ← «إنشاء حجز وحدة».', 'No reservations yet. Create one from Tools → Create unit reservation.')
        : t('لا صفقات تطابق هذا العرض.', 'No deals match this view.')}</p></div>}

      <ul className="grid gap-2" aria-label={t('قائمة الصفقات', 'Deals list')}>
        {shown.map((d) => <DealCard key={d.id} d={d} isAr={isAr} now={now} showAgent={!!list?.can_manage} onOpen={() => setOpen(d.id)} />)}
      </ul>

    </section>
  );
}

function DealCard({ d, isAr, now, showAgent, onOpen }: { d: DealRow; isAr: boolean; now: Date; showAgent: boolean; onOpen: () => void }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const stage = dealStage(d);
  // The two lines say where the deal is and what it waits for; the chips keep only what is about time.
  const lines = dealLines(d, now);
  const said = (w: [string, string] | null) => (w ? w[isAr ? 0 : 1] : t('لا شيء', 'Nothing'));
  const flags = dealFlags(d, now).filter((f) => CARD_FLAGS.has(f));
  const days = daysSince(lastMoveAt(d), now);
  const method = d.payment_method === 'cash' ? t('نقداً', 'Cash') : d.payment_method === 'financing' ? t('تمويل', 'Financing') : null;
  return <li>
    <button type="button" data-row-open onClick={onOpen} aria-label={[d.client.name ?? t('عميل', 'Client'), STAGE_LABEL[stage][isAr ? 0 : 1], `${t('الحالة الآن', 'Status now')}: ${said(lines.now)}`, `${t('بانتظار', 'Waiting for')}: ${said(lines.waiting)}`, ...flags.map((f) => latin(FLAG_LABEL[f][isAr ? 0 : 1]))].join(' · ')} className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-[#e8d9c066] bg-white p-3 text-start hover:border-[#b8734f]">
      <span className="min-w-[180px] flex-1">
        <strong className="block text-sm text-[#6b4226]">{d.client.name ?? t('عميل', 'Client')}</strong>
        <small className="block text-xs text-charcoal/60">{[d.project.name, d.unit.number && t(`وحدة ${d.unit.number}`, `Unit ${d.unit.number}`)].filter(Boolean).join(' · ')}</small>
        {showAgent && <small className="block text-[11px] text-charcoal/50">{isAr ? d.sales_rep.name_ar : d.sales_rep.name_en ?? d.sales_rep.name_ar}</small>}
      </span>
      <span className="text-xs sm:w-[100px]">
        <span className="rounded-full bg-[#f0e7d7] px-2 py-0.5 font-semibold text-[#6b4226]">{STAGE_LABEL[stage][isAr ? 0 : 1]}</span>
        <small className="mt-1 block text-[11px] text-charcoal/50">{days === 0 ? t('تحرّكت اليوم', 'Moved today') : t(`منذ ${arabicDays(days)}`, `${days} day${days === 1 ? '' : 's'} in stage`)}</small>
      </span>
      <span className="grid w-full gap-1 text-xs sm:w-auto sm:min-w-[240px] sm:flex-1" data-deal-lines>
        <span><span className="text-charcoal/70">{t('الحالة الآن', 'Status now')}: </span><strong className="text-charcoal">{said(lines.now)}</strong></span>
        <span><span className="text-charcoal/70">{t('بانتظار', 'Waiting for')}: </span><strong className="text-charcoal">{said(lines.waiting)}</strong></span>
      </span>
      <span className="text-xs text-charcoal/70 sm:w-[110px]">{money(d.agreed_price, isAr)}{method && <small className="block text-[11px] text-charcoal/50">{method}{d.financing?.bank_name ? ` · ${d.financing.bank_name}` : ''}</small>}</span>
      {flags.length > 0 && <span className="flex w-full flex-wrap gap-1">{flags.map((f) => <span key={f} className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] text-amber-800"><AlertTriangle size={11} />{latin(FLAG_LABEL[f][isAr ? 0 : 1])}</span>)}</span>}
    </button>
  </li>;
}

function uniq(pairs: ReadonlyArray<readonly [string | null, string | null]>): Array<[string, string]> {
  const m = new Map<string, string>();
  for (const [id, name] of pairs) if (id && !m.has(id)) m.set(id, name ?? id);
  return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'ar'));
}
