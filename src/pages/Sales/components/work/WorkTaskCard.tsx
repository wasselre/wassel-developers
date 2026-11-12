/**
 * One follow-up on My Work (L6.1): who, what to do and why, how late, and its one action — the call (logged on the
 * task first, then the phone app) or WhatsApp (the task's chat pop-up, the in-app chat, or wa.me without a client).
 * The name opens the chat pop-up for a WhatsApp task with a client, otherwise the follow-up page, with the return
 * address (F5). Replaces FollowupTaskCard: same badges and words, standard pieces and colours (PARITY D1–D27).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { ArrowUpRight, BellRing, CalendarClock, Flame, PhoneIncoming } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { lateWords } from '@/components/ui/standard/dates';
import { latinDigits, phone as formatPhone } from '@/components/ui/standard/format';
import { icons } from '@/components/ui/standard/icons';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { useCompanyProfile } from '@/lib/companyProfile/client';
import { CALLER_KINDS } from '@/lib/callResult';
import { tapThenCall } from '@/lib/levelZero/callTap';
import { useLiveSalesProcess } from '@/lib/levelZero/liveCatalog';
import { withReturnTo } from '@/lib/navigation/returnOrigin';
import { normalizePhone, telUrl, whatsappUrl } from '@/lib/phone';
import { getFollowUpTypeConfig, getOutcome } from '@/lib/salesProcess';
import { followupReason } from '@/lib/salesProcess/followupReason';
import { useAppStore } from '@/stores/appStore';
import { HOT_LEAD_SLA_MS, isCampaignReplied, isHotLead, type FollowupTask, type PriorityTier } from '../../lib/myWork';
import { fullWhen } from './workRules';
import { workText } from './workText';

const CALLER_LABELS = Object.fromEntries(CALLER_KINDS.map((k) => [k.value, k])) as Record<string, { ar: string; en: string }>;

export interface WorkTaskCardProps {
  task: FollowupTask;
  tier: PriorityTier;
  now: number;
  language: StandardLanguage;
  returnTo: string;
  navigate: (to: string) => void;
  /** Opens the in-app WhatsApp (existing thread or composer). */
  onWhatsApp: (clientId: string, phone: string | null) => void;
  /** A WhatsApp task's chat pop-up (owner, 2026-10-18); when given, the WhatsApp action and the name open it. */
  onOpenChat?: (task: FollowupTask) => void;
  hotLeadMinutes?: number;
  callback?: boolean;
  contactSatisfied?: boolean;
  /** This card's action is the screen state's one main button (P1.2); the others are secondary. */
  main?: boolean;
}

/** Live countdown for a hot new lead (speed-to-lead target); ticks every second, never pulses (F6). */
function HotCountdown({ createdAtISO, minutes, language }: { createdAtISO: string | null; minutes: number; language: StandardLanguage }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  const created = createdAtISO ? Date.parse(createdAtISO) : NaN;
  if (Number.isNaN(created)) return null;
  const left = created + minutes * 60_000 - Date.now();
  const over = left <= 0;
  const abs = Math.abs(left);
  const time = `${Math.floor(abs / 60000)}:${Math.floor((abs % 60000) / 1000).toString().padStart(2, '0')}`;
  return (
    <StatusChip tone={over ? 'danger' : 'sand'}>
      <Num>{over ? workText(language).over(time) : time}</Num>
    </StatusChip>
  );
}

/** BW-1: the card's one action is «سجّل النتيجة» instead of the call. */
export function recordsFirst(task: Pick<FollowupTask, 'callSlot'>, contactSatisfied: boolean): boolean {
  return task.callSlot === 'register' || task.callSlot === 'client_called' || contactSatisfied;
}

