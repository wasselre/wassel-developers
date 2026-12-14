import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calculator, ChevronDown } from 'lucide-react';
import { useCanAccessPage } from '@/hooks/usePermission';
import { withReturnTo } from '@/lib/navigation/returnOrigin';
import { normalizePhone, telUrl } from '@/lib/phone';
import { getFollowUpTypeConfig } from '@/lib/salesProcess';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { addDays, formatFull, lateWords, RIYADH_TIME_ZONE, toDateValue } from '@/components/ui/standard/dates';
import { latinDigits, phone as formatPhone } from '@/components/ui/standard/format';
import { icons } from '@/components/ui/standard/icons';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import type { SalesClient } from '../lib/salesClients';
import { followupChannel } from '../lib/myWork';
import { hasNoNextStep, type BoardColumn } from '../lib/clientBoard';
import '@/components/ui/standard/tokens.css';
import './ClientBoard.css';

const PAGE = 30;

const TEXT = {
  ar: {
    showFolded: (labels: string[], count: number) => `عرض ${labels.join('، ')} (${count})`,
    hideFolded: 'إخفاء الأعمدة المطوية',
    late: 'متأخر',
    noNextStep: 'بلا خطوة تالية',
    noClients: 'لا يوجد عملاء',
    more: (count: number) => `عرض المزيد (${count})`,
    unnamed: 'عميل بدون اسم',
    next: 'التالي:',
    followup: 'متابعة',
    today: 'اليوم',
    lateFollowup: 'متابعة متأخرة',
    nothingNext: 'لا توجد خطوة تالية مجدولة',
    lastActivity: 'آخر نشاط',
    noActivity: 'لا يوجد نشاط بعد',
    owner: 'المستشار',
    noRep: 'بدون مسؤول',
    actions: (name: string) => `إجراءات ${name}`,
    call: 'اتصال',
    callNumber: (shown: string) => `اتصال ${shown}`,
    whatsapp: 'واتساب',
    record: 'تسجيل النتيجة',
    financing: 'التمويل',
  },
  en: {
    showFolded: (labels: string[], count: number) => `Show ${labels.join(', ')} (${count})`,
    hideFolded: 'Hide the folded columns',
    late: 'Late',
    noNextStep: 'No next step',
    noClients: 'No clients',
    more: (count: number) => `Show more (${count})`,
    unnamed: 'Unnamed client',
    next: 'Next:',
    followup: 'Follow-up',
    today: 'Today',
    lateFollowup: 'Late follow-up',
    nothingNext: 'No next step scheduled',
    lastActivity: 'Last activity',
    noActivity: 'No activity yet',
    owner: 'Sales rep',
    noRep: 'No rep',
    actions: (name: string) => `Actions for ${name}`,
    call: 'Call',
    callNumber: (shown: string) => `Call ${shown}`,
    whatsapp: 'WhatsApp',
    record: 'Record the result',
    financing: 'Financing',
  },
} as const;

type Words = (typeof TEXT)[StandardLanguage];

/** Shared card props — everything a card needs besides the client itself. */
interface CardCtx {
  /** The client's main project name, if any. */
  projectName: (clientId: string) => string | null;
  isAr: boolean;
  now: number;
  /** A manager looking at the team: each card says who owns it (L3.4). Off on a rep's own board. */
  showOwner: boolean;
  /** Show the stage on the card (off in the stage grouping — the column says it). */
  showStage: boolean;
  returnTo: string;
  onOpen: (clientId: string) => void;
  onWhatsApp: (clientId: string, phone: string | null) => void;
}

interface CardEnv extends CardCtx {
  language: StandardLanguage;
  t: Words;
  narrow: boolean;
  canFinance: boolean;
  navigate: (to: string) => void;
}

/**
 * The same call link the list uses (MyClientsPage callTarget): one normalised value, Arabic-Indic digits read as
 * Latin first, so the number shown and the number dialled agree. No working number, no call action.
 */
function callTarget(raw: string | null): { href: string; shown: string } | null {
  if (!raw) return null;
  const normalised = normalizePhone(latinDigits(raw));
  const href = telUrl(normalised);
  return normalised && href ? { href, shown: formatPhone(normalised) } : null;
}

function validDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const at = new Date(iso);
  return Number.isFinite(at.getTime()) ? at : null;
}

/** The time after the middle dot of B6.3 ("4:30 م"). */
/** «15 ديسمبر» / "15 December", in Riyadh's calendar day, with Latin digits (B6.1); another year after the month (B6.4). */
function dayMonth(at: Date, now: number, language: StandardLanguage): string {
  const year = (date: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: RIYADH_TIME_ZONE, year: 'numeric' }).format(date);
  return new Intl.DateTimeFormat(language === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', {
    timeZone: RIYADH_TIME_ZONE, day: 'numeric', month: 'long', ...(year(at) !== year(new Date(now)) ? { year: 'numeric' as const } : {}),
  }).format(at);
}

