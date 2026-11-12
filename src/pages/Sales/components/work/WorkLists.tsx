/**
 * The lists under My Work's counters: a calls or WhatsApp lane as grouped cards (L6.1: «الآن», «متأخرة», «اليوم», then
 * «بانتظار رد العميل»), each loading 50 more as you reach the end with the total (P10.5), and the appointments lane as
 * the standard DataList (PARITY G1–G6, H1).
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { EmptyState } from '@/components/ui/standard/States';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import type { AppRecord } from '@/types';
import type { FollowupTask } from '../../lib/myWork';
import { fullWhen, groupWork } from './workRules';
import { workText } from './workText';

export const WORK_PAGE = 50;

/** Loads the next 50 when the end of the list comes into view, and offers «عرض المزيد» as well (P10.5). */
function LoadMore({ shown, total, onMore, language }: { shown: number; total: number; onMore: () => void; language: StandardLanguage }) {
  const t = workText(language);
  const sentinel = useRef<HTMLDivElement>(null);
  const more = shown < total;
  const onMoreRef = useRef(onMore);
  onMoreRef.current = onMore;
  useEffect(() => {
    if (!more || !sentinel.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onMoreRef.current();
    }, { rootMargin: '120px' });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [more, shown]);
  return (
    <>
      <div ref={sentinel} className="my-work-sentinel" aria-hidden="true" />
      {more && <Button tone="secondary" onClick={onMore}>{t.more}</Button>}
      <p className="my-work-total">
        <span>{t.total}: <Num>{total}</Num></span>
        {total > WORK_PAGE && <span>{t.showing} <Num>{shown}</Num></span>}
      </p>
    </>
  );
}

export function TaskLaneList({ tasks, now, limit, onLimitChange, language, renderCard, emptyText }: {
  tasks: FollowupTask[];
  now: number;
  limit: number;
  onLimitChange: (limit: number) => void;
  language: StandardLanguage;
  /** Draws one card; `first` is true for the first card of the lane. */
  renderCard: (task: FollowupTask, first: boolean) => ReactNode;
  emptyText: string;
}) {
  const t = workText(language);
  if (!tasks.length) return <EmptyState message={emptyText} />;
  const shown = Math.min(Math.max(limit, WORK_PAGE), tasks.length);
  // BW-2: each header counts its whole group, as the counters do; only the loaded cards are drawn.
  const loaded = new Set(tasks.slice(0, shown).map((task) => task.followupId));
  const groups = groupWork(tasks, now)
    .map((entry) => ({ ...entry, size: entry.tasks.length, tasks: entry.tasks.filter((task) => loaded.has(task.followupId)) }))
    .filter((entry) => entry.tasks.length > 0);
  const firstId = tasks[0]!.followupId;
  return (
    <>
      {groups.map(({ group, size, tasks: inGroup }) => (
        <section key={group} className={`my-work-group my-work-group--${group}`} aria-labelledby={`my-work-group-${group}`}>
          <h3 id={`my-work-group-${group}`}>{t.groups[group]} <Num>{size}</Num></h3>
          <ul className="my-work-list">{inGroup.map((task) => renderCard(task, task.followupId === firstId))}</ul>
        </section>
      ))}
      <LoadMore shown={shown} total={tasks.length} onMore={() => onLimitChange(Math.min(shown + WORK_PAGE, tasks.length))} language={language} />
    </>
  );
}

const idOf = (v: unknown): string => String(Array.isArray(v) ? v[0] ?? '' : v ?? '');

interface AppointmentRow extends DataRow {
  name: string;
  at: string | null;
  status: { label: string; tone: 'sand' };
}

export function AppointmentsList({ appointments, clients, statusLabel, now, language, onOpen, limit, onLimitChange, resetKey, filtered }: {
  appointments: AppRecord[];
  clients: ReadonlyMap<string, AppRecord>;
  /** The status's label from the appointments model (never the stored key, W5). */
  statusLabel: (value: string) => string;
  now: number;
  language: StandardLanguage;
  onOpen: (id: string) => void;
  limit: number;
  onLimitChange: (limit: number) => void;
  resetKey: string;
  filtered: boolean;
}) {
  const t = workText(language);
  const rows: AppointmentRow[] = appointments.map((r) => ({
    id: r.id,
    name: String(r.data.client_name ?? clients.get(idOf(r.data.client_id))?.data.client_name ?? '') || t.client,
    at: typeof r.data.appointment_date === 'string' ? r.data.appointment_date : null,
    status: { label: statusLabel(String(r.data.appointment_status ?? 'scheduled')), tone: 'sand' },
  }));
  const columns: DataColumn<AppointmentRow>[] = [
    { key: 'name', label: t.columns.client, kind: 'text', primary: true, phone: 'title' },
    {
      key: 'at',
      label: t.columns.when,
      kind: 'date',
      phone: 'fact',
      render: (row) => {
        const when = fullWhen(row.at, now, language);
        return when ? <Num>{when}</Num> : <span>—</span>;
      },
    },
    { key: 'status', label: t.columns.status, kind: 'status', phone: 'chip' },
  ];
  // A search that hides every appointment says so (P8.5); DataList stays quiet while filtered.
  if (!rows.length && filtered) return <p className="my-work-section__empty" role="status">{t.laneEmpty}</p>;
  return (
    <DataList
      rows={rows}
      columns={columns}
      onOpen={(row) => onOpen(row.id)}
      total={rows.length}
      filtered={filtered}
      resetKey={resetKey}
      limit={limit}
      onLimitChange={onLimitChange}
      empty={{ text: t.appointmentsEmpty }}
    />
  );
}
