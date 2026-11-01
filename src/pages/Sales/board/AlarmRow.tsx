/**
 * One alarm: what it is, whose it is, since when, and the one place that fixes it. Nothing here
 * closes an alarm: fixing the problem does, at the next check. Exceptions and disputes show only
 * when the workspace has them on and the role holds board.alarms.answer; rulings need board.alarms.rule.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowUpRight, Gavel, MessageCircle } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import { useAppStore } from '@/stores/appStore';
import { useCan, useHas } from '@/lib/access/useAccess';
import { openChatPopup } from '@/lib/chatPopup';
import { alarmAction, type BoardAlarm } from '@/lib/salesBoard/client';
import { alarmLink, awaitsRuling, closedLabel, escalationLabel, EXCEPTION_REASONS, exceptionLabel, ruleTitle, ruleWhy, urgencyLabel } from '@/lib/salesBoard/labels';

const URGENCY_CLASS: Record<string, string> = { now: 'bg-red-100 text-red-800', today: 'bg-amber-100 text-amber-800', watch: 'bg-[#f0e7d7] text-[#6b4226]', system: 'bg-gray-200 text-gray-800' };

export default function AlarmRow({ alarm, isAr, timeZone, answers, onChanged }: { alarm: BoardAlarm; isAr: boolean; timeZone: string; answers: boolean; onChanged: () => void }) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  const addToast = useAppStore((s) => s.addToast);
  const answerScope = useCan('sales', 'board.alarms.answer');
  const canRule = useHas('sales', 'board.alarms.rule');
  const [dialog, setDialog] = useState<'exception' | 'dispute' | 'rule' | null>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone, dateStyle: 'short', timeStyle: 'short' }) : '—');
  const closed = alarm.status === 'closed';
  const link = alarmLink(alarm);
  const chat = typeof alarm.detail.chat_record_id === 'string' ? alarm.detail.chat_record_id : null;
  const name = alarm.client_name ?? alarm.phone ?? t('No client', 'بلا عميل');
  const act = async (action: 'exception' | 'dispute' | 'rule', payload: Record<string, unknown>) => {
    setBusy(true);
    try { await alarmAction(alarm.id, action, payload); setDialog(null); onChanged(); }
    catch (e) { addToast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setBusy(false); }
  };
  return (
    <li className={`rounded-xl border bg-white p-3 ${alarm.escalated_at && !closed ? 'border-red-300' : 'border-[#e8d9c066]'}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${URGENCY_CLASS[alarm.urgency] ?? URGENCY_CLASS.watch}`}>{urgencyLabel(alarm.urgency, isAr)}</span>
        {alarm.is_deal && <span className="rounded-full bg-[#f0e7d7] px-2 py-0.5 text-[11px] font-bold text-[#6b4226]">{t('Deal', 'صفقة')}</span>}
        <strong className="text-sm text-[#6b4226]">{ruleTitle(alarm.rule, isAr)}</strong>
        <span className="text-sm text-charcoal/70" dir="auto">· {name}</span>
      </div>
      <p className="mt-1 text-xs text-charcoal/60">{ruleWhy(alarm.rule, isAr)}</p>
      <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-charcoal/60">
        <span>{t('Since', 'منذ')} {when(alarm.occurred_at ?? alarm.opened_at)}</span>
        <span>{alarm.owner ? (isAr ? alarm.owner.ar : alarm.owner.en) : t('Unassigned', 'بلا مسؤول')}</span>
        {alarm.escalated_at && !closed && <span className="inline-flex items-center gap-1 font-semibold text-red-700"><AlertTriangle size={11} />{t('Escalated', 'مُصعّد')}: {escalationLabel(alarm.escalation_reason, isAr)}</span>}
        {alarm.status === 'snoozed' && alarm.exception && <span>{t('Exception', 'استثناء')}: {exceptionLabel(alarm.exception.reason, isAr)} · {t('until', 'حتى')} {when(alarm.exception.until)}{alarm.exception.note ? ` · ${alarm.exception.note}` : ''}</span>}
        {alarm.status === 'disputed' && alarm.dispute && <span>{t('Disputed', 'اعتراض')}: {alarm.dispute.reason}</span>}
        {closed && <span className="font-semibold text-emerald-800">{closedLabel(alarm.closed_kind, isAr)} · {when(alarm.closed_at)}</span>}
      </p>
      {!closed && <div className="mt-2 flex flex-wrap gap-1.5">
        {chat && <button type="button" className="app-button" onClick={() => openChatPopup(chat)}><MessageCircle size={14} />{t('Open the chat', 'افتح المحادثة')}</button>}
        {link && <button type="button" className={chat ? 'app-secondary' : 'app-button'} onClick={() => navigate(link)}><ArrowUpRight size={14} />{t('Open', 'فتح')}</button>}
        {answers && answerScope !== 'none' && (alarm.status === 'open' || alarm.status === 'snoozed') && <>
          <button type="button" className="app-secondary" onClick={() => setDialog('exception')}>{t('Exception', 'استثناء')}</button>
          <button type="button" className="app-secondary" onClick={() => setDialog('dispute')}>{t('Not a problem', 'ليست مشكلة')}</button>
        </>}
        {canRule && awaitsRuling(alarm) && <button type="button" className="app-button" onClick={() => setDialog('rule')}><Gavel size={14} />{t('Rule', 'احكم')}</button>}
      </div>}
      {dialog && <Modal open onClose={() => setDialog(null)} title={dialog === 'exception' ? t('Give an exception', 'تقديم استثناء') : dialog === 'dispute' ? t('This is not a problem', 'ليست مشكلة') : t('Your ruling', 'حكمك')} maxWidth="max-w-md">
        <div className="lz-scope grid gap-3" dir={isAr ? 'rtl' : 'ltr'}>
          {dialog === 'exception' && <>
            <label className="grid gap-1 text-sm">{t('Reason', 'السبب')}<select value={reason} onChange={(e) => setReason(e.target.value)}><option value="">{t('Choose', 'اختر')}</option>{EXCEPTION_REASONS.map(([k, en, ar]) => <option key={k} value={k}>{isAr ? ar : en}</option>)}</select></label>
            <label className="grid gap-1 text-sm">{t('Review on', 'المراجعة في')}<input type="date" value={until} onChange={(e) => setUntil(e.target.value)} /></label>
          </>}
          <label className="grid gap-1 text-sm">{dialog === 'dispute' ? t('Why', 'لماذا') : t('Note', 'ملاحظة')}<textarea rows={3} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>
          {dialog === 'exception' && <button type="button" className="app-button" disabled={busy || !reason || !until} onClick={() => void act('exception', { reason, note, until: `${until}T12:00:00+03:00` })}>{t('Save', 'حفظ')}</button>}
          {dialog === 'dispute' && <button type="button" className="app-button" disabled={busy || note.trim().length < 3} onClick={() => void act('dispute', { note })}>{t('Send for a ruling', 'إرسال للحكم')}</button>}
          {dialog === 'rule' && (alarm.status === 'disputed'
            ? <span className="flex flex-wrap gap-2"><button type="button" className="app-button" disabled={busy} onClick={() => void act('rule', { ruling: 'accepted', note })}>{t('They are right', 'معه حق')}</button><button type="button" className="app-secondary" disabled={busy} onClick={() => void act('rule', { ruling: 'stands', note })}>{t('The alarm stands', 'التنبيه قائم')}</button></span>
            : <span className="flex flex-wrap gap-2"><button type="button" className="app-button" disabled={busy} onClick={() => void act('rule', { ruling: 'approved', note })}>{t('Approve', 'موافقة')}</button><button type="button" className="app-secondary" disabled={busy} onClick={() => void act('rule', { ruling: 'rejected', note })}>{t('Reject', 'رفض')}</button></span>)}
        </div>
      </Modal>}
    </li>
  );
}