function timeOf(at: Date, now: number, language: StandardLanguage): string {
  const full = formatFull(at, new Date(now), language);
  const dot = full.indexOf(' · ');
  return dot >= 0 ? full.slice(dot + 3) : full;
}

/** B6.8: relative words for the last two days («قبل ساعتين»، «أمس 9:12 م»), the full date after that. */
export function recentWords(iso: string | null | undefined, now: number, language: StandardLanguage): string | null {
  const at = validDate(iso);
  if (!at) return null;
  const ago = now - at.getTime();
  const ar = language === 'ar';
  if (ago < 0) return formatFull(at, new Date(now), language);
  if (ago < 60_000) return ar ? 'الآن' : 'just now';
  if (ago < 3_600_000) {
    const m = Math.floor(ago / 60_000);
    if (!ar) return `${m} ${m === 1 ? 'minute' : 'minutes'} ago`;
    return m === 1 ? 'قبل دقيقة' : m === 2 ? 'قبل دقيقتين' : `قبل ${m} ${m <= 10 ? 'دقائق' : 'دقيقة'}`;
  }
  if (ago < 86_400_000) {
    const h = Math.floor(ago / 3_600_000);
    if (!ar) return `${h} ${h === 1 ? 'hour' : 'hours'} ago`;
    return h === 1 ? 'قبل ساعة' : h === 2 ? 'قبل ساعتين' : `قبل ${h} ${h <= 10 ? 'ساعات' : 'ساعة'}`;
  }
  if (toDateValue(at) === addDays(toDateValue(new Date(now)), -1)) return `${ar ? 'أمس' : 'Yesterday'} ${timeOf(at, now, language)}`;
  return formatFull(at, new Date(now), language);
}

/** One action under a card, as the list's row actions (MyClientsPage rowActions). */
interface CardAction {
  key: string;
  label: string;
  text: ReactNode;
  icon: ReactNode;
  href?: string;
  onClick?: () => void;
  opensDialog?: boolean;
  /** The client's next step: worded and outlined; the rest are named icons. Never a main button (P1.2). */
  next?: boolean;
}

function cardActions(sc: SalesClient, env: CardEnv): CardAction[] {
  const { t, narrow } = env;
  const v = sc.view;
  const nextType = sc.followup.next?.typeKey ?? v.nextActionType ?? null;
  const hasNext = Boolean(sc.followup.next || v.nextFollowupId);
  const channel = hasNext ? followupChannel(nextType) : null;
  const target = callTarget(v.phone);
  const call: CardAction | null = target ? {
    key: 'call',
    label: t.callNumber(target.shown),
    text: narrow ? <bdi dir="ltr">{target.shown}</bdi> : t.call,
    icon: <icons.phone />,
    href: target.href,
    next: channel === 'call',
  } : null;
  const whatsapp: CardAction | null = v.phone ? {
    key: 'whatsapp',
    label: t.whatsapp,
    text: t.whatsapp,
    icon: <icons.whatsapp />,
    opensDialog: true,
    onClick: () => env.onWhatsApp(v.id, v.phone),
    next: channel === 'whatsapp',
  } : null;
  const record: CardAction | null = v.nextFollowupId ? {
    key: 'record',
    label: t.record,
    text: t.record,
    icon: <icons.tasks />,
    onClick: () => env.navigate(withReturnTo(`/model/followups/${v.nextFollowupId}`, env.returnTo)),
  } : null;
  // The same check as the list and the old quick actions: the calculator reads salary and debt data.
  const financing: CardAction | null = env.canFinance ? {
    key: 'financing',
    label: t.financing,
    text: t.financing,
    icon: <Calculator aria-hidden="true" />,
    onClick: () => env.navigate(`/financing?client=${v.id}`),
  } : null;
  // UI-BD-3: icons keep one order on every card, so a hand learns where each is; the next one is outlined.
  return [call, whatsapp, record, financing].filter((action): action is CardAction => action !== null);
}

/**
 * The Clients board: columns of client cards, grouped however the page chose
 * (what needs doing, stage, project, …; grouping lives in lib/clientBoard.ts).
 * Each card says what the client is in, the next step (and how late, in words),
 * and, on a team board, who owns it (L3.4), with the list's own row actions
 * under it. Column headers count the late and nothing-scheduled clients so a
 * stuck column is visible at a glance (not where the column is that very
 * condition). Folded columns (out of the sale, off the sales path) open on
 * demand.
 *
 * Read-only on purpose: a client's stage moves when a follow-up's result is
 * recorded (the sales process decides the next stage and books the next
 * follow-up). Dragging a card would change the stage without either, so the
 * board has no drag — open the client or record the result to act.
 */
