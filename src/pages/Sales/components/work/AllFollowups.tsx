/**
 * «كل المتابعات» on My Work (PARITY I1–I13): every follow-up the person can see — done, current and upcoming — with the
 * page search (name, phone, notes), «متى» as quick chips with counts, and status, type, rep, result and dates in the
 * «المزيد من التصفية» sheet (P8). The list is the standard DataList: cards on a phone, a table on a computer, loading
 * more at the end with the total (P10). The filters live in the URL with the rest of My Work (F5).
 */
import { useMemo, useState } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { FilterChip, StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DataList, type DataColumn, type DataRow, type DataRowAction } from '@/components/ui/standard/DataList';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { latinDigits, phone as formatPhone } from '@/components/ui/standard/format';
import { icons } from '@/components/ui/standard/icons';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { withReturnTo } from '@/lib/navigation/returnOrigin';
import { normalizePhone } from '@/lib/phone';
import { getFollowUpTypeConfig, getOutcome } from '@/lib/salesProcess';
import type { AppRecord, User } from '@/types';
import { buildFollowupRows, countByWhen, EMPTY_FILTERS, filterFollowupRows, type FollowupFilters, type FollowupRow } from '../../lib/allFollowups';
import { fullWhen } from './workRules';
import { workText, type WorkText } from './workText';

/** The URL names of the filters (with useListState's `work-x-` prefix). */
export const ALL_FOLLOWUP_FILTERS = ['when', 'status', 'type', 'rep', 'result', 'from', 'to'] as const;
export type AllFollowupFilterName = (typeof ALL_FOLLOWUP_FILTERS)[number];

const WHENS: FollowupFilters['when'][] = ['all', 'past', 'current', 'upcoming'];
const STATUSES: FollowupFilters['status'][] = ['all', 'open', 'completed', 'cancelled'];
const DATE_VALUE = /^\d{4}-\d{2}-\d{2}$/;

/** Reads the filters from the URL values; anything unknown falls back to «الكل». */
export function followupFiltersFrom(extras: Record<string, string>, search: string): FollowupFilters {
  const when = WHENS.find((w) => w === extras.when) ?? 'all';
  const status = STATUSES.find((s) => s === extras.status) ?? 'all';
  return {
    ...EMPTY_FILTERS,
    search,
    when,
    status,
    type: extras.type ?? '',
    rep: extras.rep ?? '',
    result: extras.result ?? '',
    from: DATE_VALUE.test(extras.from ?? '') ? extras.from! : '',
    to: DATE_VALUE.test(extras.to ?? '') ? extras.to! : '',
  };
}

interface Row extends DataRow {
  r: FollowupRow;
}

const STATUS_TONE: Record<string, StatusTone> = { completed: 'success', cancelled: 'quiet', skipped: 'quiet', open: 'sand', in_progress: 'sand' };

function statusLabel(status: string, t: WorkText) {
  if (status === 'completed') return t.statusCompleted;
  if (status === 'cancelled') return t.statusCancelled;
  if (status === 'skipped') return t.statusSkipped;
  if (status === 'in_progress') return t.status.in_progress;
  return t.statusOpen;
}

/** Up to 7 choices are buttons; more open the search picker (P4.1, P4.2). */
function Choice({ label, options, value, onChange, recentKey, t }: {
  label: string;
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange: (value: string) => void;
  recentKey: string;
  t: WorkText;
}) {
  return (
    <section className="my-work-sheet__part" aria-label={label}>
      <h3>{label}</h3>
      {options.length <= 7 ? (
        <ChoiceButtons label={label} options={options} value={value} onChange={onChange} />
      ) : (
        <SearchPicker
          label={t.choose(label)}
          options={options}
          value={value}
          valueLabel={options.find((o) => o.value === value)?.label}
          onChange={onChange}
          recentKey={recentKey}
        />
      )}
    </section>
  );
}

