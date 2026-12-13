/**
 * Sales → «الصفقات» (docs/sales/deals.md): every reservation from the request
 * to the keys handover, grouped by stage, with what each one waits for. Agents
 * see their own clients' deals; whoever manages reservations sees all
 * (app_deals). A row opens the deal panel; ?deal=<id> opens it from a link. Each stage's count is
 * exactly the list its chip shows under the other filters. Reservation requests from the company
 * website sit above, for whoever holds reservation_requests.view (docs/sales/lead-to-keys.md).
 */
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { canReturn } from '@/components/ui/standard/useBackWithState';
import { Choice, Num, latin, moneyText, restoreRowFocus, screenStatus, useLoad, useWords } from '@/pages/Sales/Brokers/brokersStandard';
import { StatusChip } from '@/components/ui/standard/Chips';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { standardDirection } from '@/components/ui/standard/language';
import { ListControls, type ActiveFilter } from '@/components/ui/standard/ListControls';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ScreenState } from '@/components/ui/standard/States';
import { dealError } from '@/lib/deals/errors';
import { useHas } from '@/lib/access/useAccess';
import { signDownloadUrl, uploadFile } from '@/lib/files/client';
import {
  arabicDays, CARD_FLAGS, DealsApiContext, dealFlags, dealLines, dealStage, daysSince, DEFAULT_FILTERS, FLAG_LABEL, filterDeals, lastMoveAt, stageCounts, STAGE_LABEL,
  type DealFilters, type DealFlag, type DealRow, type DealStage,
} from '@/lib/deals/deals';
import DealPanel, { type DealFiles } from './DealPanel';
import ReservationRequests from './ReservationRequests';
import '@/pages/Sales/Brokers/brokersStandard.css';
import './DealsPage.css';

const defaultFiles: DealFiles = {
  upload: async (file, reservation) => (await uploadFile(file, { modelId: reservation.model_id, recordId: reservation.id })).id,
  open: async (fileId) => { window.open((await signDownloadUrl(fileId)).url, '_blank', 'noopener'); },
};
const DANGER: ReadonlySet<DealFlag> = new Set<DealFlag>(['hold_ended', 'transfer_overdue', 'handover_overdue']);
const SHOWN: Array<DealStage | 'open'> = ['open', 'requested', 'confirmed', 'financing', 'transfer', 'handover', 'completed', 'refund', 'closed'];

