import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, CircleDot } from 'lucide-react';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { formatDate, toDateValue } from '@/components/ui/standard/dates';
import { LoadingShapes } from '@/components/ui/standard/States';
import { buildClientTimeline, type ClientView, type ClientViewCtx, type TimelineItem } from '../../lib/clientView';
import { describeFollowup, type FollowupCard, type FollowupTone } from '../../lib/followupTimeline';
import { useAppStore } from '@/stores/appStore';
import { LEASING_HANDOFF_EVENT, leasingHandoffMoments, loadLeasingHandoffs, type LeasingHandoff } from '../../lib/leasingHandoffs';
import { loadRetirements, retirementMoments, type Retirement, type RetirementMoment } from '../../lib/retirements';
import { when } from './tabParts';
import { CorrectOutcomeButton } from '../outcome/CorrectOutcomeButton';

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

type Row = TimelineItem & { followup?: FollowupCard; data?: Record<string, unknown>; moment?: RetirementMoment };

/** Which row was opened, so back can return focus to it (C2, BW-CT-5). Per tab, gone once used. */
const OPENED_KEY = 'client-timeline-opened';
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;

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
  // When they were retired and came back is in the change history, not in a record of its own. Where it can't be read,
  // the rest of the activity stays as it is.
  const [retirements, setRetirements] = useState<Retirement[]>([]);
  useEffect(() => {
    let current = true;
    void loadRetirements(view.id).then((list) => { if (current) setRetirements(Array.isArray(list) ? list : []); }, () => undefined);
    return () => { current = false; };
  }, [view.id, view.isRetired]);
  // Each time they were sent to the leasing team; where the list can't be read, the rest of the activity stays as it is.
  const [handoffs, setHandoffs] = useState<LeasingHandoff[]>([]);
  useEffect(() => {
    let current = true;
    const read = () => { void loadLeasingHandoffs(view.id).then((list) => { if (current) setHandoffs(Array.isArray(list) ? list : []); }, () => undefined); };
    read();
    // A send from this page or a chat beside it shows here at once (review BW-P3-4).
    window.addEventListener(LEASING_HANDOFF_EVENT, read);
    return () => { current = false; window.removeEventListener(LEASING_HANDOFF_EVENT, read); };
  }, [view.id]);
  // Follow-ups say what they are (type, status, result, why, what came next)
  // and sit on the day they were done, cancelled or are due.
  const items = useMemo<Row[]>(() => {
    const rows: Row[] = buildClientTimeline(ctx, view.id).map((item) => {
      if (item.modelName !== 'followups') return item;
      const rec = ctx.records[item.modelId]?.find((r) => r.id === item.id);
      if (!rec) return item;
      const followup = describeFollowup(rec.data, isAr, rec.updated_at);
      return { ...item, followup, data: rec.data, date: followup.dateISO ?? item.date };
    });
    for (const moment of [...retirementMoments(retirements, language), ...leasingHandoffMoments(handoffs, language)]) {
      const by = ctx.users.find((u) => u.id === moment.by);
      rows.push({ id: moment.key, modelId: '', modelName: moment.key.startsWith('leasing-') ? 'leasing' : 'retirement', typeLabel: moment.title, date: moment.at, ownerName: by ? (isAr ? by.name_ar || by.name_en : by.name_en || by.name_ar) : null, status: null, summary: moment.line, href: '', moment });
    }
    const t = (r: Row) => { const v = r.date ? Date.parse(r.date) : NaN; return Number.isNaN(v) ? -Infinity : v; };
    return rows.sort((a, b) => t(b) - t(a));
  }, [ctx, view.id, isAr, language, retirements, handoffs]);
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

  // C2 / lesson 1: back from a record focuses the row that opened it, only while focus is still on the page body.
  useEffect(() => {
    let key: string | null = null;
    try { key = sessionStorage.getItem(OPENED_KEY); } catch { key = null; }
    if (!key) return;
    const frame = requestAnimationFrame(() => {
      const row = [...document.querySelectorAll<HTMLButtonElement>('[data-timeline-row]')].find((el) => el.dataset.timelineRow === key);
      if (row && (document.activeElement === document.body || document.activeElement === null)) row.focus();
      try { sessionStorage.removeItem(OPENED_KEY); } catch { /* storage blocked: nothing to clear */ }
    });
    return () => cancelAnimationFrame(frame);
  }, [items.length]);
  const open = (item: Row) => {
    try { sessionStorage.setItem(OPENED_KEY, `${item.modelName}-${item.id}`); } catch { /* storage blocked: focus is not restored */ }
    navigate(item.href);
  };
  /** UI-4 (W5): a stored date is never a summary; it is the item's date already, or written in B6.3. */
  const summaryOf = (item: Row) => {
    const text = item.summary?.trim();
    if (!text) return null;
    if (!ISO_DATE.test(text)) return text;
    if (item.date && Date.parse(text) === Date.parse(item.date)) return null;
    return when(text, language);
  };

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
              <li key={`${item.modelName}-${item.id}`} className={item.data ? 'client-tab__row-line' : undefined}>
                {item.moment ? (
                  <div className="client-tab__row client-tab__row--still" data-client-moment={item.id}>
                    <span className="client-tab__row-icon" aria-hidden="true"><CircleDot /></span>
                    <span className="client-tab__row-body">
                      <span className="client-tab__chips"><span className="client-tab__sub">{item.typeLabel}</span></span>
                      {item.summary && <span className="client-tab__text"><bdi>{item.summary}</bdi></span>}
                      <span className="client-tab__meta">{when(item.date, language) ?? undated}{item.ownerName ? <> · <bdi>{item.ownerName}</bdi></> : ''}</span>
                    </span>
                  </div>
                ) : (
                <button type="button" onClick={() => open(item)} className="client-tab__row" data-timeline-row={`${item.modelName}-${item.id}`}>
                  <span className="client-tab__row-icon" aria-hidden="true"><CircleDot /></span>
                  {item.followup ? <FollowupBody card={item.followup} ownerName={item.ownerName} language={language} undated={undated} /> : (
                    <span className="client-tab__row-body">
                      <span className="client-tab__chips">
                        <span className="client-tab__sub">{item.typeLabel}</span>
                        {item.status && <StatusChip tone="quiet">{item.status}</StatusChip>}
                      </span>
                      {summaryOf(item) && <span className="client-tab__text client-tab__clamp">{summaryOf(item)}</span>}
                      <span className="client-tab__meta">
                        {when(item.date, language) ?? undated}
                        {item.ownerName ? ` · ${item.ownerName}` : ''}
                      </span>
                    </span>
                  )}
                  <span className="client-tab__row-end" aria-hidden="true"><Chevron /></span>
                </button>
                )}
                {item.data && <CorrectOutcomeButton followup={{ id: item.id, data: item.data }} about={[item.followup?.title, item.followup?.result].filter(Boolean).join(' · ')} />}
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
