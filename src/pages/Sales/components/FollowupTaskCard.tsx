import { useCompanyProfile } from '@/lib/companyProfile/client';
import { useEffect, useState } from 'react';
import { MessageCircle, AlertTriangle, Clock, Flame, BellRing, PhoneIncoming, CalendarClock, ArrowUpRight } from 'lucide-react';
import type { FollowupTask, PriorityTier } from '../lib/myWork';
import { HOT_LEAD_SLA_MS, isCampaignReplied, isHotLead } from '../lib/myWork';
import { whatsappUrl } from '@/lib/phone';
import PhoneCallButton from '@/components/PhoneCallButton';
import { getFollowUpTypeConfig, getOutcome } from '@/lib/salesProcess';
import { followupReason } from '@/lib/salesProcess/followupReason';
import { useLiveSalesProcess } from '@/lib/levelZero/liveCatalog';
import { useAppStore } from '@/stores/appStore';
import { withReturnTo } from '@/lib/navigation/returnOrigin';
import { CALLER_KINDS } from '@/lib/callResult';

const CALLER_LABELS = Object.fromEntries(CALLER_KINDS.map((k) => [k.value, k])) as Record<string, { ar: string; en: string }>;

interface Props {
  task: FollowupTask;
  isAr: boolean;
  returnTo: string;
  navigate: (to: string) => void;
  /** Opens the in-app WhatsApp popup (existing thread or composer). */
  onWhatsApp: (clientId: string | null, phone: string | null) => void;
  /**
   * A WhatsApp task's chat on the sales line (owner, 2026-10-18): when given,
   * the WhatsApp button and the card itself open the conversation popup, where
   * the rep writes the follow-up; closing the chat records the result.
   */
  onOpenChat?: (task: FollowupTask) => void;
  /** Priority tier (1 hot … 5 quiet) — drives the stripe + badges. Optional so
   * other consumers (Sales Queue) keep the legacy late/channel stripe. */
  tier?: PriorityTier;
  hotLeadMinutes?: number;
  callback?: boolean;
  contactSatisfied?: boolean;
}

/** Tier → start-edge stripe color. Urgency reads before content. */
const TIER_STRIPE: Record<PriorityTier, string> = {
  1: '#DC2626', // hot lead — red
  2: '#DC2626', // customer replied — red
  3: '#D97706', // overdue — amber
  4: '#6B4226', // due today — copper
  5: '#9CA3AF', // quiet — muted
};

