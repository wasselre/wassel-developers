/**
 * One alarm: what it is, whose it is, since when, and the one place that fixes it. Nothing here
 * closes an alarm: fixing the problem does, at the next check. Exceptions and disputes show only
 * when the workspace has them on and the role holds board.alarms.answer; rulings need board.alarms.rule.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowUpRight, Gavel, MessageCircle } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useCan, useHas } from '@/lib/access/useAccess';
import { openChatPopup } from '@/lib/chatPopup';
import { alarmAction, type BoardAlarm } from '@/lib/salesBoard/client';
import { alarmLink, awaitsRuling, closedLabel, escalationLabel, EXCEPTION_REASONS, exceptionLabel, ruleTitle, ruleWhy, urgencyLabel } from '@/lib/salesBoard/labels';
import { BoardItem, useBoardWords, type Fact } from './BoardParts';
import { when } from './boardFormat';
import { addDays } from '@/components/ui/standard/dates';
import { zonedDate } from '@/lib/levelZero/report';

const URGENCY_TONE: Record<string, StatusTone> = { now: 'danger', today: 'sand', watch: 'quiet', system: 'quiet' };

/** Late on the board: escalated and still open, or open at the "now" urgency (L1.3). */
export const alarmIsLate = (a: BoardAlarm) => a.status !== 'closed' && (!!a.escalated_at || (a.status === 'open' && a.urgency === 'now'));

type Dialog = 'exception' | 'dispute' | 'rule';

/**
 * The review dates the server accepts (MB-RV-01): it saves <date>T12:00+03:00 only when that is after now and at
 * most `maxDays` ahead, so before noon in Riyadh the window is today … today + maxDays − 1, after noon tomorrow …
 * today + maxDays.
 */
export function exceptionWindow(now: Date, maxDays: number) {
  const today = zonedDate(now, 'Asia/Riyadh');
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', hourCycle: 'h23' }).format(now));
  const beforeNoon = hour < 12;
  return { min: beforeNoon ? today : addDays(today, 1), max: addDays(today, beforeNoon ? maxDays - 1 : maxDays) };
}