export function AllFollowups({ followups, clients, users, now, search, extras, onFilterChange, onClearFilters, language, navigate, returnTo, limit, onLimitChange, resetKey }: {
  followups: AppRecord[];
  clients: ReadonlyMap<string, AppRecord>;
  users: User[];
  now: number;
  search: string;
  extras: Record<string, string>;
  onFilterChange: (name: AllFollowupFilterName, value: string) => void;
  onClearFilters: () => void;
  language: StandardLanguage;
  navigate: (to: string) => void;
  returnTo: string;
  limit: number;
  onLimitChange: (limit: number) => void;
  resetKey: string;
}) {
  const t = workText(language);
  const isAr = language === 'ar';
  const narrow = useNarrowScreen();
  const [sheetOpen, setSheetOpen] = useState(false);
  const f = followupFiltersFrom(extras, search);
  const filterKey = JSON.stringify(f);
  const rows = useMemo(() => buildFollowupRows(followups, clients, now), [followups, clients, now]);
  const visible = useMemo(() => filterFollowupRows(rows, f), [rows, filterKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => countByWhen(filterFollowupRows(rows, { ...f, when: 'all' })), [rows, filterKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const userName = (id: string | null) => {
    const u = id ? users.find((x) => x.id === id) : undefined;
    return u ? (isAr ? u.name_ar || u.name_en : u.name_en || u.name_ar) || u.email : '';
  };
  const typeLabel = (k: string | null) => { const c = getFollowUpTypeConfig(k); return c ? (isAr ? c.label_ar : c.label_en) : k ?? ''; };
  const resultLabel = (v: string | null) => { const o = getOutcome(v); return o ? (isAr ? o.label_ar : o.label_en) : v ?? ''; };
  const locale = isAr ? 'ar' : 'en';
  const options = useMemo(() => ({
    types: [...new Set(rows.map((r) => r.typeKey).filter(Boolean) as string[])].sort((a, b) => typeLabel(a).localeCompare(typeLabel(b), locale)),
    reps: [...new Set(rows.map((r) => r.repId).filter(Boolean) as string[])].sort((a, b) => userName(a).localeCompare(userName(b), locale)),
    results: [...new Set(rows.map((r) => r.result).filter(Boolean) as string[])].sort((a, b) => resultLabel(a).localeCompare(resultLabel(b), locale)),
  }), [rows, users, isAr]); // eslint-disable-line react-hooks/exhaustive-deps

  const whenLabel = (w: FollowupFilters['when']) => (w === 'past' ? t.whenPast : w === 'current' ? t.whenCurrent : w === 'upcoming' ? t.whenUpcoming : t.whenAll);
  const statusOptions = [
    { value: 'all', label: t.statusAll }, { value: 'open', label: t.statusOpen },
    { value: 'completed', label: t.statusCompleted }, { value: 'cancelled', label: t.statusCancelled },
  ];
  const typeOptions = [{ value: '', label: t.allTypes }, ...options.types.map((k) => ({ value: k, label: typeLabel(k) }))];
  const repOptions = [{ value: '', label: t.everyone }, { value: '-', label: t.noRep }, ...options.reps.map((id) => ({ value: id, label: userName(id) || t.noRep }))];
  const resultOptions = [{ value: '', label: t.allResults }, ...options.results.map((v) => ({ value: v, label: resultLabel(v) }))];
  const today = new Date(now);

  // P8.4: every filter from the sheet is a chip that can be removed on its own.
  const active: Array<{ key: AllFollowupFilterName; label: string }> = [
    ...(f.status !== 'all' ? [{ key: 'status' as const, label: `${t.filterStatus}: ${statusOptions.find((o) => o.value === f.status)?.label}` }] : []),
    ...(f.type ? [{ key: 'type' as const, label: `${t.filterType}: ${typeLabel(f.type)}` }] : []),
    ...(f.rep ? [{ key: 'rep' as const, label: `${t.filterRep}: ${f.rep === '-' ? t.noRep : userName(f.rep) || t.noRep}` }] : []),
    ...(f.result ? [{ key: 'result' as const, label: `${t.filterResult}: ${resultLabel(f.result)}` }] : []),
    ...(f.from ? [{ key: 'from' as const, label: `${t.from}: ${fullWhen(`${f.from}T12:00:00+03:00`, now, language)?.split(' · ')[0] ?? f.from}` }] : []),
    ...(f.to ? [{ key: 'to' as const, label: `${t.to}: ${fullWhen(`${f.to}T12:00:00+03:00`, now, language)?.split(' · ')[0] ?? f.to}` }] : []),
  ];
  const filtered = f.when !== 'all' || active.length > 0;
  const searching = search.trim().length > 0;

  const tableRows: Row[] = useMemo(() => visible.map((r) => ({ id: r.id, r })), [visible]);
  const columns: DataColumn<Row>[] = [
    {
      key: 'client',
      label: t.columns.client,
      kind: 'text',
      primary: true,
      phone: 'title',
      value: (row) => row.r.clientName || t.client,
      render: (row) => {
        const number = row.r.phone ? (normalizePhone(latinDigits(row.r.phone)) ? formatPhone(row.r.phone) : latinDigits(row.r.phone)) : '';
        return (
          <span className="my-work-row-sub">
            <span>{row.r.clientName || t.client}</span>
            {number && <bdi dir="ltr" className="whitespace-nowrap text-sm font-medium">{number}</bdi>}
            {row.r.badge && <span><StatusChip tone="sand">{row.r.badge}</StatusChip></span>}
            {narrow && row.r.repId && <small>{userName(row.r.repId)}</small>}
            {row.r.notes && <small className="my-work-card__quote">{row.r.notes}</small>}
          </span>
        );
      },
    },
    {
      key: 'status',
      label: t.columns.status,
      kind: 'status',
      phone: 'chip',
      value: (row) => ({ label: statusLabel(row.r.status, t), tone: STATUS_TONE[row.r.status] ?? 'sand' }),
    },
    {
      key: 'when',
      label: t.columns.when,
      kind: 'date',
      phone: 'fact',
      value: (row) => row.r.dateISO,
      render: (row) => {
        const when = fullWhen(row.r.dateISO, now, language);
        return when ? <span>{row.r.when === 'past' ? t.done : t.dueAt}<Num>{when}</Num></span> : <span>—</span>;
      },
    },
    { key: 'type', label: t.columns.type, kind: 'text', phone: 'fact', value: (row) => typeLabel(row.r.typeKey) || '—' },
    { key: 'result', label: t.columns.result, kind: 'text', phone: 'fact', value: (row) => (row.r.result ? resultLabel(row.r.result) : '—') },
    ...(!narrow ? [{ key: 'rep', label: t.columns.rep, kind: 'text' as const, phone: false as const, value: (row: Row) => userName(row.r.repId) || '—' }] : []),
  ];
  const rowActions = (row: Row): DataRowAction[] => (row.r.clientId ? [{
    key: 'client',
    label: t.openClient,
    icon: <icons.sales />,
    onClick: () => navigate(withReturnTo(`/model/clients/${row.r.clientId}`, returnTo)),
  }] : []);

  return (
    <div className="my-work-filters">
      <div className="my-work-chips" role="group" aria-label={t.when}>
        {WHENS.map((w) => (
          <FilterChip key={w} pressed={f.when === w} onChange={() => onFilterChange('when', w === 'all' || f.when === w ? '' : w)}>
            <span>{whenLabel(w)}</span>
            {w !== 'all' && <Num>{counts[w]}</Num>}
          </FilterChip>
        ))}
      </div>
      {active.length > 0 && (
        <div className="my-work-filters__active" role="group" aria-label={t.activeFilters}>
          {active.map((filter) => (
            <span key={filter.key} className="my-work-filters__active-chip">
              <span>{filter.label}</span>
              <IconButton label={t.remove(filter.label)} icon={<X />} onClick={() => onFilterChange(filter.key, '')} />
            </span>
          ))}
        </div>
      )}
      <div className="my-work-filters__row">
        <p className="my-work-filters__count" role="status"><Num>{t.count(visible.length)}</Num></p>
        <Button tone="quiet" icon={<SlidersHorizontal aria-hidden="true" />} aria-haspopup="dialog" onClick={() => setSheetOpen(true)}>{t.moreFilters}</Button>
        {filtered && <Button tone="quiet" icon={<icons.retry />} onClick={onClearFilters}>{t.clearFilters}</Button>}
      </div>
      {visible.length === 0 && (filtered || searching) && (
        <div className="my-work-no-results" role="status">
          <p>{t.noMatch}</p>
        </div>
      )}
      <DataList
        rows={tableRows}
        columns={columns}
        onOpen={(row) => navigate(withReturnTo(`/model/followups/${row.id}`, returnTo))}
        rowActions={rowActions}
        rowActionsLabel={t.actions}
        total={tableRows.length}
        filtered={filtered || searching}
        resetKey={resetKey}
        limit={limit}
        onLimitChange={onLimitChange}
        empty={{ text: t.noFollowups }}
      />
      <Overlay
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={t.moreFilters}
        primary={{ label: t.showResults(visible.length), onClick: () => setSheetOpen(false) }}
      >
        <div className="my-work-sheet">
          <Choice label={t.filterStatus} options={statusOptions} value={f.status} onChange={(v) => onFilterChange('status', v === 'all' ? '' : v)} recentKey="my-work-status" t={t} />
          <Choice label={t.filterType} options={typeOptions} value={f.type} onChange={(v) => onFilterChange('type', v)} recentKey="my-work-type" t={t} />
          <Choice label={t.filterRep} options={repOptions} value={f.rep} onChange={(v) => onFilterChange('rep', v)} recentKey="my-work-rep" t={t} />
          <Choice label={t.filterResult} options={resultOptions} value={f.result} onChange={(v) => onFilterChange('result', v)} recentKey="my-work-result" t={t} />
          <section className="my-work-sheet__part" aria-label={`${t.from} / ${t.to}`}>
            <DatePicker label={t.from} value={f.from} onChange={(v) => onFilterChange('from', v)} allowPast clearable now={today} max={f.to || undefined} />
            <DatePicker label={t.to} value={f.to} onChange={(v) => onFilterChange('to', v)} allowPast clearable now={today} min={f.from || undefined} />
          </section>
        </div>
      </Overlay>
    </div>
  );
}
