import { useLayoutEffect, useRef, useState } from 'react';
import { useCompanyProfile } from '@/lib/companyProfile/client';
import { ClipboardCheck, ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord } from '@/types';
import { getFollowUpTypeConfig } from '@/lib/salesProcess';
import type { ChatOutcomeSuggestion } from '@/lib/chatSuggestions/client';
import { outcomeLabel, taskTypeLabel } from '../lib/useChatOutcomeSuggestion';
import { followupReason } from '@/lib/salesProcess/followupReason';
import { useLiveSalesProcess } from '@/lib/levelZero/liveCatalog';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { Num } from '@/components/ui/standard/Num';
import { lateWords } from '@/components/ui/standard/dates';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { whenText } from './chatFormat';
import './chats.css';

/**
 * ChatTaskBar — the client's open follow-up, shown where the rep actually works.
 *
 * WHY
 *   Measured 2026-09-27: 6 in 7 follow-ups closed without an outcome, because
 *   the outcome picker lived on a separate screen and reps work in the chat.
 *   This bar keeps the task in view under the chat header. Recording the
 *   outcome opens the normal completion modal — the follow-up is completed
 *   through the same path as everywhere else, so the outcome workflows fire
 *   exactly once.
 *
 * Since 2026-09-29 the AI's suggested outcome (chat_outcome_suggestions) lives
 * in the «النتائج» tab of the «اقتراحات الذكاء الاصطناعي» card; this bar only
 * shows a compact chip «نتيجة مقترحة: …» that opens that tab. The
 * suggestion is loaded ONCE per chat (useChatOutcomeSuggestion in ChatDetail)
 * and passed in; `live` is already filtered to THIS task.
 *
 * Design standard: the due time in Riyadh time with Latin digits (B6.3, B6.8), a late task says how late in words
 * (P11.2), the state as a chip (P11.1) and the action as a secondary button (the composer's send is the main one).
 */
