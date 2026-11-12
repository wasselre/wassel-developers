import ClientAgentReview from '@/lib/whatsappAgent/ClientAgentReview';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bot, User, Headset, Search, Send, CalendarCheck, LifeBuoy, HelpCircle, PenLine, ShieldQuestion, Flag, Globe, BellRing,
  MessageSquare, CalendarDays, RefreshCw, type LucideIcon,
} from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { LoadingShapes } from '@/components/ui/standard/States';
import { Num } from '@/components/ui/standard/Num';
import { useAiActivity } from '@/pages/Chats/lib/aiActivity';
import { buildAiEvents, type AiEvent, type AiEventKind } from '@/pages/Chats/lib/aiActivityText';
import { usePrefFieldFormat } from '@/pages/Chats/lib/usePrefFieldFormat';
import { requestFailureText, TabCard, when } from './tabParts';

/**
 * The client's AI timeline (operator, 2026-10-05: "a timeline showing us the AI
 * and the customer interactions together"). One list, newest first: the
 * customer's messages, the AI's replies, and everything the AI did — searches,
 * projects sent, visits booked, questions to a rep, handoffs, what it saved on
 * the client (and what it heard but left), follow-up results, portal
 * registrations, officer notices. Filter: everything / AI only / changes only.
 */

const ICON: Record<AiEventKind, LucideIcon> = {
  customer: User, ai_reply: Bot, rep: Headset, search: Search, sent: Send, booked: CalendarCheck,
  handoff: LifeBuoy, asked: HelpCircle, change: PenLine, kept: ShieldQuestion, outcome: Flag, portal: Globe,
  officer: BellRing, followup_msg: MessageSquare, booking: CalendarDays,
};

/** B1.6: only "done" is green and only "failed" is red; a warning is said in words, in bold earth. */
const TONE_CLASS: Record<NonNullable<AiEvent['tone']>, string> = {
  ok: 'client-tab__event-text--ok', warn: 'client-tab__event-text--warn', bad: 'client-tab__event-text--bad', muted: 'client-tab__event-text--muted',
};

type Filter = 'all' | 'ai' | 'changes';
const CHANGE_KINDS = new Set<AiEventKind>(['change', 'kept', 'outcome']);

export default function AiTimelineTab({ clientId, isAr }: { clientId: string; isAr: boolean }) {
  const { t } = useTranslation();
  const language = isAr ? 'ar' : 'en';
  const { fieldLabel, formatValue } = usePrefFieldFormat();
  const { data, error, loading, reload } = useAiActivity(clientId, null, 0);
  const [filter, setFilter] = useState<Filter>('all');
  const [attempt, setAttempt] = useState(1);

  const events = useMemo(
    () => (data ? buildAiEvents(data, t, isAr, fieldLabel, formatValue, { withMessages: true }) : []),
    [data, t, isAr, fieldLabel, formatValue],
  );
  const shown = events.filter((e) => (filter === 'all' ? true : filter === 'changes' ? CHANGE_KINDS.has(e.kind) : e.kind !== 'customer' && e.kind !== 'rep'));
  const retry = async () => {
    setAttempt((n) => n + 1);
    await reload();
  };

  return (
    <div className="client-tab" data-client-tab="ai">
      <div data-foreign-part className="client-tab__foreign"><ClientAgentReview clientId={clientId} isAr={isAr} /></div>
      <TabCard
        title={t('clients.ai_timeline.title')}
        titleId="client-ai-timeline-title"
        actions={<IconButton label={t('chats.ai_act.refresh')} icon={<RefreshCw />} onClick={() => void reload()} disabled={loading} aria-busy={loading} />}
      >
        <ChoiceButtons
          label={isAr ? 'ما يظهر' : 'What to show'}
          options={(['all', 'ai', 'changes'] as const).map((f) => ({ value: f, label: t(`clients.ai_timeline.f_${f}`) }))}
          value={filter}
          onChange={(value) => setFilter(value as Filter)}
        />
        {error && (
          <FailureBanner
            message={`${isAr ? 'لم نتمكن من تحميل سجل المساعد.' : 'The assistant history did not load.'} ${requestFailureText(error, isAr, 'load')}`}
            attempt={attempt}
            onRetry={retry}
            placement="in-place"
          />
        )}
        {!data && !error && <LoadingShapes variant="list" rows={3} label={isAr ? 'جارٍ تحميل سجل المساعد…' : 'Loading the assistant history…'} />}
        {data && shown.length === 0 && events.length === 0 && (
          <p className="client-tab__note">{isAr ? 'لا شيء بعد. ستظهر هنا رسائل العميل وردود المساعد وما فعله.' : 'Nothing yet. The client’s messages, the assistant’s replies and what it did appear here.'}</p>
        )}
        {data && shown.length === 0 && events.length > 0 && (
          // BW-CT-6: the history is not empty; this filter is.
          <div className="client-tab__empty">
            <p className="client-tab__text">{isAr ? 'لا شيء يطابق هذا الاختيار. في السجل أحداث أخرى.' : 'Nothing matches this choice. The history has other events.'}</p>
            <div><Button tone="secondary" onClick={() => setFilter('all')}>{t('clients.ai_timeline.f_all')}</Button></div>
          </div>
        )}
        {data && data.messages.length >= 80 && filter !== 'changes' && (
          <p className="client-tab__meta">{t('clients.ai_timeline.messages_capped', { n: data.messages.length })}</p>
        )}
        {shown.length > 0 && (
          <ol className="client-tab__list">
            {shown.map((e) => {
              const Icon = ICON[e.kind];
              return (
                <li key={e.id} className={`client-tab__event${e.kind === 'customer' ? ' client-tab__event--customer' : ''}`}>
                  <span className="client-tab__timeline-icon" aria-hidden="true"><Icon /></span>
                  <div className="client-tab__row-body">
                    <p className="client-tab__meta">
                      <strong>{t(`clients.ai_timeline.k_${e.kind}`)}</strong>
                      {' · '}
                      <Num>{when(e.at, language) ?? ''}</Num>
                    </p>
                    <p className={`client-tab__text client-tab__event-text ${e.tone ? TONE_CLASS[e.tone] : ''}`.trim()}>{e.text}</p>
                    {e.detail && <p className="client-tab__meta">{e.detail}</p>}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </TabCard>
    </div>
  );
}
