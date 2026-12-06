import { createContext, useContext, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Button } from './Button';
import { createPortal } from 'react-dom';
import type { OverlayAction } from './Overlay';
import { useNarrowScreen } from './responsive';
import { standardText, useStandardLanguage } from './language';
import { TaskPageHostContext } from './TaskPageHost';
import './Frame.css';
import './TaskPage.css';
let focusReturnEpoch = 0;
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
interface Props {
  open?: boolean; title: string; children: ReactNode; onClose: () => void;
  primary?: OverlayAction; secondary?: OverlayAction; closeBlocked?: boolean; resume?: TaskPageReturn | null;
}
const InsideTaskPage = createContext(false);

/** True inside a TaskPage's body: its header already says where the person is, so a page trail there repeats it. */
export function useInsideTaskPage(): boolean {
  return useContext(InsideTaskPage);
}

/** P3.7: a long task occupies the current page; the caller owns its route and return state. */
export function TaskPage({ open = true, title, children, onClose, primary, secondary, closeBlocked = false, resume }: Props) {
  const phone = useNarrowScreen(), language = useStandardLanguage();
  const heading = useRef<HTMLHeadingElement>(null), opener = useRef<HTMLElement | null>(null);
  const host = useContext(TaskPageHostContext);
  useLayoutEffect(() => {
    if (!open) return;
    focusReturnEpoch++;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => { const previous = opener.current, epoch = ++focusReturnEpoch; window.setTimeout(() => { if (epoch === focusReturnEpoch && !document.querySelector('[data-task-page],.standard-overlay:not([data-suspended])') && previous?.isConnected) previous.focus({ preventScroll: true }); }, 0); };
  }, [open]);
  useLayoutEffect(() => open ? host?.register() : undefined, [host?.register, open]);
  useEffect(() => { if (!open) return; let frame = 0; if (resume) { const restore = () => { if (!restoreTaskPageReturn(resume, heading.current?.closest('[data-task-page]') ?? document)) frame = requestAnimationFrame(restore); }; restore(); } else { heading.current?.scrollIntoView?.({ block: 'start' }); heading.current?.focus({ preventScroll: true }); } return () => cancelAnimationFrame(frame); }, [open, title, host?.target, resume]);
  if (!open) return null;
  const backBlocked = closeBlocked || Boolean(secondary?.disabledReason);
  const save = primary && <Button tone={primary.tone ?? 'main'} busy={primary.busy} result={primary.result} onResultEnd={primary.onResultEnd}
    disabledReason={primary.disabledReason} fullWidth={phone} onClick={primary.onClick}>{primary.label}</Button>;
  const content = <section className="standard-task-page" role="region" aria-label={title} data-task-page data-task-save={primary ? 'true' : undefined}>
    {/* The header button is the caller's own Back when it gives one (a step back keeps the task and its draft), else Close.
        After a step back focus goes to the heading, so a second press cannot land on the Close the button may become. */}
    <header className="standard-task-page__header"><Button data-task-back tone="quiet" disabled={backBlocked}
      disabledReason={closeBlocked ? language === 'ar' ? 'انتظر اكتمال الحفظ.' : 'Wait for saving to finish.' : secondary?.disabledReason}
      onClick={() => { if (backBlocked) return; if (!secondary) { onClose(); return; } void secondary.onClick(); heading.current?.focus({ preventScroll: true }); }}>{secondary?.label ?? standardText[language].close}</Button><h1 ref={heading} tabIndex={-1}>{title}</h1>{!phone && save}</header>
    <div className="standard-task-page__body"><InsideTaskPage.Provider value>{children}</InsideTaskPage.Provider></div>
    {phone && save && <><div aria-hidden style={{ height: 'calc(72px + var(--standard-phone-action-extra, 0px))' }} />
      <div className="standard-frame__bottom"><div className="standard-frame__phone-action">{save}</div></div></>}
  </section>;
  return host?.target ? createPortal(content, host.target) : content;
}
