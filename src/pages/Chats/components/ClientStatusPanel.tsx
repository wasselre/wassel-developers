import { useEffect, useId, useState, type ReactNode } from 'react';
import { Check, Copy, Phone, Smartphone, User, ExternalLink, CalendarClock, ClipboardCheck, History } from 'lucide-react';
import type { AppRecord } from '@/types';
import MaqsamCallButton from '@/components/MaqsamCallButton';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { Num } from '@/components/ui/standard/Num';
import { StageTicks } from '@/components/ui/standard/StageTicks';
import { ViewSwitch, viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';
import { lateWords } from '@/components/ui/standard/dates';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { taskTypeLabel } from '../lib/useChatOutcomeSuggestion';
import { dueTime } from './chatTasks';
import { whenText } from './chatFormat';
import { phone as formatPhone } from '@/components/ui/standard/format';
import './clientPanel.css';

/**
 * The client's STATUS panel beside the chat (owner, Chats round 4, 16 Dec 2026; final yes on «chats-v5b»): who it is and
 * whose client (Profile Card), how to reach them (Contact Card rows), the stage with green ticks and a red step when the
 * current task is late, what comes next (Activity Feed) and what happened last (Activity Timeline), then «فتح ملف
 * العميل», which opens the client's own page. A switch shows «الشكل السابق»: the client actions the conversation had
 * before, so nothing is lost (P13.S8.1). Nothing here saves; every action is one the conversation already had.
 */
export type ClientPanelView = 'status' | 'previous';

export interface ClientStatusPanelProps {
  view: ClientPanelView;
  onViewChange: (view: ClientPanelView) => void;
  /** The linked client, when this browser holds it. */
  client: AppRecord | null;
  /** The name shown in the chat. */
  name: string;
  phone: string | null;
  /** The line the chat is answered from («خط المبيعات ··6238»). */
  lineName: string | null;
  /** On an official line: hours left in the 24-hour window; null when it has closed; undefined when not known. */
  windowHoursLeft: number | null | undefined;
  officialLine: boolean;
  /** The client's salesperson's name. */
  ownerName: string | null;
  /** The main project's name. */
  projectName: string | null;
  /** How many projects the client is interested in. */
  projectCount: number;
  /** The client's open tasks, the bar's task first. */
  openTasks: AppRecord[];
  /** The client's finished tasks, newest first. */
  doneTasks: AppRecord[];
  /** The last message: who sent it and when. */
  lastMessage: { at: string; fromClient: boolean } | null;
  onOpenFile: (() => void) | null;
  /** «إضافة كعميل» for a chat with no client. */
  onAddClient: (() => void) | null;
  /** A phone sheet draws the stages one under the other with a line each. */
  phoneSheet?: boolean;
  /** «الشكل السابق»: the conversation's client actions as they were. */
  previous: ReactNode;
}

const TEXT = {
  ar: {
    views: 'عرض العميل', status: 'الحالة', previous: 'الشكل السابق',
    clientOf: (owner: string) => `عميل ${owner}`, noOwner: 'بلا مسؤول مبيعات', notClient: 'ليس عميلاً بعد',
    openTasks: 'مهام مفتوحة', late: 'متأخرة', projects: 'مشاريع',
    copy: 'نسخ الرقم', copied: 'تم النسخ', salesperson: 'مسؤول المبيعات', line: 'الخط',
    windowOpen: (h: number) => `النافذة مفتوحة ${h} س`, windowClosed: 'النافذة مغلقة: قالب فقط',
    waCall: 'واتساب', waCallOff: 'اتصال واتساب غير متاح بعد.',
    stage: 'المرحلة', next: 'التالي', latest: 'آخر النشاط', nothingNext: 'لا مهام مفتوحة.', nothingLatest: 'لا نشاط مسجّل بعد.',
    taskLate: (late: string) => `المهمة ${late}`, due: 'موعدها ', done: 'تمّت', lastFromClient: 'آخر رسالة من العميل', lastFromUs: 'آخر رسالة منّا',
    openFile: 'فتح ملف العميل', addClient: 'إضافة كعميل', previousNote: 'كما كانت أدوات العميل في المحادثة من قبل.',
  },
  en: {
    views: 'Client view', status: 'Status', previous: 'Previous look',
    clientOf: (owner: string) => `Client of ${owner}`, noOwner: 'No salesperson', notClient: 'Not a client yet',
    openTasks: 'Open tasks', late: 'Late', projects: 'Projects',
    copy: 'Copy the number', copied: 'Copied', salesperson: 'Salesperson', line: 'Line',
    windowOpen: (h: number) => `Window open ${h} h`, windowClosed: 'Window closed: templates only',
    waCall: 'WhatsApp', waCallOff: 'WhatsApp calls are not available yet.',
    stage: 'Stage', next: 'Next', latest: 'Latest', nothingNext: 'No open tasks.', nothingLatest: 'Nothing recorded yet.',
    taskLate: (late: string) => `Task ${late}`, due: 'Due ', done: 'Done', lastFromClient: 'Last message from the client', lastFromUs: 'Last message from us',
    openFile: 'Open client file', addClient: 'Add as a client', previousNote: 'The client actions as the conversation had them before.',
  },
} as const;

export function ClientStatusPanel(props: ClientStatusPanelProps) {
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const t = TEXT[language];
  const id = useId();
  // P5.1: the copy says it worked on the button itself for 2 seconds.
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return undefined; const timer = window.setTimeout(() => setCopied(false), 2000); return () => window.clearTimeout(timer); }, [copied]);
  const { client, view } = props;
  const data = client ? (client.data as Record<string, unknown>) : null;
  const stage = typeof data?.client_stage === 'string' ? data.client_stage : '';
  const now = Date.now();
  const lateMs = (task: AppRecord) => { const due = dueTime(task); return Number.isFinite(due) ? now - due : 0; };
  const lateCount = props.openTasks.filter((task) => lateMs(task) > 60_000).length;
  const current = props.openTasks[0] ?? null;
  const problem = current && lateMs(current) > 60_000 ? t.taskLate(lateWords(lateMs(current), language)) : null;
  const letter = (props.name.trim().charAt(0) || '#').toUpperCase();

  const status = (
    <>
      {/* Who (Profile Card): the band, the photo letter, the name, whose client and the project, three figures, the calls. */}
      <section className="client-panel__card client-panel__profile" aria-label={props.name}>
        <div className="client-panel__band" aria-hidden="true" />
        <span className="client-panel__avatar" aria-hidden="true">{letter}</span>
        <h3 className="client-panel__name" dir="auto">{props.name}</h3>
        <p className="client-panel__role">
          {client ? (props.ownerName ? <>{t.clientOf('')}<bdi>{props.ownerName}</bdi></> : t.noOwner) : t.notClient}
          {client && props.projectName && <> · <span dir="auto">{props.projectName}</span></>}
        </p>
        {client && (
          <dl className="client-panel__figures">
            <div><dt>{t.openTasks}</dt><dd><Num>{props.openTasks.length}</Num></dd></div>
            <div className={lateCount > 0 ? 'client-panel__figure--late' : undefined}><dt>{t.late}</dt><dd><Num>{lateCount}</Num></dd></div>
            <div><dt>{t.projects}</dt><dd><Num>{props.projectCount}</Num></dd></div>
          </dl>
        )}
        {props.phone && (
          <div className="client-panel__calls">
            <MaqsamCallButton phone={props.phone} isAr={isAr} className="standard-button standard-button--secondary client-panel__call" />
            <span className="client-panel__wa-call">
              <Button tone="secondary" icon={<Smartphone />} disabled aria-describedby={`${id}-wa`}>{t.waCall}</Button>
              <span id={`${id}-wa`} className="client-panel__reason">{t.waCallOff}</span>
            </span>
          </div>
        )}
        {!client && props.onAddClient && <Button tone="secondary" onClick={props.onAddClient}>{t.addClient}</Button>}
      </section>

      {/* How to reach them (Contact Card rows). */}
      <section className="client-panel__card client-panel__rows">
        {props.phone && (
          <div className="client-panel__row">
            <Phone aria-hidden="true" />
            <bdi dir="ltr" className="client-panel__row-main">{formatPhone(props.phone)}</bdi>
            <button type="button" className="client-panel__copy" aria-label={copied ? t.copied : t.copy} title={copied ? t.copied : t.copy} onClick={() => { void navigator.clipboard?.writeText(props.phone ?? '').then(() => setCopied(true), () => undefined); }}>{copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}</button>
          </div>
        )}
        {props.lineName && (
          <div className="client-panel__row client-panel__row--line">
            <span className="client-panel__wa-mark" aria-hidden="true" />
            <span className="client-panel__row-main"><span className="standard-visually-hidden">{t.line}: </span><bdi>{props.lineName}</bdi></span>
            {props.officialLine && props.windowHoursLeft !== undefined && (props.windowHoursLeft !== null
              ? <StatusChip tone="success"><Num>{t.windowOpen(props.windowHoursLeft)}</Num></StatusChip>
              : <StatusChip tone="sand">{t.windowClosed}</StatusChip>)}
          </div>
        )}
        {client && (
          <div className="client-panel__row">
            <User aria-hidden="true" />
            <span className="client-panel__row-main">{t.salesperson}: <bdi>{props.ownerName ?? t.noOwner}</bdi></span>
          </div>
        )}
      </section>

      {client && stage && (
        <section className="client-panel__card">
          <h3 className="client-panel__heading">{t.stage}</h3>
          <StageTicks stage={stage} problem={problem} vertical={props.phoneSheet} />
        </section>
      )}

      {client && (
        <section className="client-panel__card">
          <h3 className="client-panel__heading">{t.next}</h3>
          {props.openTasks.length === 0 ? <p className="client-panel__quiet">{t.nothingNext}</p> : (
            <ul className="client-panel__feed">
              {props.openTasks.slice(0, 3).map((task) => {
                const due = (task.data as Record<string, unknown>).scheduled_datetime;
                const late = lateMs(task);
                return (
                  <li key={task.id} className="client-panel__feed-row">
                    <span className="client-panel__feed-icon" aria-hidden="true">{/visit|appointment/i.test(String((task.data as Record<string, unknown>).followup_type ?? '')) ? <CalendarClock /> : <ClipboardCheck />}</span>
                    <span className="client-panel__feed-copy">
                      <span className="client-panel__feed-title">{taskTypeLabel(task, isAr)}</span>
                      {typeof due === 'string' && Number.isFinite(dueTime(task)) && <span className="client-panel__feed-meta"><Num>{t.due}{whenText(due, language)}</Num></span>}
                    </span>
                    {late > 60_000 && <StatusChip tone="danger"><Num>{lateWords(late, language)}</Num></StatusChip>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      <section className="client-panel__card">
        <h3 className="client-panel__heading">{t.latest}</h3>
        {props.doneTasks.length === 0 && !props.lastMessage ? <p className="client-panel__quiet">{t.nothingLatest}</p> : (
          <ul className="client-panel__timeline">
            {props.lastMessage && (
              <li><span className="client-panel__tl-dot client-panel__tl-dot--message" aria-hidden="true" /><span>{props.lastMessage.fromClient ? t.lastFromClient : t.lastFromUs}</span><Num className="client-panel__tl-when">{whenText(props.lastMessage.at, language)}</Num></li>
            )}
            {props.doneTasks.slice(0, 3).map((task) => (
              <li key={task.id}><span className="client-panel__tl-dot client-panel__tl-dot--done" aria-hidden="true" /><span>{taskTypeLabel(task, isAr)} · {t.done}</span>{task.updated_at && <Num className="client-panel__tl-when">{whenText(task.updated_at, language)}</Num>}</li>
            ))}
          </ul>
        )}
      </section>

      {props.onOpenFile && <Button tone="secondary" icon={<ExternalLink />} onClick={props.onOpenFile} className="client-panel__open">{t.openFile}</Button>}
    </>
  );

  return (
    <div className={`client-panel${props.phoneSheet ? ' client-panel--sheet' : ''}`}>
      <ViewSwitch
        id={`${id}-views`}
        panelId={`${id}-panel`}
        label={t.views}
        items={[{ key: 'status', label: t.status }, { key: 'previous', label: t.previous }]}
        value={view}
        onChange={(key) => props.onViewChange(key as ClientPanelView)}
        className="client-panel__switch"
      />
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={viewSwitchTabId(`${id}-views`, view)} className="client-panel__body">
        {view === 'status' ? status : (
          <section className="client-panel__card client-panel__previous">
            <p className="client-panel__quiet"><History aria-hidden="true" /> {t.previousNote}</p>
            {props.previous}
          </section>
        )}
      </div>
    </div>
  );
}
