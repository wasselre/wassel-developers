import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, CircleDot } from 'lucide-react';
import { buildClientTimeline, type ClientView, type ClientViewCtx, type TimelineItem } from '../../lib/clientView';
import { formatDate, formatDateTime } from '../../lib/lifecycleDisplay';
import { describeFollowup, type FollowupCard, type FollowupTone } from '../../lib/followupTimeline';
import { useAppStore } from '@/stores/appStore';

interface TimelineTabProps {
  view: ClientView;
  ctx: ClientViewCtx;
  isAr: boolean;
}

const TONE: Record<FollowupTone, string> = {
  open: 'bg-sky-50 text-sky-800',
  done: 'bg-emerald-50 text-emerald-800',
  cancelled: 'bg-stone-100 text-stone-600',
};

type Row = TimelineItem & { followup?: FollowupCard };

/** Group key for a timeline item — its localized day, or "Undated". */
function dayKey(item: TimelineItem, isAr: boolean): string {
  const d = formatDate(item.date, isAr);
  return d ?? (isAr ? 'بدون تاريخ' : 'Undated');
}

/** Chronological cross-model activity stream, grouped by day. Read-only; each
 *  item opens its source record. WhatsApp is on its own tab (excluded here). */
export default function TimelineTab({ view, ctx, isAr }: TimelineTabProps) {
  const navigate = useNavigate();
  // Follow-ups say what they are (type, status, result, why, what came next)
  // and sit on the day they were done, cancelled or are due.
  const items = useMemo<Row[]>(() => {
    const rows: Row[] = buildClientTimeline(ctx, view.id).map((item) => {
      if (item.modelName !== 'followups') return item;
      const rec = ctx.records[item.modelId]?.find((r) => r.id === item.id);
      if (!rec) return item;
      const followup = describeFollowup(rec.data, isAr, rec.updated_at);
      return { ...item, followup, date: followup.dateISO ?? item.date };
    });
    const t = (r: Row) => { const v = r.date ? Date.parse(r.date) : NaN; return Number.isNaN(v) ? -Infinity : v; };
    return rows.sort((a, b) => t(b) - t(a));
  }, [ctx, view.id, isAr]);
  const Chevron = isAr ? ChevronLeft : ChevronRight;
  // A model that links to clients still loading after boot (client options
  // land a moment after the first paint): say so instead of a short history.
  const linkedStillLoading = useAppStore((s) => {
    if (s.bootPendingModelIds.length === 0) return false;
    const clientsId = s.models.find((m) => m.name === 'clients')?.id;
    if (!clientsId) return false;
    return s.models.some((m) => s.bootPendingModelIds.includes(m.id)
      && m.schema.sections.some((sec) => sec.fields.some((f) => f.type === 'lookup' && f.lookup_model_id === clientsId)));
  });

  if (items.length === 0) {
    return (
      <div className="card p-10 text-center text-sm text-charcoal/50" role={linkedStillLoading ? 'status' : undefined}>
        {linkedStillLoading
          ? (isAr ? 'جارٍ تحميل السجلات المرتبطة…' : 'Loading related records…')
          : (isAr ? 'لا توجد سجلات مرتبطة محمّلة لهذا العميل.' : 'No related records loaded for this client.')}
      </div>
    );
  }

  // Preserve the resolver's newest-first order while grouping by day.
  const groups: { key: string; items: Row[] }[] = [];
  for (const item of items) {
    const key = dayKey(item, isAr);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(item);
    else groups.push({ key, items: [item] });
  }

  return (
    <div className="space-y-5">
      {linkedStillLoading && (
        <p className="text-xs text-charcoal/45" role="status">
          {isAr ? 'بقية السجلات المرتبطة قيد التحميل…' : 'The rest of the related records are still loading…'}
        </p>
      )}
      {groups.map((group) => (
        <div key={group.key}>
          <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-charcoal/40">{group.key}</h4>
          <div className="space-y-2">
            {group.items.map((item) => (
              <button
                key={`${item.modelName}-${item.id}`}
                type="button"
                onClick={() => navigate(item.href)}
                className="card flex w-full items-start gap-3 p-3.5 text-start transition hover:shadow-md"
              >
                <CircleDot size={16} className="mt-0.5 shrink-0 text-copper" />
                {item.followup ? <FollowupBody card={item.followup} ownerName={item.ownerName} isAr={isAr} /> : (
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-chocolate">{item.typeLabel}</span>
                    {item.status && (
                      <span className="rounded-full bg-charcoal/8 px-2 py-0.5 text-[11px] font-semibold text-charcoal/70">{item.status}</span>
                    )}
                  </div>
                  {item.summary && <p className="mt-0.5 line-clamp-2 text-sm text-charcoal/70">{item.summary}</p>}
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-charcoal/45">
                    <span>{formatDateTime(item.date, isAr) ?? (isAr ? 'بدون تاريخ' : 'Undated')}</span>
                    {item.ownerName && (
                      <>
                        <span className="text-charcoal/25">•</span>
                        <span>{item.ownerName}</span>
                      </>
                    )}
                  </div>
                </div>
                )}
                <Chevron size={16} className="mt-0.5 shrink-0 text-charcoal/30" />
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function FollowupBody({ card, ownerName, isAr }: { card: FollowupCard; ownerName: string | null; isAr: boolean }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-bold text-chocolate">{card.title}</span>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE[card.status.tone]}`}>{card.status.label}</span>
        {card.result && <span className="rounded-full bg-charcoal/8 px-2 py-0.5 text-[11px] font-semibold text-charcoal/70">{card.result}</span>}
        {card.badge && <span className="rounded-full bg-copper px-2 py-0.5 text-[11px] font-bold text-white">{card.badge}</span>}
      </div>
      {card.lines.map((line, i) => <p key={i} className="mt-0.5 line-clamp-2 text-sm text-charcoal/70">{line}</p>)}
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-charcoal/45">
        <span>{card.datePrefix} {formatDateTime(card.dateISO, isAr) ?? (isAr ? 'بدون تاريخ' : 'Undated')}</span>
        {ownerName && (
          <>
            <span className="text-charcoal/25">•</span>
            <span>{ownerName}</span>
          </>
        )}
      </div>
    </div>
  );
}
