/**
 * Level Zero: customer messages waiting for a reply, at the top of My Work.
 * Each card counts down to its deadline (same pattern as the hot-lead
 * countdown on FollowupTaskCard) and offers: open the conversation, "No reply
 * needed" (with a reason) and "I'll get back by…" (creates a promised-answer
 * task). Deadlines, routing and escalation are decided by the database
 * (docs/level-zero.md); this screen only shows and acts.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BellRing, Clock, MessageCircle, MessageSquareOff, Timer } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { openManyChatPopup } from '@/lib/manychatPopup';
import { MANYCHAT_CONVERSATION_ACCOUNT, manychatConversationUrl } from '@/lib/manychatConversation';
import { isoToZoned, zonedToIso } from '@/lib/access/zonedTime';
import {
  NO_REPLY_REASONS, byUrgency, countdown, isLate, loadResponseBoard, markNoReplyNeeded, noReplyError, promiseAnswer, promiseError,
  type NoReplyReason, type Obligation, type ResponseBoard,
} from '@/lib/levelZero/responses';
import { isPhoneQuery, matchesNameOrPhone, normalizeName } from '../lib/salesClientFilters';

const REFRESH_MS = 30_000;

interface PanelProps {
  isAr: boolean;
  /** Managers' team view: every open and late obligation. */
  all: boolean;
  search: string;
  navigate: (to: string) => void;
  onWhatsApp: (clientId: string, phone: string | null) => void;
}