export default function AlarmRow({ alarm, timeZone, answers, onChanged, maxDays = 31 }: { alarm: BoardAlarm; timeZone: string; answers: boolean; onChanged: () => void; maxDays?: number }) {
  const { isAr, t } = useBoardWords();
  const navigate = useNavigate();
  const answerScope = useCan('sales', 'board.alarms.answer');
  const canRule = useHas('sales', 'board.alarms.rule');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const at = (iso: string | null) => when(iso, timeZone, isAr);
  const closed = alarm.status === 'closed';
  const link = alarmLink(alarm);
  const chat = typeof alarm.detail.chat_record_id === 'string' ? alarm.detail.chat_record_id : null;
  const name = alarm.client_name ?? alarm.phone ?? t('No client', 'بلا عميل');
  const late = alarmIsLate(alarm);
  const since = alarm.occurred_at ?? alarm.opened_at;
  const lateMs = late && since ? Date.now() - Date.parse(since) : undefined;
  const close = () => { setDialog(null); setFailure(null); };
  const act = async (action: Dialog, payload: Record<string, unknown>, key: string) => {
    setBusy(key);
    try { await alarmAction(alarm.id, action, payload); close(); onChanged(); }
    catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      setFailure((f) => ({ message: t(`Not saved: ${detail}. What you wrote is still here.`, `لم يُحفظ: ${detail}. ما كتبته ما زال هنا.`), attempt: (f?.attempt ?? 0) + 1 }));
    } finally { setBusy(null); }
  };

  const facts: Fact[] = [
    { key: 'since', label: <>{t('Since', 'منذ')} <bdi>{at(since)}</bdi></> },
    ...(alarm.escalated_at && !closed ? [{ key: 'esc', late: true, label: <span className="inline-flex items-center gap-1"><AlertTriangle size={14} aria-hidden="true" />{t('Escalated', 'مُصعّد')}: {escalationLabel(alarm.escalation_reason, isAr)}</span> }] : []),
    ...(alarm.status === 'snoozed' && alarm.exception ? [{ key: 'exc', label: <>{t('Exception', 'استثناء')}: {exceptionLabel(alarm.exception.reason, isAr)} · {t('until', 'حتى')} <bdi>{at(alarm.exception.until)}</bdi>{alarm.exception.note ? ` · ${alarm.exception.note}` : ''}</> }] : []),
    ...(alarm.status === 'disputed' && alarm.dispute ? [{ key: 'dis', label: <>{t('Disputed', 'اعتراض')}: {alarm.dispute.reason}</> }] : []),
    ...(closed ? [{ key: 'closed', label: <strong>{closedLabel(alarm.closed_kind, isAr)} · <bdi>{at(alarm.closed_at)}</bdi></strong> }] : []),
  ];
  const canAnswer = answers && answerScope !== 'none' && (alarm.status === 'open' || alarm.status === 'snoozed');
  const actions = closed ? null : <>
    {chat && <Button tone="secondary" icon={<MessageCircle aria-hidden="true" />} onClick={() => openChatPopup(chat)}>{t('Open the chat', 'افتح المحادثة')}</Button>}
    {link && <Button tone="secondary" icon={<ArrowUpRight aria-hidden="true" />} onClick={() => navigate(link)}>{t('Open', 'فتح')}</Button>}
    {canAnswer && <>
      <Button tone="quiet" onClick={() => setDialog('exception')}>{t('Exception', 'استثناء')}</Button>
      <Button tone="quiet" onClick={() => setDialog('dispute')}>{t('Not a problem', 'ليست مشكلة')}</Button>
    </>}
    {canRule && awaitsRuling(alarm) && <Button tone="secondary" icon={<Gavel aria-hidden="true" />} onClick={() => setDialog('rule')}>{t('Rule', 'احكم')}</Button>}
  </>;

  // MB-UI-6: the pop-up names the alarm and its client.
  const base = dialog === 'exception' ? t('Give an exception', 'تقديم استثناء') : dialog === 'dispute' ? t('This is not a problem', 'ليست مشكلة') : t('Your ruling', 'حكمك');
  const title = `${base}: ${ruleTitle(alarm.rule, isAr)} · ${name}`;
  const reviewWindow = exceptionWindow(new Date(), maxDays);
  const disputed = alarm.status === 'disputed';
  const primary = dialog === 'exception'
    ? { label: t('Save', 'حفظ'), busy: busy === 'save', disabledReason: !reason ? t('Choose a reason', 'اختر السبب') : !until ? t('Choose the review date', 'اختر تاريخ المراجعة') : undefined, onClick: () => act('exception', { reason, note, until: `${until}T12:00:00+03:00` }, 'save') }
    : dialog === 'dispute'
      ? { label: t('Send for a ruling', 'إرسال للحكم'), busy: busy === 'send', disabledReason: note.trim().length < 3 ? t('Write why, in a few words', 'اكتب السبب في كلمات') : undefined, onClick: () => act('dispute', { note }, 'send') }
      : disputed
        ? { label: t('They are right', 'معه حق'), busy: busy === 'a', onClick: () => act('rule', { ruling: 'accepted', note }, 'a') }
        : { label: t('Approve', 'موافقة'), busy: busy === 'a', onClick: () => act('rule', { ruling: 'approved', note }, 'a') };
  const secondary = dialog === 'rule'
    ? (disputed
      ? { label: t('The alarm stands', 'التنبيه قائم'), busy: busy === 'b', onClick: () => act('rule', { ruling: 'stands', note }, 'b') }
      : { label: t('Reject', 'رفض'), busy: busy === 'b', onClick: () => act('rule', { ruling: 'rejected', note }, 'b') })
    : undefined;

  return (
    <>
      <BoardItem
        late={late}
        quiet={closed}
        chips={<>
          <StatusChip tone={late ? 'danger' : URGENCY_TONE[alarm.urgency] ?? 'quiet'} late={lateMs}>{urgencyLabel(alarm.urgency, isAr)}</StatusChip>
          {alarm.is_deal && <StatusChip tone="sand">{t('Deal', 'صفقة')}</StatusChip>}
        </>}
        title={<>{ruleTitle(alarm.rule, isAr)} · <span dir="auto">{name}</span></>}
        reason={ruleWhy(alarm.rule, isAr) || undefined}
        ownerLabel={t('Owner', 'المسؤول')}
        owner={alarm.owner ? (isAr ? alarm.owner.ar : alarm.owner.en) : t('Unassigned', 'بلا مسؤول')}
        facts={facts}
        actions={actions}
      />
      <Overlay open={dialog !== null} onClose={close} title={title} primary={dialog ? primary : undefined} secondary={secondary}>
        <div className="board__dialog">
          {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
          {dialog === 'rule' && (alarm.status === 'disputed' && alarm.dispute
            ? <p className="board__item-reason"><strong>{t('Disputed', 'اعتراض')}</strong>: {alarm.dispute.reason}{alarm.dispute.by ? ` · ${isAr ? alarm.dispute.by.ar : alarm.dispute.by.en}` : ''}</p>
            : alarm.exception && <p className="board__item-reason"><strong>{t('Exception', 'استثناء')}</strong>: {exceptionLabel(alarm.exception.reason, isAr)} · {t('until', 'حتى')} <bdi>{at(alarm.exception.until)}</bdi>{alarm.exception.note ? ` · ${alarm.exception.note}` : ''}{alarm.exception.by ? ` · ${isAr ? alarm.exception.by.ar : alarm.exception.by.en}` : ''}</p>)}
          {dialog === 'exception' && <>
            <ChoiceButtons label={t('Reason', 'السبب')} options={EXCEPTION_REASONS.map(([k, en, ar]) => ({ value: k, label: isAr ? ar : en }))} value={reason} onChange={setReason} />
            <DatePicker label={t('Review on', 'المراجعة في')} value={until} onChange={setUntil} min={reviewWindow.min} max={reviewWindow.max} />
          </>}
          <TextField textarea rows={3} maxLength={1000} label={dialog === 'dispute' ? t('Why', 'لماذا') : t('Note', 'ملاحظة')} value={note} onChange={(v) => setNote(v)} />
        </div>
      </Overlay>
    </>
  );
}