export default function ChatTaskBar({
  task,
  live,
  onRecordOutcome,
  onShowSuggestion,
  compact = false,
  others = [],
  onShowOthers,
}: {
  /** Phone (UI-M1): one row — the task, how late, the action — with the rest behind a tap on the task. */
  compact?: boolean;
  task: AppRecord;
  /** The AI's suggestion for THIS task, or null. */
  live: ChatOutcomeSuggestion | null;
  /** Open the completion modal without a suggestion (no live one). */
  onRecordOutcome: (suggestion: ChatOutcomeSuggestion | null, preselect: boolean) => void;
  /** Bring the AI card's «النتائج» tab into view. */
  onShowSuggestion: () => void;
  /** BW-W3A-9: the client's other open tasks, most overdue first; «+N مفتوحة · متأخرة …» opens their list. */
  others?: AppRecord[];
  onShowOthers?: () => void;
}) {
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const { t } = useTranslation();
  const salesProcess = useLiveSalesProcess();
  const company = useCompanyProfile();
  const me = useAppStore((s) => s.users.find((u) => u.id === s.currentUserId)?.name_ar ?? null);

  const d = task.data as Record<string, unknown>;
  const typeLabel = taskTypeLabel(task, isAr);
  // Why this follow-up exists and what to write (owner, 2026-10-18).
  const reason = followupReason(d, salesProcess.sequences, me, company);
  const suggestion = reason ? (isAr ? reason.suggestion_ar : reason.suggestion_en ?? reason.suggestion_ar) : undefined;

  const waState = typeof d.whatsapp_state === 'string' ? d.whatsapp_state : null;
  const stateLabel =
    waState === 'replied'
      ? t('chats.task.state_replied')
      : waState === 'message_sent_waiting_response'
        ? t('chats.task.state_waiting')
        : null;

  const due = typeof d.scheduled_datetime === 'string' ? new Date(d.scheduled_datetime) : null;
  const dueValid = due && !Number.isNaN(due.getTime());
  const dueLabel = dueValid ? whenText(d.scheduled_datetime as string, language) : null;
  const lateBy = dueValid ? Date.now() - due.getTime() : 0;

  const fromType = typeof d.handed_over_from_type === 'string' ? d.handed_over_from_type : null;
  const fromCfg = fromType ? getFollowUpTypeConfig(fromType) : undefined;
  const fromLabel = fromCfg ? (isAr ? fromCfg.label_ar : fromCfg.label_en) : null;

  const [open, setOpen] = useState(false);
  const phone = useNarrowScreen();
  // UI-3B-1: a computer's bar as narrow as a phone's (a conversation beside the list inside the Sales frame) takes the
  // phone's short words too, so «تسجيل النتيجة» never drops alone to a second line.
  const barRef = useRef<HTMLDivElement | null>(null);
  const [tight, setTight] = useState(false);
  useLayoutEffect(() => {
    const element = barRef.current;
    if (!element || !compact) return;
    const update = () => { const width = element.getBoundingClientRect().width; if (width > 0) setTight(width < TIGHT_BAR); };
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [compact]);
  // The most overdue of the other open tasks says how late it is, so an older late task is never hidden in the chat.
  const firstOther = others[0];
  const otherDue = firstOther && typeof firstOther.data.scheduled_datetime === 'string' ? Date.parse(firstOther.data.scheduled_datetime) : NaN;
  const otherLate = Number.isFinite(otherDue) ? Date.now() - otherDue : 0;
  const othersRest = `${isAr ? 'مفتوحة' : 'open'}${otherLate > 60_000 ? ` · ${lateWords(otherLate, language)}` : ''}`;
  const othersText = `+${others.length} ${othersRest}`;
  // FCL-UI-4: «+N» keeps its sign before the number in a right-to-left line.
  const count = <bdi dir="ltr">{`+${others.length}`}</bdi>;
  const more = others.length > 0 && onShowOthers && (
    <span className="chats-task__more">
      <Button
        tone="secondary"
        onClick={onShowOthers}
        aria-haspopup="dialog"
        aria-label={isAr ? `المهام المفتوحة الأخرى: ${othersText}` : `Other open tasks: ${othersText}`}
        data-late={otherLate > 60_000 || undefined}
      >
        {count} <Num>{othersRest}</Num>
      </Button>
    </span>
  );
  // FCL-UI-2: on a phone the «+N» of the other open tasks rides in the late chip, so the task's type keeps its room.
  const phoneRow = compact && (phone || tight);
  const phoneCount = phoneRow && others.length > 0;
  // FCL-UI-2: the phone's one row says how late in short («متأخرة 2س» / "2h late"); the full words are read out.
  const late = lateBy > 60_000 && (
    <StatusChip tone="danger">
      {phoneRow
        ? <><span aria-hidden="true"><Num>{shortLate(lateBy, isAr)}</Num></span><span className="standard-visually-hidden">{lateWords(lateBy, language)}</span></>
        : <Num>{lateWords(lateBy, language)}</Num>}
      {phoneCount && <> · {count}</>}
    </StatusChip>
  );
  const details = (
    <>
      {stateLabel && <StatusChip tone={waState === 'replied' ? 'success' : 'sand'}>{stateLabel}</StatusChip>}
      {dueLabel && <span className="chats-task__meta"><Num>{t('chats.task.due', { when: dueLabel })}</Num></span>}
      {fromLabel && <span className="chats-task__meta">{t('chats.task.picked_up_from', { type: fromLabel })}</span>}
    </>
  );
  const reasonLine = reason && (
    <p className="chats-task__reason">
      {isAr ? 'السبب: ' : 'Why: '}{isAr ? reason.ar : reason.en}
      {suggestion && <span className="chats-task__suggestion">{isAr ? 'رسالة مقترحة: ' : 'Suggested message: '}{suggestion}</span>}
    </p>
  );
  const action = (
    <span className="chats-task__action">
      {live ? (
        <Button tone="secondary" icon={<Sparkles />} onClick={onShowSuggestion} title={t('chats.task.suggested_open')}>
          {t('chats.task.suggested_chip', { outcome: outcomeLabel(live, isAr) })}
        </Button>
      ) : (
        <Button tone="secondary" onClick={() => onRecordOutcome(null, false)} aria-label={phoneRow ? t('chats.task.record_outcome') : undefined}>
          {/* A phone's one row: «النتيجة» / "Outcome"; read out in full. */}
          {phoneRow ? (isAr ? 'النتيجة' : 'Outcome') : t('chats.task.record_outcome')}
        </Button>
      )}
    </span>
  );

  if (compact) {
    const Chevron = open ? ChevronUp : ChevronDown;
    return (
      <div ref={barRef} className="chats-task chats-task--compact" dir={isAr ? 'rtl' : 'ltr'}>
        <div className="chats-task__row">
          <button type="button" className="chats-task__toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <Chevron aria-hidden="true" className="chats-task__icon" />
            {/* The task's type alone fits the phone's one row; the full line is read out. */}
            <span className="chats-task__title"><span className="standard-visually-hidden">{t('chats.task.current', { type: '' })}</span>{typeLabel}</span>
            {/* The toggle's name says the other open tasks in full (DC-BW-1). */}
            {phoneCount && <span className="standard-visually-hidden"> · {othersText}</span>}
            {/* A phone's one row says «+N» more open tasks when the bar's own task is not late and none of them is. */}
            {phoneCount && !(lateBy > 60_000) && !(otherLate > 60_000) && <span className="chats-task__badge" aria-hidden="true">{count}</span>}
          </button>
          {late}
          {/* DC-UI-3: the bar's own task is on time but another open task is late: the late pair, «+1 · متأخرة 4ي». */}
          {phoneCount && !(lateBy > 60_000) && otherLate > 60_000 && (
            <StatusChip tone="danger">
              <span aria-hidden="true">{count} · <Num>{shortLate(otherLate, isAr)}</Num></span>
              <span className="standard-visually-hidden">{othersText}</span>
            </StatusChip>
          )}
          {!phoneRow && more}
          {action}
        </div>
        {open && (
          <>
            <div className="chats-task__details">{phoneRow && more}{details}</div>
            {reasonLine}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="chats-task" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="chats-task__row">
        <span className="chats-task__title">
          <ClipboardCheck aria-hidden="true" className="chats-task__icon" />
          {t('chats.task.current', { type: typeLabel })}
        </span>
        {late}
        {more}
        {details}
        {action}
      </div>
      {reasonLine}
    </div>
  );
}

/** Under this width a computer's one-row task bar says things as briefly as a phone's (UI-3B-1). */
const TIGHT_BAR = 720;

/** How late, short, for a phone's one row: «متأخرة 2س» / "2h late" (days ي/d, hours س/h, minutes د/m). */
export function shortLate(milliseconds: number, isAr: boolean): string {
  const minutes = Math.max(1, Math.floor(milliseconds / 60_000));
  const hours = Math.floor(milliseconds / 3_600_000);
  const days = Math.floor(milliseconds / 86_400_000);
  const [amount, ar, en] = days ? [days, 'ي', 'd'] : hours ? [hours, 'س', 'h'] : [minutes, 'د', 'm'];
  return isAr ? `متأخرة ${amount}${ar}` : `${amount}${en} late`;
}
