import { useState } from 'react';
import { AlertTriangle, ChevronDown, CircleDashed, Clock } from 'lucide-react';
import type { SalesClient } from '../lib/salesClients';
import { hasNoNextStep, type BoardColumn, type ColumnTone } from '../lib/clientBoard';
import { getFollowUpTypeConfig } from '@/lib/salesProcess';
import { formatRelative } from '@/pages/Clients/lib/lifecycleDisplay';
import ClientQuickActions from '@/pages/Clients/components/ClientQuickActions';

const PAGE = 30;

const TONE_BAR: Record<ColumnTone, string> = {
  danger: 'border-t-terracotta',
  warning: 'border-t-gold',
  info: 'border-t-sky-500',
  success: 'border-t-emerald-600',
  neutral: 'border-t-sand',
};

/** Shared card props — everything a card needs besides the client itself. */
interface CardCtx {
  /** The client's main project name, if any. */
  projectName: (clientId: string) => string | null;
  isAr: boolean;
  now: number;
  showOwner: boolean;
  /** Show the stage on the card (off in the stage grouping — the column says it). */
  showStage: boolean;
  returnTo: string;
  onOpen: (clientId: string) => void;
  onWhatsApp: (clientId: string, phone: string | null) => void;
}

/**
 * The Clients board: columns of client cards, grouped however the page chose
 * (what needs doing, stage, project, …; grouping lives in lib/clientBoard.ts).
 * Each card says what the client is in, and what the next step is (and whether
 * it is late). Column headers count the late and nothing-scheduled clients so
 * a stuck column is visible at a glance. Folded columns (out of the sale, off
 * the sales path) open on demand.
 *
 * Read-only on purpose: a client's stage moves when a follow-up's result is
 * recorded (the sales process decides the next stage and books the next
 * follow-up). Dragging a card would change the stage without either, so the
 * board has no drag — open the client to act.
 */
export default function ClientBoard({ columns, ...ctx }: CardCtx & { columns: BoardColumn[] }) {
  const L = (ar: string, en: string) => (ctx.isAr ? ar : en);
  const [showFolded, setShowFolded] = useState(false);
  const open = columns.filter((c) => !c.folded);
  const folded = columns.filter((c) => c.folded);
  const foldedCount = folded.reduce((n, c) => n + c.rows.length, 0);

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto pb-2">
        <div className="flex min-w-max items-start gap-3">
          {open.map((c) => <Column key={c.key} col={c} ctx={ctx} />)}
          {showFolded && folded.map((c) => <Column key={c.key} col={c} ctx={ctx} />)}
        </div>
      </div>
      {folded.length > 0 && (
        <button
          type="button"
          onClick={() => setShowFolded((x) => !x)}
          className="inline-flex items-center gap-1 rounded-full border border-sand bg-white px-3 py-1 text-xs font-bold text-charcoal/65 transition hover:border-copper/60"
        >
          <ChevronDown size={13} className={`transition ${showFolded ? 'rotate-180' : ''}`} />
          {showFolded
            ? L('إخفاء الأعمدة المطوية', 'Hide the folded columns')
            : L(`عرض ${folded.map((c) => c.label).join('، ')} (${foldedCount})`,
              `Show ${folded.map((c) => c.label).join(', ')} (${foldedCount})`)}
        </button>
      )}
    </div>
  );
}

function Column({ col, ctx }: { col: BoardColumn; ctx: CardCtx }) {
  const { isAr } = ctx;
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const [limit, setLimit] = useState(PAGE);
  const shown = col.rows.slice(0, limit);

  return (
    <section
      className={`flex w-[17.5rem] shrink-0 flex-col rounded-2xl border border-t-4 ${TONE_BAR[col.tone]} ${
        col.folded ? 'border-sand/40 bg-charcoal/[0.03]' : 'border-sand/50 bg-cream/50'
      }`}
      aria-label={col.label}
    >
      <header className="space-y-1.5 border-b border-sand/50 px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="truncate text-sm font-extrabold text-chocolate" title={col.label}>{col.label}</h2>
          <span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold text-charcoal/70">{col.rows.length}</span>
        </div>
        {(col.late > 0 || col.noNextStep > 0) && (
          <div className="flex flex-wrap gap-1 text-[10px] font-bold">
            {col.late > 0 && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-terracotta/15 px-1.5 py-0.5 text-terracotta">
                <AlertTriangle size={10} /> {col.late} {L('متأخر', 'late')}
              </span>
            )}
            {col.noNextStep > 0 && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-gold/20 px-1.5 py-0.5 text-chocolate">
                <CircleDashed size={10} /> {col.noNextStep} {L('بلا خطوة تالية', 'no next step')}
              </span>
            )}
          </div>
        )}
      </header>

      <div className="flex max-h-[calc(100vh-20rem)] min-h-[6rem] flex-col gap-2 overflow-y-auto p-2">
        {shown.length === 0 && (
          <p className="py-6 text-center text-xs text-charcoal/35">{L('لا يوجد عملاء', 'No clients')}</p>
        )}
        {shown.map((sc) => (
          <Card key={sc.view.id} sc={sc} ctx={ctx} />
        ))}
        {col.rows.length > limit && (
          <button
            type="button"
            onClick={() => setLimit((n) => n + PAGE)}
            className="rounded-lg py-1.5 text-xs font-bold text-copper hover:bg-copper/10"
          >
            {L(`عرض المزيد (${col.rows.length - limit})`, `Show more (${col.rows.length - limit})`)}
          </button>
        )}
      </div>
    </section>
  );
}