export default function ObligationsPanel({ isAr, all, search, navigate, onWhatsApp }: PanelProps) {
  const [board, setBoard] = useState<ResponseBoard | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    try { setBoard(await loadResponseBoard(all)); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [all]);
  useEffect(() => {
    void reload();
    const t = setInterval(() => void reload(), REFRESH_MS);
    return () => clearInterval(t);
  }, [reload]);
  const now = useNow();
  const list = useMemo(() => (board?.obligations ?? [])
    .filter((o) => matchesNameOrPhone(o.client_name ?? null, o.customer_phone, search)
      || (!isPhoneQuery(search) && normalizeName(o.preview).includes(normalizeName(search.trim()))))
    .sort(byUrgency(now)), [board, search, now]);

  if (error) return <p className="app-notice" role="alert">{isAr ? 'تعذر تحميل الرسائل المنتظرة: ' : 'Waiting messages could not be loaded: '}{error}</p>;
  // Nothing captured yet (capture is an activation switch): keep My Work unchanged.
  if (!board || (!board.capture_enabled && !list.length)) return null;
  const late = list.filter((o) => isLate(o, now)).length;
  return (
    <section aria-label={isAr ? 'رسائل بانتظار الرد' : 'Messages waiting for a reply'} className="mb-6">
      <h3 className="mb-3 flex flex-wrap items-center gap-2 font-bold text-chocolate">
        <MessageCircle size={18} /> {isAr ? 'رسائل بانتظار الرد' : 'Messages waiting for a reply'}
        <span className="app-chip">{list.length}</span>
        {late > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-[#DC2626] px-2 py-0.5 text-xs font-bold text-white"><AlertTriangle size={11} />{isAr ? `${late} متأخرة` : `${late} late`}</span>}
      </h3>
      {!list.length ? <p className="text-sm text-charcoal/60">{isAr ? 'لا توجد رسائل بانتظار ردك.' : 'No messages are waiting for your reply.'}</p> : (
        <ul className="app-task-list">
          {list.map((o) => <ObligationCard key={o.id} obligation={o} timeZone={board.timezone} now={now} isAr={isAr} showAssignee={all}
            navigate={navigate} onWhatsApp={onWhatsApp} onDone={reload} />)}
        </ul>
      )}
    </section>
  );
}

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return now;
}

interface CardProps {
  obligation: Obligation;
  timeZone: string;
  now: number;
  isAr: boolean;
  showAssignee: boolean;
  navigate: (to: string) => void;
  onWhatsApp: (clientId: string, phone: string | null) => void;
  onDone: () => Promise<void> | void;
}

const COVERAGE: Record<string, [string, string]> = { customer_service: ['Customer service', 'خدمة العملاء'], sales: ['Sales', 'المبيعات'] };

export function ObligationCard({ obligation: o, timeZone, now, isAr, showAssignee, onWhatsApp, onDone }: CardProps) {
  const users = useAppStore((s) => s.users);
  const [mode, setMode] = useState<'none' | 'no_reply' | 'promise'>('none');
  const [reason, setReason] = useState<NoReplyReason | ''>('');
  const [note, setNote] = useState('');
  const [due, setDue] = useState(() => isoToZoned(new Date(Date.now() + 3600_000).toISOString(), timeZone));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const late = isLate(o, now);
  const left = countdown(o.due_at, now);
  const soon = !late && !!left && left.seconds <= 120;
  const stripe = late ? '#DC2626' : soon ? '#D97706' : '#4C3C70';
  const person = (id: string | null) => {
    const u = users.find((x) => x.id === id);
    return u ? (isAr ? u.name_ar : u.name_en) : (isAr ? 'غير معيّن' : 'Unassigned');
  };
  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone, dateStyle: 'short', timeStyle: 'short' }) : '');
  const conversation = o.manychat_contact_id && manychatConversationUrl(MANYCHAT_CONVERSATION_ACCOUNT, o.manychat_contact_id)
    ? () => openManyChatPopup(o.manychat_contact_id!, o.client_name || o.customer_phone, o.client_id)
    : o.client_id ? () => onWhatsApp(o.client_id!, o.customer_phone) : null;

  const submit = async () => {
    const dueIso = zonedToIso(due, timeZone);
    const problem = mode === 'no_reply' ? noReplyError(reason, note, isAr) : promiseError(dueIso, note, Date.now(), isAr);
    if (problem) { setError(problem); return; }
    setBusy(true); setError('');
    try {
      if (mode === 'no_reply') await markNoReplyNeeded(o.id, reason as NoReplyReason, note.trim() || null);
      else await promiseAnswer(o.id, dueIso!, note.trim());
      setMode('none'); setNote(''); setReason('');
      await onDone();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  return (
    <li className="card overflow-hidden p-0" style={{ borderInlineStartWidth: 4, borderInlineStartColor: stripe }}>
      <div className="flex flex-wrap items-stretch justify-between gap-3 p-4">
        <div className="flex shrink-0 items-center">
          {conversation && (
            <button type="button" onClick={conversation} className="inline-flex items-center gap-2 rounded-lg bg-[#25D366] px-4 py-2.5 text-sm font-bold text-white transition-opacity hover:opacity-90">
              <MessageCircle size={16} /> {isAr ? 'فتح المحادثة' : 'Open conversation'}
            </button>
          )}
        </div>
        <div className="flex-1 text-start">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-chocolate">{o.client_name || (isAr ? 'عميل جديد' : 'New contact')}</span>
            <span dir="ltr" className="text-sm text-terracotta">{o.customer_phone}</span>
            {left && (
              <span dir="ltr" className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-xs font-bold ${late ? 'bg-[#DC2626] text-white' : soon ? 'bg-[#D97706]/15 text-[#B45309] animate-pulse' : 'bg-sand/60 text-charcoal'}`}>
                <Timer size={11} /> {late ? (isAr ? `متأخر ${left.label}` : `+${left.label} late`) : left.label}
              </span>
            )}
            {o.outside_hours && <span className="app-chip">{isAr ? 'وصلت خارج الدوام' : 'Arrived outside hours'}</span>}
            {o.messages > 1 && <span className="app-chip">{isAr ? `${o.messages} رسائل` : `${o.messages} messages`}</span>}
            {o.exception && <span className="rounded-full bg-gold px-2 py-0.5 text-xs font-bold text-white">{isAr ? 'يحتاج ربط بعميل' : 'Needs a client link'}</span>}
          </div>
          {o.preview && <p className="mt-1 text-sm text-charcoal line-clamp-2">“{o.preview}”</p>}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-charcoal/70">
            <span className="inline-flex items-center gap-1"><Clock size={11} className="text-charcoal/40" />{isAr ? 'أول رسالة ' : 'First message '}{fmt(o.first_arrival_at)}</span>
            {o.due_at && <span className="inline-flex items-center gap-1"><BellRing size={11} className="text-charcoal/40" />{isAr ? 'المهلة ' : 'Due '}{fmt(o.due_at)}</span>}
            {o.coverage && <span className="rounded-full bg-sand/50 px-2 py-0.5 font-bold text-charcoal">{COVERAGE[o.coverage]?.[isAr ? 1 : 0]}</span>}
            {(showAssignee || !o.mine) && <span>{isAr ? 'المسؤول: ' : 'Responsible: '}{person(o.assigned_user_id)}{o.backup_user_id ? ` · ${isAr ? 'الاحتياطي' : 'backup'}: ${person(o.backup_user_id)}` : ''}</span>}
          </div>
          {mode === 'none' && (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="app-secondary" onClick={() => { setMode('no_reply'); setError(''); }}><MessageSquareOff size={14} />{isAr ? 'لا يحتاج رداً' : 'No reply needed'}</button>
              <button type="button" className="app-secondary" disabled={!o.client_id} title={!o.client_id ? (isAr ? 'اربط المحادثة بعميل أولاً' : 'Link the conversation to a client first') : undefined}
                onClick={() => { setMode('promise'); setError(''); }}><Timer size={14} />{isAr ? 'سأعود للعميل بحلول…' : 'I’ll get back by…'}</button>
            </div>
          )}
          {mode !== 'none' && (
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {mode === 'no_reply' ? (
                <label className="grid gap-1 text-xs font-semibold text-charcoal/70">{isAr ? 'السبب' : 'Reason'}
                  <select value={reason} onChange={(e) => setReason(e.target.value as NoReplyReason | '')} className="rounded-lg border border-sand px-3 py-2 text-sm">
                    <option value="">{isAr ? 'اختر…' : 'Choose…'}</option>
                    {NO_REPLY_REASONS.map(([k, en, ar]) => <option key={k} value={k}>{isAr ? ar : en}</option>)}
                  </select>
                </label>
              ) : (
                <label className="grid gap-1 text-xs font-semibold text-charcoal/70">{isAr ? `سأعود بحلول (${timeZone})` : `I’ll get back by (${timeZone})`}
                  <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} className="rounded-lg border border-sand px-3 py-2 text-sm" />
                </label>
              )}
              <label className="grid gap-1 text-xs font-semibold text-charcoal/70">
                {mode === 'promise' ? (isAr ? 'ما الذي ستعود به؟' : 'What will you get back with?') : (isAr ? 'ملاحظة' : 'Note')}
                <input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} className="rounded-lg border border-sand px-3 py-2 text-sm" />
              </label>
              {error && <p role="alert" className="text-xs text-red-700 sm:col-span-2">{error}</p>}
              <div className="flex gap-2 sm:col-span-2">
                <button type="button" className="app-button" disabled={busy} onClick={() => void submit()}>{isAr ? 'حفظ' : 'Save'}</button>
                <button type="button" className="app-secondary" disabled={busy} onClick={() => { setMode('none'); setError(''); }}>{isAr ? 'إلغاء' : 'Cancel'}</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}