export function WorkTaskCard({
  task, tier, now, language, returnTo, navigate, onWhatsApp, onOpenChat,
  hotLeadMinutes = HOT_LEAD_SLA_MS / 60_000, callback = false, contactSatisfied = false, main = false,
}: WorkTaskCardProps) {
  const t = workText(language);
  const isAr = language === 'ar';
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
  const isHot = tier === 1;
  const isReplied = tier === 2;
  // Tier 1 has three reasons (2026-10-05): an old campaign lead who replied, a brand-new lead inside the hot window
  // (countdown), or any new client's first call that has not been made yet.
  const oldLeadReplied = isHot && isCampaignReplied(task);
  const hotWindow = isHot && !oldLeadReplied && isHotLead(task, Date.now());
  const statusLabel = t.status[task.followupStatus];
  const waState = task.whatsappState ? t.waState[task.whatsappState] : null;
  // A fresh task whose client already messaged us: that fact replaces "message to send".
  const earlyMessaged = isWhatsApp && !task.whatsappState && !!task.clientMessagedAt;
  const waNeedsSend = isWhatsApp && !task.whatsappState && !earlyMessaged;
  const outcome = task.result ? getOutcome(task.result) : undefined;
  // A number that is not a client yet (an incoming call to register) shows as such.
  const unknownNumber = !task.clientId && (!task.clientName || task.clientName === task.phone);
  const knownCaller = task.callerKind ? CALLER_LABELS[task.callerKind] : undefined;
  const scheduled = task.scheduledISO ? Date.parse(task.scheduledISO) : NaN;
  const lateness = late && Number.isFinite(scheduled) ? lateWords(now - scheduled, language) : '';
  const when = fullWhen(task.scheduledISO, now, language);
  const shownPhone = task.phone ? (normalizePhone(latinDigits(task.phone)) ? formatPhone(task.phone) : latinDigits(task.phone)) : '';

  // The one action (L6.1). BW-1: when the call already happened (an incoming call to record, a client who called about
  // this task, an answered inbound call), the action records the result; calling back stays as a quiet second button,
  // so no outbound call tap is logged by mistake.
  const recordFirst = recordsFirst(task, contactSatisfied);
  const tone = recordFirst ? 'quiet' : main ? 'main' : 'secondary';
  let action;
  if (isWhatsApp) {
    const wa = whatsappUrl(task.phone);
    if (task.clientId) {
      const clientId = task.clientId;
      action = <Button tone={tone} icon={<icons.whatsapp />} aria-haspopup="dialog" onClick={() => (chat ? chat() : onWhatsApp(clientId, task.phone))}>{t.whatsapp}</Button>;
    } else if (wa) {
      action = <Button tone={tone} icon={<icons.whatsapp />} onClick={() => { window.open(wa, '_blank', 'noopener,noreferrer'); }}>{t.whatsapp}</Button>;
    }
  } else {
    const href = telUrl(task.phone);
    action = (
      <Button
        tone={tone}
        icon={<icons.phone />}
        data-call-task={task.followupId}
        disabledReason={href ? undefined : t.noNumber}
        onClick={() => { if (href) void tapThenCall(task.followupId, href); }}
      >
        {t.call}
      </Button>
    );
  }
  const record = recordFirst
    ? <Button tone={main ? 'main' : 'secondary'} icon={<icons.tasks />} onClick={openTask}>{t.record}</Button>
    : null;

  const chips: Array<{ key: string; tone: 'danger' | 'sand' | 'quiet'; icon?: ReactNode; text: ReactNode; title?: string }> = [];
  // P11.2: late is said in words with how late («متأخرة ساعتين»), on hot leads too.
  if (late) chips.push({ key: 'late', tone: 'danger', text: lateness || t.overdue });
  if (oldLeadReplied) chips.push({ key: 'old-replied', tone: 'sand', icon: <BellRing aria-hidden="true" />, text: t.oldLeadReplied });
  if (isHot && !callback && !contactSatisfied && !oldLeadReplied && !hotWindow && !task.recontactLater) chips.push({ key: 'new', tone: 'sand', icon: <Flame aria-hidden="true" />, text: t.newClientNow });
  if (hotWindow && !callback && !contactSatisfied) chips.push({ key: 'hot', tone: 'sand', icon: <Flame aria-hidden="true" />, text: t.hotNow });
  if (task.listBadge) chips.push({ key: 'badge', tone: 'sand', text: task.listBadge });
  if (task.recontactLater) chips.push({ key: 'recontact', tone: 'sand', icon: <CalendarClock aria-hidden="true" />, text: t.recontact, title: t.recontactTitle });
  if (callback) chips.push({ key: 'callback', tone: 'sand', text: t.callback });
  if (task.callSlot === 'register') chips.push({ key: 'register', tone: 'sand', icon: <PhoneIncoming aria-hidden="true" />, text: t.register });
  if (task.callSlot === 'client_called') chips.push({ key: 'client-called', tone: 'sand', icon: <PhoneIncoming aria-hidden="true" />, text: t.clientCalled });
  if (knownCaller && task.callerKind !== 'client') chips.push({ key: 'caller', tone: 'quiet', text: isAr ? knownCaller.ar : knownCaller.en });
  if (task.campaignDay && !oldLeadReplied) chips.push({ key: 'campaign', tone: 'quiet', text: t.campaign });
  if (isReplied) chips.push({ key: 'replied', tone: 'sand', icon: <BellRing aria-hidden="true" />, text: t.replied });
  if (task.priority === 'high' || task.priority === 'urgent') chips.push({ key: 'priority', tone: 'sand', text: task.priority === 'urgent' ? t.urgent : t.high });
  if (statusLabel) chips.push({ key: 'status', tone: 'quiet', text: statusLabel });
  if (waNeedsSend) chips.push({ key: 'to-send', tone: 'sand', text: t.waToSend });
  if (earlyMessaged) chips.push({ key: 'messaged', tone: 'sand', text: t.clientMessaged });
  if (waState) chips.push({ key: 'wa-state', tone: 'quiet', text: waState });

  return (
    <li className={`my-work-card${late ? ' my-work-card--late' : ''}`} data-task={task.followupId}>
      <div className="my-work-card__text">
        <div className="my-work-card__who">
          <button type="button" className="my-work-card__name" aria-haspopup={chat ? 'dialog' : undefined} onClick={chat ?? openTask}>
            {unknownNumber ? t.unknownNumber : task.clientName || t.client}
          </button>
          {shownPhone && <bdi dir="ltr" className="my-work-card__phone">{shownPhone}</bdi>}
        </div>
        {(typeLabel || objective) && (
          <p className="my-work-card__step">
            {typeLabel}
            {objective ? <span className="my-work-card__why">{` — ${objective}`}</span> : null}
          </p>
        )}
        {reason?.suggestion_ar && (
          <p className="my-work-card__why">{t.suggested}{isAr ? reason.suggestion_ar : reason.suggestion_en ?? reason.suggestion_ar}</p>
        )}
        {contactSatisfied && <p className="my-work-card__notice">{t.satisfied}</p>}
        {(chips.length > 0 || hotWindow) && (
          <div className="my-work-card__chips">
            {chips.map((chip) => (
              <span key={chip.key} title={chip.title}>
                <StatusChip tone={chip.tone}><span className="my-work-chip-line">{chip.icon}{typeof chip.text === 'string' ? <Num>{chip.text}</Num> : chip.text}</span></StatusChip>
              </span>
            ))}
            {hotWindow && !callback && !contactSatisfied && <HotCountdown createdAtISO={task.createdAtISO} minutes={hotLeadMinutes} language={language} />}
          </div>
        )}
        {(when || outcome) && (
          <p className="my-work-card__meta">
            {when && <Num>{when}</Num>}
            {outcome && <span>{t.result}{isAr ? outcome.label_ar : outcome.label_en}</span>}
          </p>
        )}
      </div>
      <div className="my-work-card__actions">
        {record}
        {action}
        {chat && !recordFirst && (
          <Button tone="quiet" title={t.taskTitle} aria-label={t.taskTitle} icon={<ArrowUpRight aria-hidden="true" />} onClick={openTask}>{t.task}</Button>
        )}
      </div>
    </li>
  );
}
