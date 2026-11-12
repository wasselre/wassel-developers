import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { Num } from '@/components/ui/standard/Num';
import { fuWhen } from '../standard';
import { useAppStore } from '@/stores/appStore';
import CallHistoryPanel from '@/pages/Records/components/CallHistoryPanel';
import { sortTimeline, pickEntryDate, getOutcome, getFollowUpTypeConfig, type TimelineEntry } from '@/lib/salesProcess';
import type { AppModel, AppRecord } from '@/types';

interface TimelinePanelProps {
  clientId: string | null;
  currentFollowupId: string | null;
  phones: string[];
  /** Show the call-history section at the bottom (default true). The guided-mission
   *  Context step splits follow-ups and calls into separate popups, so it passes false. */
  showCalls?: boolean;
  /** Optional heading override; omit for the default "Timeline". */
  heading?: string | null;
  /** When provided, clicking an entry calls this instead of navigating away
   *  (the Context popup uses it to open the record's details in a modal). */
  onSelectEntry?: (modelName: string, recordId: string) => void;
}

function recordsForClient(model: AppModel | undefined, records: Record<string, AppRecord[]>, clientId: string, linkSlug: string): AppRecord[] {
  if (!model) return [];
  return (records[model.id] ?? []).filter((r) => {
    const v = r.data[linkSlug];
    return v === clientId || (Array.isArray(v) && v.includes(clientId));
  });
}

/** Compact chronological client history: follow-ups, appointments, visits + live calls. */
export default function TimelinePanel({ clientId, currentFollowupId, phones, showCalls = true, heading, onSelectEntry }: TimelinePanelProps) {
  const { models, records, language, users } = useAppStore();
  const isAr = language === 'ar';
  const navigate = useNavigate();

  const entries = useMemo<TimelineEntry[]>(() => {
    if (!clientId) return [];
    const out: TimelineEntry[] = [];
    const fuModel = models.find((m) => m.name === 'followups');
    const apModel = models.find((m) => m.name === 'appointments');
    const vModel = models.find((m) => m.name === 'visits');

    // Value helpers for the inline summary rows. Language is baked in (isAr is a
    // dep), so switching language rebuilds — fine for a transient popup.
    const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
    const fmtDate = (v: unknown): string => fuWhen(v, isAr ? 'ar' : 'en');
    const userName = (id: unknown): string => {
      if (typeof id !== 'string' || !id) return '';
      const u = users.find((x) => x.id === id);
      return u ? ((isAr ? u.name_ar : u.name_en) || u.email || '') : '';
    };
    const rows = (defs: Array<[string, string, string]>) =>
      defs.filter(([, , val]) => val).map(([label_ar, label_en, value]) => ({ label_ar, label_en, value }));

    for (const r of recordsForClient(fuModel, records, clientId, 'client_id')) {
      if (r.id === currentFollowupId) continue;
      const type = Array.isArray(r.data.followup_type) ? r.data.followup_type[0] : r.data.followup_type;
      const typeCfg = getFollowUpTypeConfig(typeof type === 'string' ? type : null);
      const outcome = getOutcome(r.data.call_result as string);
      out.push({
        id: r.id, kind: 'followup', at: pickEntryDate(r.data, r.created_at) ?? r.created_at,
        title_ar: 'متابعة', title_en: 'Follow-up',
        subtitle_ar: outcome?.label_ar ?? (typeCfg?.label_ar ?? String(type ?? '')),
        subtitle_en: outcome?.label_en ?? (typeCfg?.label_en ?? String(type ?? '')),
        model_name: 'followups', record_id: r.id, tone: outcome?.tone,
        summary: rows([
          ['النوع', 'Type', typeCfg ? (isAr ? typeCfg.label_ar : typeCfg.label_en) : str(type)],
          ['النتيجة', 'Outcome', outcome ? (isAr ? outcome.label_ar : outcome.label_en) : ''],
          ['المندوب', 'Sales rep', userName(r.data.sales_rep)],
          ['ملاحظات', 'Notes', str(r.data.outcome_notes) || str(r.data.notes)],
          ['إعادة تواصل', 'Next contact', fmtDate(r.data.reschedule_contact_date)],
        ]),
      });
    }
    for (const r of recordsForClient(apModel, records, clientId, 'client_id')) {
      out.push({
        id: r.id, kind: 'appointment', at: pickEntryDate(r.data, r.created_at) ?? r.created_at,
        title_ar: 'موعد', title_en: 'Appointment',
        subtitle_ar: String(r.data.appointment_status ?? ''), subtitle_en: String(r.data.appointment_status ?? ''),
        model_name: 'appointments', record_id: r.id,
        summary: rows([
          ['الحالة', 'Status', str(r.data.appointment_status)],
          ['التاريخ', 'Date', fmtDate(r.data.appointment_date) || fmtDate(r.data.scheduled_datetime)],
          ['المندوب', 'Sales rep', userName(r.data.sales_rep)],
          ['ملاحظات', 'Notes', str(r.data.notes)],
        ]),
      });
    }
    for (const r of recordsForClient(vModel, records, clientId, 'client_id')) {
      const ratingRaw = r.data.visit_rating;
      const ratingNum = ratingRaw == null || ratingRaw === '' ? null : Number(ratingRaw);
      const hasRating = ratingNum != null && Number.isFinite(ratingNum);
      out.push({
        id: r.id, kind: 'visit', at: pickEntryDate(r.data, r.created_at) ?? r.created_at,
        title_ar: 'زيارة', title_en: 'Visit', model_name: 'visits', record_id: r.id,
        subtitle_ar: hasRating ? `تقييم الزيارة: ${ratingNum}/5` : undefined,
        subtitle_en: hasRating ? `Visit rating: ${ratingNum}/5` : undefined,
        tone: hasRating ? (ratingNum <= 2 ? 'negative' : ratingNum >= 4 ? 'positive' : 'neutral') : undefined,
        summary: rows([
          ['التقييم', 'Rating', hasRating ? `${ratingNum}/5` : ''],
          ['التاريخ', 'Date', fmtDate(r.data.visit_date)],
          ['ملاحظات', 'Notes', str(r.data.visit_notes) || str(r.data.notes)],
        ]),
      });
    }
    return sortTimeline(out, 'desc');
  }, [clientId, currentFollowupId, models, records, users, isAr]);

  const toneColor = (t?: string) => (t === 'positive' ? '#2F5634' : t === 'negative' ? '#8E2F22' : '#B8734F');
  const fmt = (iso: string) => fuWhen(iso, isAr ? 'ar' : 'en');

  return (
    <section className="fu-stack fu-timeline" aria-label={heading ?? (isAr ? 'السجل الزمني' : 'Timeline')}>
      {heading !== null ? (
        <h2 className="fu-card__title">{heading ?? (isAr ? 'السجل الزمني' : 'Timeline')}</h2>
      ) : null}
      {entries.length === 0 ? (
        <p className="fu-text">{isAr ? 'لا توجد أحداث سابقة' : 'No prior activity'}</p>
      ) : (
        <ol className="fu-list">
          {entries.slice(0, 12).map((e) => (
            <TimelineRow
              key={`${e.kind}-${e.id}`}
              entry={e}
              isAr={isAr}
              toneColor={toneColor}
              fmt={fmt}
              onOpenFull={
                e.model_name && e.record_id
                  ? () => {
                      if (onSelectEntry) onSelectEntry(e.model_name!, e.record_id!);
                      else navigate(`/model/${e.model_name}/${e.record_id}`);
                    }
                  : undefined
              }
            />
          ))}
        </ol>
      )}
      {entries.length > 12 && <p className="fu-hint">{isAr ? <>آخر <Num>12</Num> من <Num>{entries.length}</Num> حدثاً.</> : <>The latest <Num>12</Num> of <Num>{entries.length}</Num> events.</>}</p>}
      {showCalls && phones.length > 0 && (
        <div className="fu-stack">
          <h3>{isAr ? 'المكالمات' : 'Calls'}</h3>
          <CallHistoryPanel phones={phones} chrome="naked" />
        </div>
      )}
    </section>
  );
}