export default function DealsPage({ files = defaultFiles }: { files?: DealFiles }) {
  const api = useContext(DealsApiContext);
  const { lang, isAr, t } = useWords();
  const narrow = useNarrowScreen();
  const [version, setVersion] = useState(0);
  const { data: list, failure, loading, reload } = useLoad(async () => { const next = await api.list(); setVersion((v) => v + 1); return next; }, [api], dealError);
  const load = () => reload().catch(() => undefined);
  const [closed, setClosed] = useState(0);
  const [filters, setFilters] = useState<DealFilters>(DEFAULT_FILTERS);
  const [params, setParams] = useSearchParams();
  const openId = params.get('deal');
  const seesRequests = useHas('sales', 'reservation_requests.view');
  const stages = useRef<HTMLDivElement>(null);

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
  // On a phone the stages are one line that swipes: the chosen one is brought into sight.
  useEffect(() => {
    if (narrow) stages.current?.querySelector?.('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [narrow, filters.stage, list]);
  const methodWord = (m: DealFilters['method']) => (m === 'cash' ? t('نقداً', 'Cash') : t('تمويل بنكي', 'Bank financing'));
  const chosen: ActiveFilter[] = [
    filters.project && { key: 'project', label: `${t('المشروع', 'Project')}: ${projects.find(([id]) => id === filters.project)?.[1] ?? ''}`, onRemove: () => set({ project: '' }) },
    filters.agent && { key: 'agent', label: `${t('الموظف', 'Agent')}: ${agents.find(([id]) => id === filters.agent)?.[1] ?? ''}`, onRemove: () => set({ agent: '' }) },
    filters.method && { key: 'method', label: `${t('طريقة الدفع', 'Payment method')}: ${methodWord(filters.method)}`, onRemove: () => set({ method: '' }) },
  ].filter((x): x is ActiveFilter => Boolean(x));

  if (open) return <DealPanel row={open} isAr={isAr} files={files} onClose={() => setOpen(null)} onChanged={() => void load()} />;

  return (
    <section className={`brokers-screen${narrow ? ' brokers-screen--phone' : ''}`} dir={standardDirection(lang)} aria-label={t('الصفقات', 'Deals')}>
      {/* The «all open» stage below says how many there are, so the title does not repeat it (P13.S2.2). */}
      <PageTop title={t('الصفقات', 'Deals')} phone={narrow} refresh={{ onClick: () => { void load(); }, busy: loading }}
        help={{ topic: t('الصفقات', 'Deals'), content: <p>{list?.can_manage ? t('كل حجوزات المبيعات من الحجز حتى التسليم، وما تنتظره كل صفقة.', 'Every reservation in Sales, from the reservation to the handover, and what each deal waits for.')
          : t('حجوزات عملائك من الحجز حتى التسليم، وما تنتظره كل صفقة.', 'Your clients’ reservations, from the reservation to the handover, and what each deal waits for.')}</p> }} />

      {seesRequests && <ReservationRequests isAr={isAr} version={version} onOpenDeal={(id) => setOpen(id)} onChanged={() => void load()} />}

      <ScreenState
        status={screenStatus(list, failure)}
        loading={{ variant: 'list', label: t('جارٍ تحميل الصفقات…', 'Loading deals…') }}
        failed={{ message: failure?.message ?? '', attempt: failure?.attempt ?? 1, onRetry: () => reload() }}
      >
        <div className="brokers-screen">
          <div ref={stages} className="deals-stages" role="tablist" aria-label={t('مراحل الصفقات', 'Deal stages')}>
            {SHOWN.map((s) => <button key={s} type="button" role="tab" aria-selected={filters.stage === s} className="deals-stage" onClick={() => set({ stage: s })}>
              {s === 'open' ? t('كل المفتوحة', 'All open') : STAGE_LABEL[s][isAr ? 0 : 1]} <b className="deals-stage__count"><Num>{counts[s]}</Num></b>
            </button>)}
          </div>
          <div className="deals-filter"><ListControls search={filters.search} onSearchChange={(search) => set({ search })}
            searchLabel={t('بحث في الصفقات', 'Search deals')} searchPlaceholder={t('العميل أو الجوال أو المشروع أو الوحدة', 'Client, phone, project or unit')}
            quickFilters={[{ key: 'action', label: `${t('تحتاج إجراء', 'Needs action')} ${counts.needs_action}` }]}
            activeFilters={filters.needsAction ? ['action'] : []} onActiveFiltersChange={(keys) => set({ needsAction: keys.includes('action') })}
            extraFilters={chosen} totalShownElsewhere
            moreFiltersLabel={t('المزيد من التصفية', 'More filters')}
            moreFilters={<div className="brokers-sheet">
              <SearchPicker label={t('المشروع', 'Project')} options={[{ value: '', label: t('كل المشاريع', 'All projects') }, ...projects.map(([value, label]) => ({ value, label }))]}
                value={filters.project} recentKey="sales-deals-project" onChange={(project) => set({ project })} />
              {list?.can_manage && <SearchPicker label={t('الموظف', 'Agent')} options={[{ value: '', label: t('كل الموظفين', 'All agents') }, ...agents.map(([value, label]) => ({ value, label }))]}
                value={filters.agent} recentKey="sales-deals-agent" onChange={(agent) => set({ agent })} />}
              <Choice label={t('طريقة الدفع', 'Payment method')} value={filters.method} onChange={(m) => set({ method: m as DealFilters['method'] })}
                options={[{ value: '', label: t('الكل', 'Any') }, { value: 'cash', label: methodWord('cash') }, { value: 'financing', label: methodWord('financing') }]} />
            </div>}
            resultCount={shown.length} onClearFilters={() => setFilters((f) => ({ ...DEFAULT_FILTERS, stage: f.stage }))} /></div>

          {failure && list && failure.attempt !== closed && <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={() => reload()} onClose={() => setClosed(failure.attempt)} />}
          {shown.length === 0 && <p className="brokers-note">{rows.length === 0
            ? t('لا توجد حجوزات بعد. أنشئ حجزاً من «الأدوات» ← «إنشاء حجز وحدة».', 'No reservations yet. Create one from Tools → Create unit reservation.')
            : t('لا صفقات تطابق هذا العرض.', 'No deals match this view.')}</p>}

          <ul className="deals-list" aria-label={t('قائمة الصفقات', 'Deals list')}>
            {shown.map((d) => <DealCard key={d.id} d={d} now={now} showAgent={!!list?.can_manage} onOpen={() => setOpen(d.id)} />)}
          </ul>
        </div>
      </ScreenState>
    </section>
  );
}

function DealCard({ d, now, showAgent, onOpen }: { d: DealRow; now: Date; showAgent: boolean; onOpen: () => void }) {
  const { lang, isAr, t } = useWords();
  const stage = dealStage(d);
  // The two lines say where the deal is and what it waits for; the chips keep only what is about time.
  const lines = dealLines(d, now);
  const said = (w: [string, string] | null) => (w ? w[isAr ? 0 : 1] : t('لا شيء', 'Nothing'));
  const flags = dealFlags(d, now).filter((f) => CARD_FLAGS.has(f));
  const flagWords = (f: DealFlag) => latin(FLAG_LABEL[f][isAr ? 0 : 1]);
  const days = daysSince(lastMoveAt(d), now);
  const name = d.client.name ?? t('عميل', 'Client');
  const method = d.payment_method === 'cash' ? t('نقداً', 'Cash') : d.payment_method === 'financing' ? t('تمويل', 'Financing') : null;
  const agent = isAr ? d.sales_rep.name_ar : d.sales_rep.name_en ?? d.sales_rep.name_ar;
  return <li>
    <button type="button" data-row-open className="deals-card" onClick={onOpen}
      aria-label={[name, STAGE_LABEL[stage][isAr ? 0 : 1], `${t('الحالة الآن', 'Status now')}: ${said(lines.now)}`, `${t('بانتظار', 'Waiting for')}: ${said(lines.waiting)}`, ...flags.map(flagWords)].join(' · ')}>
      <span className="deals-card__who">
        <strong className="deals-card__name">{name}</strong>
        <span className="deals-card__meta">{[d.project.name, d.unit.number && t(`وحدة\u00a0${d.unit.number}`, `Unit\u00a0${d.unit.number}`), showAgent && agent].filter(Boolean).join(' · ')}</span>
      </span>
      <span className="deals-card__stage">
        <StatusChip tone={stage === 'completed' ? 'success' : stage === 'closed' ? 'quiet' : 'sand'}>{STAGE_LABEL[stage][isAr ? 0 : 1]}</StatusChip>
        <span className="deals-card__meta"><Num>{days === 0 ? t('تحرّكت اليوم', 'Moved today') : t(`منذ ${arabicDays(days)}`, `${days} day${days === 1 ? '' : 's'} in stage`)}</Num></span>
      </span>
      <span className="deals-card__lines" data-deal-lines>
        <span><span className="deals-card__label">{t('الحالة الآن', 'Status now')}: </span><strong>{said(lines.now)}</strong></span>
        <span><span className="deals-card__label">{t('بانتظار', 'Waiting for')}: </span><strong>{said(lines.waiting)}</strong></span>
      </span>
      <span className="deals-card__price"><Num>{moneyText(d.agreed_price, lang)}</Num>
        {method && <span className="deals-card__meta">{method}{d.financing?.bank_name ? ` · ${d.financing.bank_name}` : ''}</span>}</span>
      {flags.length > 0 && <span className="deals-card__flags">{flags.map((f) => <StatusChip key={f} tone={DANGER.has(f) ? 'danger' : 'sand'}>{flagWords(f)}</StatusChip>)}</span>}
    </button>
  </li>;
}

function uniq(pairs: ReadonlyArray<readonly [string | null, string | null]>): Array<[string, string]> {
  const m = new Map<string, string>();
  for (const [id, name] of pairs) if (id && !m.has(id)) m.set(id, name ?? id);
  return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'ar'));
}