/** Live 5-minute countdown for a hot new lead (speed-to-lead SLA). */
function HotCountdown({ createdAtISO, isAr, minutes }: { createdAtISO: string | null; isAr: boolean; minutes: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const created = createdAtISO ? Date.parse(createdAtISO) : NaN;
  if (Number.isNaN(created)) return null;
  const left = created + minutes * 60_000 - Date.now();
  const over = left <= 0;
  const abs = Math.abs(left);
  const mm = Math.floor(abs / 60000);
  const ss = Math.floor((abs % 60000) / 1000).toString().padStart(2, '0');
  return (
    <span
      dir="ltr"
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-xs font-bold ${
        over ? 'bg-[#DC2626] text-white' : 'bg-[#DC2626]/10 text-[#DC2626] animate-pulse'
      }`}
    >
      <Flame size={11} />
      {over ? (isAr ? `تجاوز ${mm}:${ss}` : `+${mm}:${ss} over`) : `${mm}:${ss}`}
    </span>
  );
}

const FOLLOWUP_STATUS_LABELS: Record<string, { ar: string; en: string }> = {
  open: { ar: 'مفتوحة', en: 'Open' },
  in_progress: { ar: 'قيد التنفيذ', en: 'In progress' },
  scheduled: { ar: 'مجدولة', en: 'Scheduled' },
};

/** WhatsApp conversation sub-state → "what do I need to do" label. */
const WHATSAPP_STATE_LABELS: Record<string, { ar: string; en: string }> = {
  message_sent_waiting_response: { ar: 'بانتظار رد العميل', en: 'Waiting for reply' },
  no_response_expired: { ar: 'انتهى دون رد', en: 'No response' },
  replied: { ar: 'تم الرد', en: 'Replied' },
};

function fmt(iso: string | null, isAr: boolean): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(isAr ? 'ar-SA' : 'en-US', { dateStyle: 'short', timeStyle: 'short' });
}

/**
 * A single follow-up task in the My Tasks queue. The left action button is the
 * channel (Call vs WhatsApp); a colored accent + pills give fast scanning.
 */
export default function FollowupTaskCard({ task, isAr, returnTo, navigate, onWhatsApp, onOpenChat, tier, hotLeadMinutes = HOT_LEAD_SLA_MS / 60_000, callback = false, contactSatisfied = false }: Props) {
  const salesProcess = useLiveSalesProcess();
  const company = useCompanyProfile();
  const me = useAppStore((s) => s.users.find((u) => u.id === s.currentUserId)?.name_ar ?? null);
  const cfg = getFollowUpTypeConfig(task.typeKey);
  const typeLabel = cfg ? (isAr ? cfg.label_ar : cfg.label_en) : (task.typeKey ?? '');
  const late = task.bucket === 'late';
  const isWhatsApp = task.channel === 'whatsapp';
  // Why this WhatsApp follow-up exists and what to write (owner, 2026-10-18).
  const reason = isWhatsApp ? followupReason({ next_action_rule: task.nextActionRule, whatsapp_state: task.whatsappState,
    whatsapp_attempt_number: task.whatsappAttempt, escalation_reason: task.escalationReason }, salesProcess.sequences, me, company) : null;
  const objective = reason ? (isAr ? reason.ar : reason.en) : cfg ? (isAr ? cfg.objective_ar : cfg.objective_en) : '';
  const openTask = () => navigate(withReturnTo(`/model/followups/${task.followupId}`, returnTo));
  const chat = isWhatsApp && task.clientId && onOpenChat ? () => onOpenChat(task) : null;
  const wa = whatsappUrl(task.phone);
  const stripe = tier ? TIER_STRIPE[tier] : late ? '#B5462F' : isWhatsApp ? '#25D366' : '#B8734F';
  const isHot = tier === 1;
  const isReplied = tier === 2;
  // Tier 1 has three reasons (2026-10-05): an old campaign lead who replied, a
  // brand-new lead inside the 5-minute window (countdown), or any new client's
  // first call that has not been made yet.
  const oldLeadReplied = isHot && isCampaignReplied(task);
  const hotWindow = isHot && !oldLeadReplied && isHotLead(task, Date.now());

  const statusLabel = FOLLOWUP_STATUS_LABELS[task.followupStatus];
  const waState = task.whatsappState ? WHATSAPP_STATE_LABELS[task.whatsappState] : null;
  // Fresh task + the client already messaged us (webhook stamp) — that's the
  // salient fact, so it replaces the generic "message to send" chip.
  const earlyMessaged = isWhatsApp && !task.whatsappState && !!task.clientMessagedAt;
  const waNeedsSend = isWhatsApp && !task.whatsappState && !earlyMessaged; // no state yet → message to send
  const outcome = task.result ? getOutcome(task.result) : undefined;
  // A number that is not a client yet (an incoming call to register) shows as such.
  const unknownNumber = !task.clientId && (!task.clientName || task.clientName === task.phone);
  const knownCaller = task.callerKind ? CALLER_LABELS[task.callerKind] : undefined;

  return (
    <li
      className="card overflow-hidden p-0"
      style={{ borderInlineStartWidth: 4, borderInlineStartColor: stripe }}
    >
      <div className="flex flex-wrap items-stretch justify-between gap-3 p-4">
        {/* Channel action */}
        <div className="flex shrink-0 items-center">
          {isWhatsApp ? (
            task.clientId ? (
              <button
                type="button"
                onClick={() => (chat ? chat() : onWhatsApp(task.clientId, task.phone))}
                className="inline-flex items-center gap-2 rounded-lg bg-[#25D366] px-4 py-2.5 text-sm font-bold text-white transition-opacity hover:opacity-90"
              >
                <MessageCircle size={16} /> {isAr ? 'واتساب' : 'WhatsApp'}
              </button>
            ) : (
              wa && (
                <a href={wa} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg bg-[#25D366] px-4 py-2.5 text-sm font-bold text-white transition-opacity hover:opacity-90">
                  <MessageCircle size={16} /> {isAr ? 'واتساب' : 'WhatsApp'}
                </a>
              )
            )
          ) : (
            <PhoneCallButton phone={task.phone} isAr={isAr} taskId={task.followupId} className="inline-flex items-center gap-2 rounded-lg bg-copper px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-terracotta disabled:opacity-40" />
          )}
        </div>

        {/* Details — a WhatsApp task opens its chat popup; any other task the Follow-up Workspace */}
        <button
          type="button"
          onClick={chat ?? openTask}
          className="flex-1 text-start"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-chocolate">{unknownNumber ? (isAr ? 'رقم غير مسجل' : 'Unknown number') : task.clientName || (isAr ? 'عميل' : 'Client')}</span>
            <span dir="ltr" className="text-sm text-terracotta">{task.phone}</span>
            {oldLeadReplied && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#DC2626] px-2 py-0.5 text-xs font-bold text-white">
                <BellRing size={11} /> {isAr ? 'عميل قديم رد — اتصل الآن' : 'Old lead replied — call now'}
              </span>
            )}
            {isHot && !callback && !contactSatisfied && !oldLeadReplied && !hotWindow && !task.recontactLater && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#DC2626] px-2 py-0.5 text-xs font-bold text-white">
                <Flame size={11} /> {isAr ? 'عميل جديد — اتصل الآن' : 'New client — call now'}
              </span>
            )}
            {task.listBadge && (
              <span className="rounded-full bg-copper px-2.5 py-0.5 text-xs font-bold text-white">{task.listBadge}</span>
            )}
            {task.recontactLater && (
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-xs font-bold text-sky-900"
                title={isAr ? 'سُجّلت المكالمة السابقة «إعادة تواصل لاحقًا»: هذا هو الوقت الذي طلبه العميل' : 'The previous call was recorded «Recontact later»: this is the time the client asked for'}>
                <CalendarClock size={11} /> {isAr ? 'العميل طلب التواصل لاحقاً' : 'Client asked to be called later'}
              </span>
            )}
            {callback && <span className="app-chip">{isAr ? 'معاودة اتصال فائت' : 'Missed-call callback'}</span>}
            {task.callSlot === 'register' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#DC2626] px-2 py-0.5 text-xs font-bold text-white">
                <PhoneIncoming size={11} /> {isAr ? 'مكالمة واردة — سجّل النتيجة' : 'Incoming call — record the result'}
              </span>
            )}
            {task.callSlot === 'client_called' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#DC2626] px-2 py-0.5 text-xs font-bold text-white">
                <PhoneIncoming size={11} /> {isAr ? 'اتصل العميل — سجّل النتيجة هنا' : 'The client called — record the result here'}
              </span>
            )}
            {knownCaller && task.callerKind !== 'client' && <span className="app-chip">{isAr ? knownCaller.ar : knownCaller.en}</span>}
            {task.campaignDay && !oldLeadReplied && (
              <span className="rounded-full bg-sand px-2 py-0.5 text-xs font-semibold text-charcoal">
                {isAr ? 'عميل قديم — دفعة الاتصال' : 'Old lead — call batch'}
              </span>
            )}
            {hotWindow && !callback && !contactSatisfied && (
              <>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#DC2626] px-2 py-0.5 text-xs font-bold text-white">
                  <Flame size={11} /> {isAr ? 'عميل جديد — اتصل الآن' : 'HOT — call now'}
                </span>
                <HotCountdown createdAtISO={task.createdAtISO} isAr={isAr} minutes={hotLeadMinutes} />
              </>
            )}
            {isReplied && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#DC2626] px-2 py-0.5 text-xs font-bold text-white">
                <BellRing size={11} /> {isAr ? 'العميل رد — دورك' : 'Replied — your turn'}
              </span>
            )}
            {late && !isHot && (
              <span className="inline-flex items-center gap-1 rounded-full bg-terracotta px-2 py-0.5 text-xs font-bold text-white">
                <AlertTriangle size={11} /> {isAr ? 'متأخرة' : 'Overdue'}
              </span>
            )}
            {(task.priority === 'high' || task.priority === 'urgent') && (
              <span className="rounded-full bg-gold px-2 py-0.5 text-xs font-bold text-white">{isAr ? (task.priority === 'urgent' ? 'عاجلة' : 'أولوية عالية') : (task.priority === 'urgent' ? 'Urgent' : 'High priority')}</span>
            )}
          </div>
          <div className="mt-1 text-sm text-charcoal">
            <span className="font-bold text-copper">{typeLabel}</span>
            {objective ? ` — ${objective}` : ''}
          </div>
          {reason?.suggestion_ar && (
            <div className="mt-1 text-xs text-charcoal/60">
              {isAr ? 'رسالة مقترحة: ' : 'Suggested message: '}
              <span className="italic">{isAr ? reason.suggestion_ar : reason.suggestion_en ?? reason.suggestion_ar}</span>
            </div>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-charcoal/70">
            {task.scheduledISO && (
              <span className="inline-flex items-center gap-1">
                <Clock size={11} className={late ? 'text-[#B5462F]' : 'text-charcoal/40'} />
                {fmt(task.scheduledISO, isAr)}
              </span>
            )}
            {statusLabel && (
              <span className="rounded-full bg-sand/50 px-2 py-0.5 font-bold text-charcoal">
                {isAr ? statusLabel.ar : statusLabel.en}
              </span>
            )}
            {waNeedsSend && (
              <span className="rounded-full bg-[#25D366]/15 px-2 py-0.5 font-bold text-[#128C7E]">
                {isAr ? 'رسالة بحاجة للإرسال' : 'Message to send'}
              </span>
            )}
            {earlyMessaged && (
              <span className="rounded-full bg-[#10B981]/15 px-2 py-0.5 font-bold text-[#0f7a52]">
                {isAr ? 'العميل أرسل رسالة' : 'Client messaged'}
              </span>
            )}
            {waState && (
              <span className="rounded-full bg-[#25D366]/15 px-2 py-0.5 font-bold text-[#128C7E]">
                {isAr ? waState.ar : waState.en}
              </span>
            )}
            {outcome && (
              <span className="text-charcoal/60">
                {isAr ? 'النتيجة: ' : 'Result: '}
                {isAr ? outcome.label_ar : outcome.label_en}
              </span>
            )}
          </div>
        </button>
        {chat && (
          <button type="button" onClick={openTask} className="self-start inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-copper hover:bg-copper/10"
            title={isAr ? 'فتح صفحة المهمة' : 'Open the task page'}>
            {isAr ? 'المهمة' : 'Task'} <ArrowUpRight size={13} />
          </button>
        )}
      </div>
    </li>
  );
}