/** One timeline entry. Tapping it expands an inline read-only summary (outcome, notes, rep…); the expanded panel
 *  keeps «فتح السجل الكامل» for when it's wanted. */
function TimelineRow({
  entry, isAr, toneColor, fmt, onOpenFull,
}: {
  entry: TimelineEntry;
  isAr: boolean;
  toneColor: (t?: string) => string;
  fmt: (iso: string) => string;
  onOpenFull?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const summary = entry.summary ?? [];
  const canExpand = summary.length > 0;
  const subtitle = isAr ? entry.subtitle_ar : entry.subtitle_en;

  return (
    <li className="fu-stack">
      <button type="button" className="fu-timeline__row" aria-expanded={canExpand ? expanded : undefined}
        onClick={() => (canExpand ? setExpanded((v) => !v) : onOpenFull?.())}>
        <span className="fu-timeline__dot" aria-hidden="true" style={{ background: toneColor(entry.tone) }} />
        <span className="fu-grow fu-stack">
          <span className="fu-strong">{isAr ? entry.title_ar : entry.title_en}{subtitle && <> — {subtitle}</>}</span>
          <span className="fu-meta"><Num>{fmt(entry.at)}</Num></span>
        </span>
        {canExpand ? <ChevronDown aria-hidden="true" className={`fu-small-icon${expanded ? ' fu-rotate' : ''}`} /> : null}
      </button>

      {expanded && canExpand ? (
        <div className="fu-quote fu-stack">
          <dl className="fu-facts">
            {summary.map((row) => (
              <div key={row.label_en}>
                <dt>{isAr ? row.label_ar : row.label_en}</dt>
                <dd className="fu-paragraph">{row.value}</dd>
              </div>
            ))}
          </dl>
          {onOpenFull ? (
            <div><Button tone="quiet" icon={<ExternalLink aria-hidden="true" />} onClick={onOpenFull}>{isAr ? 'فتح السجل الكامل' : 'Open full record'}</Button></div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
