import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, CircleDot } from 'lucide-react';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { formatDate, toDateValue } from '@/components/ui/standard/dates';
import { LoadingShapes } from '@/components/ui/standard/States';
import { buildClientTimeline, type ClientView, type ClientViewCtx, type TimelineItem } from '../../lib/clientView';
import { describeFollowup, type FollowupCard, type FollowupTone } from '../../lib/followupTimeline';
import { useAppStore } from '@/stores/appStore';
import { when } from './tabParts';

interface TimelineTabProps {
  view: ClientView;
  ctx: ClientViewCtx;
  isAr: boolean;
}

/** B1.6: done is green; open and cancelled are not late, so they are sand and quiet. */
const TONE: Record<FollowupTone, StatusTone> = {
  open: 'sand',
  done: 'success',
  cancelled: 'quiet',
};

type Row = TimelineItem & { followup?: FollowupCard };

/** Group key for a timeline item: its Riyadh calendar day (C4, B6.3/B6.4), or "Undated". */
function dayKey(item: TimelineItem, isAr: boolean): string {
  const at = item.date ? new Date(item.date) : null;
  if (!at || Number.isNaN(at.getTime())) return isAr ? 'بدون تاريخ' : 'Undated';
  return formatDate(toDateValue(at), new Date(), isAr ? 'ar' : 'en');
}

/** Chronological cross-model activity stream, grouped by day. Read-only; each
 *  item opens its source record. WhatsApp is on its own channel (excluded here). */
export default function TimelineTab({ view, ctx, isAr }: TimelineTabProps) {
  const navigate = useNavigate();
  const language = isAr ? 'ar' : 'en';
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
  // «رجوع» points right in Arabic, so "open" points left (B5.4).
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
    if (linkedStillLoading) return <LoadingShapes variant="list" rows={3} label={isAr ? 'جارٍ تحميل السجلات المرتبطة…' : 'Loading related records…'} />;
    return (
      <p className="client-tab__note">
        {isAr ? 'لا يوجد نشاط مسجل بعد. ستظهر هنا المتابعات والمواعيد والزيارات عند إضافتها.' : 'No activity recorded yet. Follow-ups, appointments and visits appear here once added.'}
      </p>
    );
  }

  // Preserve the newest-first order while grouping by day.
  const groups: { key: string; items: Row[] }[] = [];
  for (const item of items) {
    const key = dayKey(item, isAr);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(item);
    else groups.push({ key, items: [item] });
  }
  const undated = isAr ? 'بدون تاريخ' : 'Undated';

  return (
    <div className="client-tab" data-client-tab="timeline">
      {linkedStillLoading && (
        <p className="client-tab__meta" role="status">
          {isAr ? 'بقية السجلات المرتبطة قيد التحميل…' : 'The rest of the related records are still loading…'}
        </p>
      )}
      {groups.map((group, index) => (
        <section key={`${group.key}-${index}`} aria-labelledby={`client-timeline-day-${index}`}>
          <h3 id={`client-timeline-day-${index}`} className="client-tab__group-title">{group.key}</h3>
          <ul className="client-tab__list">
            {group.items.map((item) => (
              <li key={`${item.modelName}-${item.id}`}>
                <button type="button" onClick={() => navigate(item.href)} className="client-tab__row">
                  <span className="client-tab__row-icon" aria-hidden="true"><CircleDot /></span>
                  {item.followup ? <FollowupBody card={item.followup} ownerName={item.ownerName} language={language} undated={undated} /> : (
                    <span className="client-tab__row-body">
                      <span className="client-tab__chips">
                        <span className="client-tab__sub">{item.typeLabel}</span>
                        {item.status && <StatusChip tone="quiet">{item.status}</StatusChip>}
                      </span>
                      {item.summary && <span className="client-tab__text client-tab__clamp">{item.summary}</span>}
                      <span className="client-tab__meta">
                        {when(item.date, language) ?? undated}
                        {item.ownerName ? ` · ${item.ownerName}` : ''}
                      </span>
                    </span>
                  )}
                  <span className="client-tab__row-end" aria-hidden="true"><Chevron /></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function FollowupBody({ card, ownerName, language, undated }: { card: FollowupCard; ownerName: string | null; language: 'ar' | 'en'; undated: string }) {
  return (
    <span className="client-tab__row-body">
      <span className="client-tab__chips">
        <span className="client-tab__sub">{card.title}</span>
        <StatusChip tone={TONE[card.status.tone]}>{card.status.label}</StatusChip>
        {card.result && <StatusChip tone="quiet">{card.result}</StatusChip>}
        {card.badge && <StatusChip tone="sand">{card.badge}</StatusChip>}
      </span>
      {card.lines.map((line, i) => <span key={i} className="client-tab__text client-tab__clamp">{line}</span>)}
      <span className="client-tab__meta">
        {card.datePrefix} {when(card.dateISO, language) ?? undated}
        {ownerName ? ` · ${ownerName}` : ''}
      </span>
    </span>
  );
}
