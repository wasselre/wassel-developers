import { useEffect, useState } from 'react';
import { CalendarX } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { useMarketingDraft } from '../MarketingFeedback';
import { dayInRange, type Text } from './CalendarModel';

/**
 * A work's planned date. A chosen date stays a draft until Save; dismissing the picker or leaving never writes a plan.
 * `offer` is the day the work was dropped on: it fills the draft exactly as picking that day does.
 */
export function CalendarPlanDate({ title, value, recordId, disabled, main = false, offer, text, onCommit, onClear, onSaved }: {
  title: string; value: string; recordId: string; disabled: boolean; text: Text;
  /** The pop-up is about this one work, so its Save is the pop-up's main button. */
  main?: boolean;
  offer?: string;
  onCommit: (day: string) => Promise<boolean>;
  onClear?: () => void;
  onSaved?: () => void;
}) {
  const [draft, setDraft, clearDraft] = useMarketingDraft(`marketing-plan-date:${recordId}`, value, { ready: true, canEdit: true, version: value || 'undated', clean: (next) => typeof next === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(next) ? next : value });
  const [acknowledged, setAcknowledged] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => { setAcknowledged(null); setInvalid(false); }, [value]);
  // Once, when the work is dropped: a date picked afterwards is the person's own.
  useEffect(() => { if (offer) setDraft(offer); }, [offer]);
  const changed = Boolean(draft) && draft !== (acknowledged ?? value);
  const commit = async () => {
    if (!changed) { setInvalid(false); return; }
    if (!dayInRange(draft)) { setInvalid(true); return; }
    setInvalid(false);
    if (await onCommit(draft)) { clearDraft(draft); setAcknowledged(draft); onSaved?.(); }
  };
  return (
    <div className="cal-date" role="group" aria-label={text(`موعد ${title}`, `Date for ${title}`)}>
      <DatePicker value={draft} label={value ? text('غيّر الموعد', 'Change the date') : text('الموعد', 'Date')} disabled={disabled} allowPast clearable={false}
        onChange={(next) => { setDraft(next); setInvalid(false); }} />
      {changed && <Button tone={main ? 'main' : 'secondary'} disabled={disabled} onClick={commit}>{text('حفظ', 'Save')}</Button>}
      {onClear && <Button tone="quiet" icon={<CalendarX />} disabled={disabled} onClick={onClear} aria-label={text(`أزل موعد ${title}`, `Clear the date of ${title}`)}>{text('أزل الموعد', 'Clear the date')}</Button>}
      {invalid && <p className="cal-date-error" role="alert">{text('اختر تاريخًا بين سنة مضت وثلاث سنوات قادمة.', 'Choose a date from a year ago to three years ahead.')}</p>}
    </div>
  );
}