function Card({ sc, ctx }: { sc: SalesClient; ctx: CardCtx }) {
  const { isAr, now, showOwner, showStage, returnTo, onOpen, onWhatsApp } = ctx;
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const v = sc.view;
  const project = ctx.projectName(v.id);
  const next = sc.followup.next;
  const nextType = next ? getFollowUpTypeConfig(next.typeKey) : undefined;
  const nextLabel = nextType ? (isAr ? nextType.label_ar : nextType.label_en) : (next?.typeKey ?? null);
  const nextLine = !next
    ? null
    : `${L('التالي: ', 'Next: ')}${nextLabel ?? L('متابعة', 'Follow-up')}${
      next.bucket === 'today'
        ? ` · ${L('اليوم', 'today')}`
        : next.bucket === 'late'
          ? ` · ${L(`متأخر — كان ${formatRelative(next.scheduledISO, true, now) ?? ''}`, `late — was due ${formatRelative(next.scheduledISO, false, now) ?? ''}`)}`
          : next.scheduledISO ? ` · ${formatRelative(next.scheduledISO, isAr, now) ?? ''}` : ''}`;
  const late = sc.followup.late;
  const noNext = hasNoNextStep(sc);

  return (
    <article
      role="button"
      tabIndex={0}
      onClick={() => onOpen(v.id)}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(v.id); }}
      className={`cursor-pointer space-y-1.5 rounded-xl border bg-white p-2.5 text-xs shadow-sm transition hover:border-copper/60 hover:shadow ${
        late ? 'border-terracotta/50' : 'border-sand/60'
      }`}
    >
      <div className="min-w-0">
        <div className="truncate font-bold text-chocolate">{v.name ?? L('عميل بدون اسم', 'Unnamed client')}</div>
        {project && <div className="truncate text-[11px] font-semibold text-copper">{project}</div>}
        {showStage && v.stage && (
          <div className="truncate text-[10px] text-charcoal/55">{v.stageLabel ?? v.stage}{v.status ? ` · ${v.statusLabel ?? v.status}` : ''}</div>
        )}
      </div>

      {/* The next step */}
      {next ? (
        <div className={`flex items-start gap-1 ${next.bucket === 'late' ? 'font-semibold text-terracotta' : 'text-charcoal/80'}`}>
          <Clock size={11} className="mt-0.5 shrink-0" />
          <span>{nextLine}</span>
        </div>
      ) : noNext ? (
        <div className="flex items-start gap-1 font-semibold text-chocolate">
          <CircleDashed size={11} className="mt-0.5 shrink-0 text-gold" />
          <span>{L('لا توجد خطوة تالية مجدولة', 'No next step scheduled')}</span>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2 border-t border-sand/40 pt-1.5">
        <div className="min-w-0 truncate text-[10px] text-charcoal/50">
          {v.lastActivityAt
            ? L(`آخر نشاط ${formatRelative(v.lastActivityAt, true, now) ?? ''}`, `Last activity ${formatRelative(v.lastActivityAt, false, now) ?? ''}`)
            : L('لا يوجد نشاط بعد', 'No activity yet')}
          {showOwner && v.ownerName && <span> · {v.ownerName}</span>}
        </div>
        <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
          <ClientQuickActions
            clientId={v.id}
            phone={v.phone}
            nextFollowupId={v.nextFollowupId}
            isAr={isAr}
            variant="row"
            returnTo={returnTo}
            onWhatsApp={() => onWhatsApp(v.id, v.phone)}
            hideOpenClient
          />
        </div>
      </div>
    </article>
  );
}
