/**
 * «بانتظار الفريق» (owner review, 12 Dec 2026): what the WhatsApp assistant left for a person, as one list with a
 * filter chip per kind and its count (chips only filter, owner rule 5), urgent rows first (P13.S5.5). Each row says
 * what it is (an icon and the kind), when it came, the customer's own words, and its actions at the row's end.
 * Behaviour is unchanged: the same calls, the same permissions (P13.S8.2).
 */
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { FilterChip, StatusChip } from '@/components/ui/standard/Chips';
import { TextField } from '@/components/ui/standard/Field';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { StandardLink } from '@/components/ui/standard/Link';
import { icons } from '@/components/ui/standard/icons';
import { formatFull } from '@/components/ui/standard/dates';
import { preferenceReviewLines } from '@/lib/whatsappAgent/preferenceReview';
import { reviewKindLine } from '@/lib/whatsappAgent/reviewKinds';
import type { T } from './parts';

export interface QueueFeed {
  review: Array<{ id: string; kind: string; client_id: string; payload: Record<string, unknown>; status: string; answer?: string; created_at?: string }>;
  conversations: Array<{ session: string; chat_wid: string; client_id: string; status: string; turns: number; updated_at?: string }>;
  deliveries: Array<{ id: string; client_id: string; status: string; reconcile_error?: string; created_at?: string }>;
  jobs: Array<{ id: string; client_id?: string; status: string }>;
}

export type QueueGroup = 'checks' | 'questions' | 'visits' | 'people' | 'updates' | 'chats';
const GROUP_ORDER: QueueGroup[] = ['checks', 'questions', 'visits', 'people', 'updates', 'chats'];

/** Which chip a review item sits under. */
export function reviewGroup(kind: string): QueueGroup {
  if (kind === 'question') return 'questions';
  if (kind === 'visit_request' || kind === 'visit_report') return 'visits';
  if (kind === 'handoff' || kind === 'callback_request') return 'people';
  return 'updates';
}

/** «قبل ساعتين»، «أمس 9:12 م» for the last two days, then the full date (B6.8, B6.3). */
export function whenWords(iso: string | undefined, ar: boolean, now = new Date()): string {
  if (!iso) return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 1) return ar ? 'الآن' : 'Just now';
  if (minutes < 60) return ar ? `قبل ${minutes === 1 ? 'دقيقة' : minutes === 2 ? 'دقيقتين' : minutes <= 10 ? `${minutes} دقائق` : `${minutes} دقيقة`}` : `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return ar ? `قبل ${hours === 1 ? 'ساعة' : hours === 2 ? 'ساعتين' : hours <= 10 ? `${hours} ساعات` : `${hours} ساعة`}` : `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const full = formatFull(at, now, ar ? 'ar' : 'en');
  if (hours < 48) return `${ar ? 'أمس' : 'Yesterday'} ${full.split(' · ')[1] ?? ''}`.trim();
  return full;
}

interface Row {
  key: string;
  group: QueueGroup;
  title: string;
  when: string;
  state?: { text: string; tone: 'danger' | 'success' | 'sand' | 'quiet' };
  words?: string;
  lines: string[];
  clientId?: string;
  actions?: ReactNode;
  extra?: ReactNode;
}

const GROUP_ICON: Record<QueueGroup, (o: { size: number }) => ReactNode> = {
  checks: icons.alert, questions: icons.tasks, visits: icons.appointment, people: icons.phone, updates: icons.fileText, chats: icons.whatsapp,
};

