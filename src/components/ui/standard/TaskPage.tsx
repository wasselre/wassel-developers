import { createContext, useContext, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { ActionsMenu, type ActionsMenuItem } from './ActionsMenu';
import { Button, IconButton } from './Button';
import { StatusChip, type StatusTone } from './Chips';
import { HelpButton } from './HelpButton';
import { Num } from './Num';
import { createPortal } from 'react-dom';
import type { OverlayAction } from './Overlay';
import type { PageHelp, PageRefresh } from './PageTop';
import { useNarrowScreen } from './responsive';
import { standardText, useStandardLanguage } from './language';
import { TaskPageHostContext } from './TaskPageHost';
import './Frame.css';
import './TaskPage.css';
let focusReturnEpoch = 0;
/** How tall each open task's phone header is, so the page's scroll padding keeps a focused field below it. */
const stickyHeaders = new Map<Element, number>();
const TASK_HEADER_VAR = '--standard-task-header-h';
function publishStickyHeader() {
  if (typeof document === 'undefined') return;
  const height = Math.max(0, ...stickyHeaders.values());
  if (height > 0) document.documentElement.style.setProperty(TASK_HEADER_VAR, `${height}px`);
  else document.documentElement.style.removeProperty(TASK_HEADER_VAR);
}
export interface TaskPageReturn {
  opener: HTMLElement | null;
  row: string | null;
  section: string | null;
  label: string | null;
  text: string;
  tag: string;
  scroll: { element: HTMLElement; className: string; top: number; left: number }[];
  top: number; left: number;
}
/** Tab-only navigation position; callers discard this with their record/authority state. */
export function captureTaskPageReturn(): TaskPageReturn {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const scroll: TaskPageReturn['scroll'] = [];
  for (let parent = opener?.parentElement; parent; parent = parent.parentElement) {
    if (parent === document.body || parent === document.documentElement) continue;
    if (parent.scrollHeight > parent.clientHeight || parent.scrollWidth > parent.clientWidth)
      scroll.push({ element: parent, className: parent.className, top: parent.scrollTop, left: parent.scrollLeft });
  }
  const section = opener?.closest('section[aria-labelledby]');
  const sectionTitle = section?.getAttribute('aria-labelledby')?.split(/\s+/).map(id => document.getElementById(id)?.textContent?.trim() ?? '').join(' ') ?? null;
  return { opener, section: sectionTitle, row: opener?.closest('[data-standard-row]')?.getAttribute('data-standard-row') ?? null,
    label: opener?.getAttribute('aria-label') ?? null, text: opener?.textContent ?? '', tag: opener?.tagName ?? '',
    scroll, top: window.scrollY, left: window.scrollX };
}
export function restoreTaskPageReturn(position: TaskPageReturn, root: ParentNode = document): boolean {
  const section = position.section ? Array.from(root.querySelectorAll<HTMLElement>('section[aria-labelledby]')).find(node => node.getAttribute('aria-labelledby')?.split(/\s+/).map(id => document.getElementById(id)?.textContent?.trim() ?? '').join(' ') === position.section) : null;
  const context = section ?? root;
  const row = position.row === null ? context : Array.from(context.querySelectorAll<HTMLElement>('[data-standard-row]')).find(node => node.getAttribute('data-standard-row') === position.row);
  // A route may reuse DOM nodes. A connected opener is valid only in its original row and labelled section.
  const original = position.opener?.isConnected && row instanceof Node && row.contains(position.opener) ? position.opener : null;
  const found = original ?? Array.from(row?.querySelectorAll<HTMLElement>('button,a,input,select,textarea,[tabindex]') ?? []).find(node =>
    node.tagName === position.tag && (position.label !== null ? node.getAttribute('aria-label') === position.label : node.textContent === position.text));
  const target = found && !found.matches(':disabled') ? found : undefined;
  const fallback = (section ?? root).querySelector<HTMLElement>('h1,h2');
  const focus = target ?? fallback;
  if (!focus?.isConnected || !focus.getClientRects().length || getComputedStyle(focus).visibility !== 'visible' || focus.closest('[hidden],[inert],[aria-hidden="true"]')) return false;
  // A caller-owned return supersedes any older task's delayed opener callback.
  focusReturnEpoch++;
  if (!target && fallback && !fallback.hasAttribute('tabindex')) fallback.tabIndex = -1;
  focus.focus({ preventScroll: true });
  for (const saved of position.scroll) {
    let element: HTMLElement | null = saved.element.isConnected ? saved.element : target?.parentElement ?? null;
    while (element && element.className !== saved.className) element = element.parentElement;
    if (element) { element.scrollTop = saved.top; element.scrollLeft = saved.left; }
  }
  window.scrollTo(position.left, position.top);
  if (!target) fallback?.scrollIntoView?.({ block: 'nearest' });
  return document.activeElement === focus;
}
/** A status tag on the header row (P13.S1.1). */
export interface TaskPageTag { key: string; label: string; tone?: StatusTone }

/** An approved step-by-step task's steps (P13.K4): one compact row under the header. */
export interface TaskPageSteps {
  /** Names the row for screen readers («خطوات العقد»). */
  label: string;
  names: readonly string[];
  /** The index of the step on screen. */
  current: number;
}

interface Props {
  open?: boolean; title: string; children: ReactNode; onClose: () => void;
  /** The page's one main button: the save of a form, the main action of a record. */
  primary?: OverlayAction;
  /** The header's first button: the caller's own Back (a step back keeps the task and its draft). Without it the button
   *  is Close. It is not the header's secondary button; that is `secondaryButton`. */
  secondary?: OverlayAction;
  closeBlocked?: boolean; resume?: TaskPageReturn | null;
  /**
   * P13.K4 (owner approved 7 Dec 2026): `form` for a create or edit page. On a computer its main button sits in a save
   * bar fixed at the bottom of the screen while the form scrolls, and at the form's end once it is reached (L4.3).
   * `record` (the default) keeps the main button on the header row (P13.S1.2). A phone always has the bottom bar.
   */
  layout?: 'record' | 'form';
  /** P13.S1.5: the title is the record's name; its kind («وحدة», «مالية المالك») is this quiet label beside it. */
  kind?: string;
  /**
   * P13.S1.1: at most three status tags on the header row; any more belong in the page's details card. A phone's header
   * keeps one only (P13.S9.2): the first danger tag, else the first, so the details card holds every tag. A tag with no
   * tone is drawn in sand, so it never reads as the kind label beside it.
   */
  tags?: readonly TaskPageTag[];
  /**
   * P13.S1.2: the header row's one secondary button. With `layout="form"` it sits in the save bar beside the main button
   * (P13.K4), so both save choices are together. On a phone it is the first item of the actions menu, greyed while busy.
   */
  secondaryButton?: OverlayAction;
  /**
   * P13.S1.2: every other page action, in one «إجراءات أخرى» menu at the end of the header row (in the bottom bar on a
   * phone, P13.S9.2). A greyed item stays listed with its reason. Drawn only when it holds an item (P13.S1.8).
   */
  menu?: readonly ActionsMenuItem[];
  /** P13.K4: the steps of a step-by-step task the owner approved (today: create a lease). Leave out everywhere else. */
  steps?: TaskPageSteps;
  /** P13.S7.1: the page's explanation, behind an ⓘ right beside the title, never a sentence row (as PageTop's `help`). */
  help?: PageHelp;
  /**
   * P13.S1.2: a quiet refresh icon, named «تحديث» / "Refresh", not counted among the header's buttons: at the row's end
   * on a computer, before the main button; on a phone at the end of Back's line. While `busy` it turns and does nothing.
   */
  refresh?: PageRefresh;
  /**
   * P13.S1.6: the record's own 2–3 views, a ViewSwitch, in the header row right after the title and its tags, never a
   * row of their own; on a phone (P13.S9.2) beside the title when they fit, else under it.
   */
  views?: ReactNode;
}

const MAX_TAGS = 3;
const REFRESH = { ar: 'تحديث', en: 'Refresh' } as const;

/** P13.K4: an approved wizard's steps in one compact row. A phone names only the current step; the rest are read aloud. */
function TaskSteps({ steps }: { steps: TaskPageSteps }) {
  return (
    <ol className="standard-task-page__steps" aria-label={steps.label}>
      {steps.names.map((name, index) => (
        <li key={index} className={`standard-task-page__step${index < steps.current ? ' standard-task-page__step--done' : ''}`}
          aria-current={index === steps.current ? 'step' : undefined}>
          <span className="standard-task-page__step-marker" aria-hidden="true"><Num>{index + 1}</Num></span>
          <span className="standard-task-page__step-name">{name}</span>
        </li>
      ))}
    </ol>
  );
}
const InsideTaskPage = createContext(false);

/** True inside a TaskPage's body: its header already says where the person is, so a page trail there repeats it. */
export function useInsideTaskPage(): boolean {
  return useContext(InsideTaskPage);
}

/**
 * P3.7: a long task occupies the current page; the caller owns its route and return state. With P13 (owner approved
 * 7 Dec 2026) its header is one row: Back, the title with its ⓘ, kind, at most three tags and the record's views, then
 * the actions (the quiet refresh icon, one main, one secondary, one «إجراءات أخرى» menu). Without `kind`, `tags`,
 * `help`, `views`, `refresh`, `secondaryButton` or `menu` the header is drawn as before: Back, the title and the main
 * button.
 */
export function TaskPage({ open = true, title, children, onClose, primary, secondary, closeBlocked = false, resume,
  layout = 'record', kind, tags = [], secondaryButton, menu = [], steps, help, refresh, views }: Props) {
  const phone = useNarrowScreen(), language = useStandardLanguage();
  const heading = useRef<HTMLHeadingElement>(null), opener = useRef<HTMLElement | null>(null), page = useRef<HTMLElement>(null), headerRef = useRef<HTMLElement>(null);
  const host = useContext(TaskPageHostContext);
  useLayoutEffect(() => {
    if (!open) return;
    focusReturnEpoch++;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => { const previous = opener.current, epoch = ++focusReturnEpoch; window.setTimeout(() => { if (epoch === focusReturnEpoch && !document.querySelector('[data-task-page],.standard-overlay:not([data-suspended])') && previous?.isConnected) previous.focus({ preventScroll: true }); }, 0); };
  }, [open]);
  useLayoutEffect(() => open ? host?.register() : undefined, [host?.register, open]);
  // On a phone the header (Back or Close, the title) stays at the top while the record scrolls; its height is published
  // so a field reached with Tab is scrolled clear of it.
  useLayoutEffect(() => {
    const header = phone && open ? headerRef.current : null;
    if (typeof Element === 'undefined' || !(header instanceof Element)) return;
    const measure = () => { stickyHeaders.set(header, Math.ceil(header.getBoundingClientRect().height)); publishStickyHeader(); };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(header);
    return () => { observer?.disconnect(); stickyHeaders.delete(header); publishStickyHeader(); };
  }, [phone, open]);
  useEffect(() => { if (!open) return; let frame = 0; if (resume) { const restore = () => { if (!restoreTaskPageReturn(resume, heading.current?.closest('[data-task-page]') ?? document)) frame = requestAnimationFrame(restore); }; restore(); } else { (page.current?.scrollIntoView ? page.current : heading.current)?.scrollIntoView?.({ block: 'start' }); heading.current?.focus({ preventScroll: true }); } return () => cancelAnimationFrame(frame); }, [open, title, host?.target, resume]);
  useEffect(() => {
    if (tags.length > MAX_TAGS) console.error(`TaskPage «${title}»: ${tags.length} tags; the header row holds at most ${MAX_TAGS} (P13.S1.1). Put the rest in the details card.`);
  }, [tags.length, title]);
  if (!open) return null;
  const backBlocked = closeBlocked || Boolean(secondary?.disabledReason);
  const save = primary && <Button tone={primary.tone ?? 'main'} busy={primary.busy} result={primary.result} onResultEnd={primary.onResultEnd}
    disabledReason={primary.disabledReason} fullWidth={phone} onClick={primary.onClick}>{primary.label}</Button>;
  const row = Boolean(kind) || tags.length > 0 || Boolean(secondaryButton) || menu.length > 0 || Boolean(help) || Boolean(refresh) || Boolean(views);
  const reload = refresh && <IconButton label={REFRESH[language]} icon={<RefreshCw />} className="standard-task-page__refresh"
    aria-disabled={refresh.busy || undefined} aria-busy={refresh.busy || undefined} data-busy={refresh.busy ? 'true' : undefined}
    onClick={() => { if (!refresh.busy) refresh.onClick(); }} />;
  // A phone shows one tag, the most urgent: the first danger tag, else the first (P13.S9.2, P13.S7.4).
  const urgent = tags.find((tag) => tag.tone === 'danger') ?? tags[0];
  const shownTags = phone ? (urgent ? [urgent] : []) : tags.slice(0, MAX_TAGS);
  // A phone's bottom bar holds the main button and «إجراءات أخرى» (P13.S9.2); the secondary button leads that menu,
  // greyed while its action runs so it cannot be pressed twice.
  const phoneSecond = phone && layout === 'form' && secondaryButton;
  const phoneMenu: ActionsMenuItem[] = !phone ? [] : [
    ...(secondaryButton && !phoneSecond ? [{ key: 'task-page-secondary', label: secondaryButton.label,
      disabledReason: secondaryButton.busy ? (language === 'ar' ? 'جارٍ التنفيذ…' : 'Working…') : secondaryButton.disabledReason,
      onClick: () => { void secondaryButton.onClick(); } }] : []),
    ...menu,
  ];
  const formBar = !phone && layout === 'form';
  const second = secondaryButton && <Button tone="secondary" busy={secondaryButton.busy} disabledReason={secondaryButton.disabledReason}
    onClick={secondaryButton.onClick}>{secondaryButton.label}</Button>;
  const saveBar = formBar && (save || second);
  const phoneBar = phone && (save || phoneSecond || phoneMenu.length > 0);
  const back = <Button data-task-back tone="quiet" disabled={backBlocked}
    disabledReason={closeBlocked ? language === 'ar' ? 'انتظر اكتمال الحفظ.' : 'Wait for saving to finish.' : secondary?.disabledReason}
    onClick={() => { if (backBlocked) return; if (!secondary) { onClose(); return; } void secondary.onClick(); heading.current?.focus({ preventScroll: true }); }}>{secondary?.label ?? standardText[language].close}</Button>;
  // The name keeps its own direction, so an Arabic name in the English layout (or the reverse) wraps inside the title.
  const h1 = <h1 ref={heading} tabIndex={-1}><bdi>{title}</bdi></h1>;
  const headerSave = !phone && layout !== 'form' && save;
  const content = <section ref={page} className="standard-task-page" role="region" aria-label={title} data-task-page
    data-task-save={primary || phoneBar ? 'true' : undefined} data-task-layout={layout === 'form' ? 'form' : undefined}>
    {/* The header button is the caller's own Back when it gives one (a step back keeps the task and its draft), else Close.
        After a step back focus goes to the heading, so a second press cannot land on the Close the button may become. */}
    {row
      ? <header ref={headerRef} className="standard-task-page__header standard-task-page__header--row">{back}
        {/* A phone's refresh ends Back's line, so neither sits alone on a line (P13.S1.3); the title takes the next. */}
        {phone && reload}
        <div className="standard-task-page__title">{h1}
          {help && <HelpButton topic={help.topic} className="standard-task-page__help">{help.content}</HelpButton>}
          {/* The kind and the tags move to the next line together, so a tag is never left alone on one (P13.S1.3, UI-1). */}
          {(kind || shownTags.length > 0) && <span className="standard-task-page__meta">
            {kind && <span className="standard-task-page__kind">{kind}</span>}
            {shownTags.length > 0 && <span className="standard-task-page__tags">{shownTags.map((tag) => <StatusChip key={tag.key} tone={tag.tone ?? 'sand'}>{tag.label}</StatusChip>)}</span>}
          </span>}
          {views && <div className="standard-task-page__views">{views}</div>}
        </div>
        {!phone && (reload || headerSave || (second && !formBar) || menu.length > 0) && <div className="standard-task-page__actions">
          {reload}
          {headerSave}
          {!formBar && second}
          <ActionsMenu items={[...menu]} />
        </div>}
      </header>
      : <header ref={headerRef} className="standard-task-page__header">{back}{h1}{headerSave}</header>}
    {steps && <TaskSteps steps={steps} />}
    <div className="standard-task-page__body"><InsideTaskPage.Provider value>{children}</InsideTaskPage.Provider></div>
    {saveBar && <div className="standard-task-page__save-bar">{save}{second}</div>}
    {/* Without a menu the bottom bar is drawn exactly as before: only the main button. The spacer is the bar's 72 px;
        Frame.css adds the bar's growth to it (RV-3: never twice). */}
    {phoneBar && <><div aria-hidden style={{ height: '72px' }} />
      <div className="standard-frame__bottom"><div className={`standard-frame__phone-action${phoneMenu.length > 0 || phoneSecond ? ' standard-task-page__phone-actions' : ''}`}>{save}
        {/* P13.K4: a form's step back or second save stays a visible button beside the main one, one tap away. */}
        {phoneSecond && second}
        {phoneMenu.length > 0 && <ActionsMenu items={phoneMenu} />}</div></div></>}
  </section>;
  return host?.target ? createPortal(content, host.target) : content;
}