export default function ClientBoard({ columns, ...ctx }: CardCtx & { columns: BoardColumn[] }) {
  const language: StandardLanguage = ctx.isAr ? 'ar' : 'en';
  const t = TEXT[language];
  const narrow = useNarrowScreen();
  const navigate = useNavigate();
  const canFinance = useCanAccessPage('financing_calculator');
  const [showFolded, setShowFolded] = useState(false);
  const open = columns.filter((c) => !c.folded);
  const folded = columns.filter((c) => c.folded);
  const foldedCount = folded.reduce((n, c) => n + c.rows.length, 0);
  const env: CardEnv = { ...ctx, language, t, narrow, canFinance, navigate };
  // UI-CB-2: the folded columns open past the scroll edge; bring the first one into view once it is drawn.
  const firstFolded = useRef<HTMLElement>(null);
  const opened = useRef(false);
  useEffect(() => {
    if (!showFolded) {
      opened.current = false;
      return;
    }
    if (opened.current) return;
    opened.current = true;
    firstFolded.current?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [showFolded]);

  return (
    <div className={`client-board${narrow ? ' client-board--phone' : ''}`}>
      <div className="client-board__scroll">
        <div className="client-board__columns">
          {open.map((c) => <Column key={c.key} col={c} env={env} />)}
          {showFolded && folded.map((c, index) => <Column key={c.key} col={c} env={env} sectionRef={index === 0 ? firstFolded : undefined} />)}
        </div>
      </div>
      {folded.length > 0 && (
        <div className="client-board__folded-toggle">
          <Button
            tone="secondary"
            aria-expanded={showFolded}
            icon={<ChevronDown aria-hidden="true" className={showFolded ? 'client-board__chevron--open' : undefined} />}
            onClick={() => setShowFolded((x) => !x)}
          >
            {showFolded ? t.hideFolded : t.showFolded(folded.map((c) => c.label), foldedCount)}
          </Button>
        </div>
      )}
    </div>
  );
}

/** The «ما يحتاج عمل» columns that are themselves a counter's condition: their header does not repeat it. */
const LATE_COLUMN = 'late';
const NOTHING_COLUMN = 'nothing';

function Column({ col, env, sectionRef }: { col: BoardColumn; env: CardEnv; sectionRef?: Ref<HTMLElement> }) {
  const { t } = env;
  const [limit, setLimit] = useState(PAGE);
  const shown = col.rows.slice(0, limit);
  const cards = useRef<HTMLDivElement>(null);
  const focusAt = useRef<number | null>(null);
  // UI-CB-3: «عرض المزيد» may disappear once all are shown; keep focus in the column, on the first new card.
  useEffect(() => {
    const index = focusAt.current;
    if (index === null) return;
    focusAt.current = null;
    cards.current?.querySelectorAll<HTMLButtonElement>('.client-board__open')[index]?.focus();
  }, [limit]);
  const showLate = col.late > 0 && col.key !== LATE_COLUMN;
  const showNoNext = col.noNextStep > 0 && col.key !== NOTHING_COLUMN;

  return (
    <section
      className={`client-board__column client-board__column--${col.tone}${col.folded ? ' client-board__column--folded' : ''}`}
      aria-label={col.label}
      data-column={col.key}
      ref={sectionRef}
    >
      <header className="client-board__column-head">
        <div className="client-board__column-title">
          <h2>{col.label}</h2>
          <StatusChip tone="sand"><Num>{col.rows.length}</Num></StatusChip>
        </div>
        {(showLate || showNoNext) && (
          <div className="client-board__counters">
            {showLate && <StatusChip tone="danger">{t.late}: <Num>{col.late}</Num></StatusChip>}
            {showNoNext && <StatusChip tone="sand">{t.noNextStep}: <Num>{col.noNextStep}</Num></StatusChip>}
          </div>
        )}
      </header>

      <div className="client-board__cards" ref={cards}>
        {shown.length === 0 && <p className="client-board__empty">{t.noClients}</p>}
        {shown.map((sc) => <Card key={sc.view.id} sc={sc} col={col} env={env} />)}
        {col.rows.length > limit && (
          <Button tone="quiet" fullWidth onClick={() => { focusAt.current = limit; setLimit((n) => n + PAGE); }}>
            {t.more(col.rows.length - limit)}
          </Button>
        )}
      </div>
    </section>
  );
}

function Card({ sc, col, env }: { sc: SalesClient; col: BoardColumn; env: CardEnv }) {
  const { t, language, now, showStage, onOpen } = env;
  const v = sc.view;
  const name = v.name ?? t.unnamed;
  // BW-1: the owner on a team board, unless the column already names them (grouped by rep, or «بدون مسؤول»).
  const owner = v.ownerName ?? t.noRep;
  const showOwner = env.showOwner && col.key !== v.ownerId && col.label !== owner;
  const project = env.projectName(v.id);
  const next = sc.followup.next;
  const nextType = next ? getFollowUpTypeConfig(next.typeKey) : undefined;
  const nextLabel = nextType ? (language === 'ar' ? nextType.label_ar : nextType.label_en) : t.followup;
  const nextAt = validDate(next?.scheduledISO);
  const late = sc.followup.late;
  const noNext = hasNoNextStep(sc);
  const lateness = nextAt ? lateWords(now - nextAt.getTime(), language) : '';
  const activity = recentWords(v.lastActivityAt, now, language);
  const actions = cardActions(sc, env);

  let when: ReactNode = null;
  if (late || next?.bucket === 'late') {
    when = <span className="client-board__late">{lateness ? <Num>{lateness}</Num> : t.lateFollowup}</span>;
  } else if (next && nextAt && next.bucket === 'today') {
    when = <Num>{`${t.today} · ${timeOf(nextAt, now, language)}`}</Num>;
  } else if (next && nextAt) {
    // The card's first line says the day and month only; the weekday and time are in the record (P13.S9.4).
    when = <Num>{dayMonth(nextAt, now, language)}</Num>;
  }

  // The project and the stage, unless the column already names it; the status is in the record (P13.S9.4), so the
  // line stays one line.
  const stage = showStage && v.stage ? (v.stageLabel ?? v.stage) : null;

  // E2 with P13.S9.4 (Sales design move 3): three lines, then the quick actions. The name and when its next step
  // falls due; the next step and who owns it (L3.4); the project and stage. The last activity is in the record.
  return (
    <article className={`client-board__card${late ? ' client-board__card--late' : ''}`} data-client={v.id}>
      <div className="client-board__line">
        <h3 className="client-board__card-title">
          <button type="button" className="client-board__open" onClick={() => onOpen(v.id)}><bdi>{name}</bdi></button>
        </h3>
        {when && <span className="client-board__when">{when}</span>}
      </div>

      {/* The next step (L3.4), late in words (P11.2). */}
      <p className={`client-board__next${late ? ' client-board__next--late' : ''}${!next && !late && noNext ? ' client-board__next--none' : ''}`}>
        {next || late ? (
          <span className="client-board__next-what">{t.next} {nextLabel}</span>
        ) : noNext ? (
          <><icons.alert aria-hidden="true" /><span>{t.nothingNext}</span></>
        ) : (
          <span className="client-board__quiet">{activity ? <>{t.lastActivity} <Num>{activity}</Num></> : t.noActivity}</span>
        )}
      </p>

      {/* UI-BD-1 (L3.4): on a team board the owner leads this line, whole; the project and stage follow and wrap when
          long, never the owner. Its label is said, not shown. */}
      {(showOwner || project || stage) && (
        <p className="client-board__fact">
          {showOwner && <span className="client-board__owner"><span className="standard-visually-hidden">{t.owner}: </span><bdi>{owner}</bdi></span>}
          {showOwner && (project || stage) ? ' · ' : ''}
          {project && <bdi>{project}</bdi>}{project && stage ? ' · ' : ''}
          {stage && <span className="client-board__stage">{stage}</span>}
        </p>
      )}
      <div className="client-board__foot">
      {actions.length > 0 && (
        <div className="client-board__actions" role="group" aria-label={t.actions(name)}>
          {actions.map((action) => {
            // Icons only, the next one outlined, so the owner fits beside them; each keeps its name for screen readers
            // and on hover.
            const iconOnly = true;
            const classes = `client-board__action${action.next ? ' client-board__action--next' : ''}${iconOnly ? ' client-board__action--icon' : ''}`;
            const content = (
              <>
                <span className="client-board__action-icon" aria-hidden="true">{action.icon}</span>
                {!iconOnly && <span>{action.text}</span>}
              </>
            );
            const named = iconOnly || action.text !== action.label ? action.label : undefined;
            const title = iconOnly ? action.label : undefined;
            return action.href !== undefined
              ? <a key={action.key} className={classes} href={action.href} aria-label={named} title={title}>{content}</a>
              : (
                <button key={action.key} type="button" className={classes} aria-label={named} title={title} aria-haspopup={action.opensDialog ? 'dialog' : undefined} onClick={action.onClick}>
                  {content}
                </button>
              );
          })}
        </div>
      )}
      {/* Who owns it (L3.4), where the screen does not already say so, in the room beside the quick actions. The label
          is said, not shown: on a team board the name alone reads as the owner. */}
      </div>
    </article>
  );
}