export function ReviewQueue({ feed, t, ar, onReview, onControl, onResolve }: {
  feed: QueueFeed; t: T; ar: boolean;
  onReview: (id: string, action: string, answer?: string) => Promise<void>;
  onControl: (session: string, chat: string, action: string) => Promise<void>;
  onResolve?: (id: string, note: string) => Promise<void>;
}) {
  const [filter, setFilter] = useState<QueueGroup | null>(null);
  const [answering, setAnswering] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  /** A row action: its failure is said under its own row, never silently (BW-8). */
  const act = async (key: string, fn: () => Promise<void>) => {
    setErrors((e) => ({ ...e, [key]: '' }));
    try { await fn(); if (answering === key) setAnswering(''); } catch (e) { setErrors((x) => ({ ...x, [key]: e instanceof Error ? e.message : String(e) })); }
  };

  const groupName: Record<QueueGroup, string> = {
    checks: t('Replies to check', 'ردود تحتاج تحقق'), questions: t('Questions', 'أسئلة'), visits: t('Visits', 'زيارات'),
    people: t('Wants a person', 'يطلب موظفاً'), updates: t('Updates to confirm', 'تحديثات للتأكيد'), chats: t('Chats', 'محادثات'),
  };
  const kindName = (kind: string, payload: Record<string, unknown>) => payload.change === 'cancel' ? t('Cancel a booked visit', 'إلغاء زيارة محجوزة')
    : payload.change === 'reschedule' ? t('Move a booked visit', 'تغيير موعد زيارة محجوزة')
      : ({ question: t('Question for the team', 'سؤال للفريق'), handoff: t('Asked for a person', 'طلب التحدث مع موظف'), visit_request: t('Visit request', 'طلب زيارة'), visit_report: t('Reported visit', 'زيارة مبلّغ عنها'),
        preferences: t('Preference review', 'مراجعة التفضيلات'), reserve_request: t('Reservation request', 'طلب حجز'), callback_request: t('Call back at a time', 'معاودة اتصال في وقت محدد'),
        lead_status: t('Lead status', 'حالة العميل المحتمل') } as Record<string, string>)[kind] ?? t('Item for the team', 'بند للفريق');

  const rows: Row[] = [
    ...feed.deliveries.map((d): Row => ({
      key: d.id, group: 'checks', clientId: d.client_id, when: whenWords(d.created_at, ar),
      title: d.reconcile_error ? t('Check the chat history', 'راجع سجل المحادثة') : t('A reply may not have arrived', 'قد لا يكون الرد وصل'),
      state: { text: t('Check first', 'تحقق أولاً'), tone: 'danger' },
      lines: [t('Look at the chat before anything else is sent.', 'راجع المحادثة قبل إرسال أي شيء آخر.')],
      extra: onResolve && <form className="wa-q__form" onSubmit={(e) => { e.preventDefault(); if (notes[d.id]?.trim()) act(d.id, () => onResolve(d.id, notes[d.id]!)); }}>
        <TextField label={t('Review note', 'ملاحظة المراجعة')} value={notes[d.id] ?? ''} onChange={(v) => setNotes((n) => ({ ...n, [d.id]: v }))} />
        <Button type="submit" tone="secondary" disabledReason={notes[d.id]?.trim() ? undefined : t('Write a note first.', 'اكتب ملاحظة أولاً.')}>{t('Stop it and pause the assistant here', 'إيقافها وإيقاف المساعد هنا')}</Button>
      </form>,
    })),
    ...(feed.jobs.length ? [{
      key: 'jobs', group: 'checks' as const, when: '', title: t('Replies that could not be prepared', 'ردود تعذر تجهيزها'),
      state: { text: String(feed.jobs.length), tone: 'danger' as const }, lines: [t('The assistant sent nothing for these; a person should answer.', 'لم يرسل المساعد شيئاً لها، ويجب أن يرد موظف.')],
    }] : []),
    ...feed.review.map((x): Row => {
      const answered = x.status === 'answered';
      const asked = typeof x.payload.at === 'string' ? new Date(x.payload.at) : null;
      const at = asked && !Number.isNaN(asked.getTime()) ? formatFull(asked, new Date(), ar ? 'ar' : 'en') : '';
      const lines = [
        ...(at ? [t(`Asked for ${at}`, `الموعد المطلوب: ${at}`)] : []),
        ...(x.kind === 'preferences' ? preferenceReviewLines((x.payload.changes ?? {}) as Record<string, unknown>, ar) : []),
        ...(reviewKindLine(x.kind, x.payload, ar) ? [reviewKindLine(x.kind, x.payload, ar)!] : []),
      ];
      const open = answering === x.id;
      return {
        key: x.id, group: reviewGroup(x.kind), clientId: x.client_id, when: whenWords(x.created_at, ar), title: kindName(x.kind, x.payload), lines,
        words: String(x.payload.question ?? x.payload.note ?? x.payload.customer_evidence ?? '').trim() || undefined,
        state: answered ? { text: t('Answer saved, waiting to be sent', 'حُفظت الإجابة، بانتظار الإرسال'), tone: 'success' } : undefined,
        actions: answered ? null : <>
          {x.kind === 'question' && <Button tone="secondary" aria-expanded={open} onClick={() => setAnswering(open ? '' : x.id)}>{open ? t('Close', 'إغلاق') : t('Answer', 'الإجابة')}</Button>}
          <Button tone="quiet" icon={icons.check({ size: 20 })} onClick={() => act(x.id, () => onReview(x.id, 'handled'))}>{t('Mark reviewed', 'تمت المراجعة')}</Button>
        </>,
        extra: open && !answered && <form className="wa-q__form" onSubmit={(e) => { e.preventDefault(); if (answers[x.id]?.trim()) act(x.id, () => onReview(x.id, 'answer', answers[x.id])); }}>
          <TextField label={t('Verified answer', 'الإجابة الموثقة')} value={answers[x.id] ?? ''} textarea rows={2} onChange={(v) => setAnswers((a) => ({ ...a, [x.id]: v }))} />
          <Button type="submit" tone="secondary" disabledReason={answers[x.id]?.trim() ? undefined : t('Write the answer first.', 'اكتب الإجابة أولاً.')}>{t('Save the answer', 'حفظ الإجابة')}</Button>
        </form>,
      };
    }),
    ...feed.conversations.map((c): Row => {
      const key = c.session + c.chat_wid;
      const active = c.status === 'active';
      return {
        key, group: 'chats', clientId: c.client_id, when: whenWords(c.updated_at, ar),
        title: active ? t('The assistant is answering', 'المساعد يرد') : t('Paused in this chat', 'متوقف في هذه المحادثة'),
        state: { text: active ? t('Active', 'نشطة') : t('Paused', 'متوقفة'), tone: active ? 'success' : 'quiet' },
        lines: [ar ? (c.turns === 1 ? 'رد واحد' : c.turns === 2 ? 'ردّان' : c.turns <= 10 ? `${c.turns} ردود` : `${c.turns} رداً`) : `${c.turns} ${c.turns === 1 ? 'reply' : 'replies'}`],
        actions: <Button tone="secondary" onClick={() => act(key, () => onControl(c.session, c.chat_wid, active ? 'pause' : 'resume'))}>{active ? t('Pause in this chat', 'إيقاف في هذه المحادثة') : t('Resume for future messages', 'استئناف للرسائل القادمة')}</Button>,
      };
    }),
  ];
  rows.sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
  const counts = Object.fromEntries(GROUP_ORDER.map((g) => [g, rows.filter((r) => r.group === g).length])) as Record<QueueGroup, number>;
  const shown = filter ? rows.filter((r) => r.group === filter) : rows;
  const waiting = rows.filter((r) => r.group !== 'chats').length;

  return <section className="wa-assistant-card wa-assistant-card--compact wa-assistant-card--wide wa-q" aria-labelledby="wa-review-title" id="wa-review">
    <div className="wa-assistant-card__head">
      <div className="wa-q__title"><h2 id="wa-review-title">{t('Waiting for the team', 'بانتظار الفريق')}</h2>
        <StatusChip tone={waiting ? 'sand' : 'quiet'}>{ar ? `${waiting} بانتظار` : `${waiting} waiting`}</StatusChip></div>
      <HelpButton topic={t('Waiting for the team', 'بانتظار الفريق')}><p>{t('What the assistant left for a person, urgent first. Marking an item reviewed books nothing and changes no client data.', 'ما تركه المساعد لموظف، العاجل أولاً. «تمت المراجعة» لا يحجز شيئاً ولا يغير بيانات العميل.')}</p></HelpButton>
    </div>
    <div className="wa-words__chips" role="group" aria-label={t('Show', 'عرض')}>
      <FilterChip pressed={filter === null} onChange={() => setFilter(null)}>{t('All', 'الكل')} · {rows.length}</FilterChip>
      {GROUP_ORDER.filter((g) => counts[g] > 0).map((g) => <FilterChip key={g} pressed={filter === g} onChange={(on) => setFilter(on ? g : null)}>{groupName[g]} · {counts[g]}</FilterChip>)}
    </div>
    <ul className="wa-q__list">
      {shown.map((row) => <li key={row.key} className="wa-q__row" data-group={row.group}>
        <span className="wa-q__icon" aria-hidden="true">{GROUP_ICON[row.group]({ size: 20 })}</span>
        <div className="wa-q__main">
          <div className="wa-q__top">
            <span className="wa-q__kind">{row.title}</span>
            {row.state && <StatusChip tone={row.state.tone}>{row.state.text}</StatusChip>}
            {row.when && <span className="wa-q__when">{row.when}</span>}
          </div>
          {row.words && <p className="wa-q__words" dir="auto">{row.words}</p>}
          {row.lines.map((line) => <p key={line} className="wa-note" dir="auto">{line}</p>)}
        </div>
        <div className="wa-q__actions">
          {row.clientId && <StandardLink tap to={`/model/clients/${row.clientId}`}>{t('Open the client', 'فتح العميل')}</StandardLink>}
          {row.actions}
        </div>
        {row.extra && <div className="wa-q__extra">{row.extra}</div>}
        {errors[row.key] && <p role="alert" className="wa-problem wa-q__extra">{errors[row.key]}</p>}
      </li>)}
    </ul>
  </section>;
}
