/**
 * The one section bar of every workspace on the standard frame (Sales, HR, Property management, Legal, Finance,
 * Procurement), and the title of a section that does not draw its own (SPEC P6, F2, B2.4, B3.2, A1).
 *
 * - Computer (P13.F2, owner approved 7 Dec 2026): ONE row, flush under the top bar. The sections that fit show in
 *   order; the rest go in one «المزيد» at the end, and the open section is never inside it (it takes the last visible
 *   slot). Never a second row, never a sideways scroll. The open one is a sand fill, so the bar never looks like the
 *   underline tabs inside a page (P6.4, B1.3).
 * - Phone: a segmented control of at most three sections plus «المزيد», which opens the rest in a sheet (P6.1).
 * - A workspace whose sections each hold places (`section`, owner decision of 14 Dec 2026 on the design-fit study,
 *   choice B): the open section is a picker at the start of the same row, opening the workspace's sections in the
 *   standard sheet; the bar's tabs are that section's places after it, fitted to the room the picker leaves. On a phone
 *   the picker keeps the section's icon and ▾ (its name stays its accessible name), as the Sales Tools button keeps its
 *   icon, so three places still fit beside it.
 *   Fewer show when three do not fit the width, and the open section is always one of them: when it comes later in
 *   the order it takes the last visible slot (P4.5).
 * - Tabs are links (A2), the open one marked with aria-current; text is earth or shade on white or sand (A1), and the
 *   open phone tab is sand with an earth outline, never an earth fill that reads as a main button (P1.2, B1.3).
 * - Taps are 44 px on a phone and 40 px on a computer (B3.2).
 *
 * The bar tells the shell its section names (shellTrail.ts), so the breadcrumb names the open section.
 */
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { registerSectionNames } from './shellTrail';
import { useSectionPlacement } from './sectionPlacement';
import '@/components/ui/standard/tokens.css';
import './shell.css';

export interface WorkspaceTab {
  key: string;
  label: string;
  href: string;
  icon?: LucideIcon;
}

/**
 * The workspace's sections, when the bar's tabs are the open section's places (Marketing: home, projects, studio,
 * social, ads, results, each with its own places): the picker at the start of the row names the open one and lists
 * them all.
 */
export interface WorkspaceSectionChoice {
  /** The picker's sheet title and, with the open section's name, its accessible name («أقسام التسويق: الاستوديو»). */
  label: string;
  tabs: readonly WorkspaceTab[];
  /** The open section's key. */
  active: string | undefined;
}

/**
 * How the open section's title is drawn: 'own' when the section draws its own standard title (PageTop), 'shown' for
 * the frame to draw it, 'hidden' when the section fills the screen (the WhatsApp inbox) and the title is only for
 * screen readers.
 */
export type SectionTitle = 'own' | 'shown' | 'hidden';

/**
 * True inside a section whose title the frame draws (title 'shown'): the section's own heading then leaves out its
 * eyebrow and title and keeps only its line of description and its actions (DB-UI-1, F2, B2.4).
 */
const FrameTitle = createContext(false);

/** Whether the workspace frame already draws this section's title (its h1). */
export function useFrameDrawsTitle(): boolean {
  return useContext(FrameTitle);
}

// «المزيد»'s accessible name counts what it holds, in the right number form (UI-3): one, two, three to ten, eleven on.
const TEXT = {
  ar: {
    more: 'المزيد',
    moreSections: 'المزيد من الأقسام',
    moreCount: (n: number) => `المزيد: ${n === 1 ? 'قسم واحد' : n === 2 ? 'قسمان' : n <= 10 ? `${n} أقسام` : `${n} قسمًا`}`,
    sections: 'الأقسام',
  },
  en: { more: 'More', moreSections: 'More sections', moreCount: (n: number) => `More: ${n} ${n === 1 ? 'section' : 'sections'}`, sections: 'Sections' },
} as const;

/** P6.1: three sections plus «المزيد» at most. */
const PHONE_SLOTS = 3;

/**
 * How many phone tabs show (SHELL-R1-01): `widths` are every tab's natural width in order, `gap` and `chrome` the
 * list's gap and its padding plus border, `room` the width the bar may use, `more` the «المزيد» button with its gap.
 * `open` is the open section's index: when it falls behind «المزيد» it takes the last visible slot (`phoneShown`), so
 * the row is measured with its width there (ST-UI-10, P4.5).
 * When two do not fit at their natural width, the tight style (14 px, 6 px padding, names on two lines) is tried
 * before one slot: three tight, and the bar drops to two tight when those overflow, so the workspace's first section
 * stays beside a long open one (ST-BW-6). `tightFailed` says the bar drew two tight and they still did not fit; only
 * then is one slot left.
 */
export function phoneFit({ widths, gap, chrome, room, more, open = -1, tightFailed = false }: {
  widths: number[]; gap: number; chrome: number; room: number; more: number; open?: number; tightFailed?: boolean;
}) {
  const shownWidths = (count: number) => (open >= count ? [...widths.slice(0, count - 1), widths[open]!] : widths.slice(0, count));
  const row = (count: number) => shownWidths(count).reduce((sum, value) => sum + value, 0) + gap * Math.max(0, count - 1) + chrome;
  const fits = (width: number) => width <= room + 0.5;
  // Three or fewer always show together, tighter when they must; never with «المزيد».
  if (widths.length <= PHONE_SLOTS) return { slots: widths.length, tight: !fits(row(widths.length)) };
  // More than three: at most three beside «المزيد» (P6.1), as many of the first ones as fit once its width is taken.
  for (let count = PHONE_SLOTS; count >= 2; count -= 1) {
    if (fits(row(count) + more)) return { slots: count, tight: false };
  }
  if (!tightFailed) return { slots: PHONE_SLOTS, tight: true };
  return { slots: 1, tight: !fits(row(1) + more) };
}

/**
 * How many computer tabs show on the one row (P13.F2): all of them when they fit `room`; otherwise as many of the first
 * ones as fit once «المزيد» (`more`, with its gap) is taken off the row, at least one. As on a phone, an open section
 * behind «المزيد» takes the last visible slot, so the row is measured with its width there.
 */
export function computerFit({ widths, gap, chrome, room, more, open = -1 }: {
  widths: number[]; gap: number; chrome: number; room: number; more: number; open?: number;
}): number {
  const shownWidths = (count: number) => (open >= count ? [...widths.slice(0, count - 1), widths[open]!] : widths.slice(0, count));
  const row = (count: number) => shownWidths(count).reduce((sum, value) => sum + value, 0) + gap * Math.max(0, count - 1) + chrome;
  const fits = (width: number) => width <= room + 0.5;
  if (fits(row(widths.length))) return widths.length;
  for (let count = widths.length - 1; count >= 1; count -= 1) {
    if (fits(row(count) + more)) return count;
  }
  return 1;
}

/**
 * SP-UI-1: a tight name takes two lines at most. A name on a third line (or a row grown past two lines) does not fit
 * either, even when the row's width is within a pixel, so the bar steps down as it does for a row that is too wide.
 */
function pastTwoLines(list: HTMLElement): boolean {
  return [...list.querySelectorAll<HTMLElement>('.shell-tabs__tab span')].some((span) => {
    const line = parseFloat(getComputedStyle(span).lineHeight) || 0;
    return line > 0 && span.getBoundingClientRect().height > line * 2 + 1;
  });
}

/** The phone tabs shown in `slots`: the first ones in order, the open one in the last slot when it would be hidden. */
export function phoneShown<T>(tabs: readonly T[], slots: number, open: number): T[] {
  if (open < slots || open >= tabs.length) return tabs.slice(0, slots);
  return [...tabs.slice(0, slots - 1), tabs[open]!];
}

function follow(href: string, navigate: (href: string) => void) {
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(href);
  };
}

/**
 * Whether a workspace's sections go to the side menu instead of a bar on the page (sectionPlacement.ts): on a computer,
 * when the person chose to list sections in the menu. While it returns true the side menu draws `tabs` under the
 * workspace's name, and the caller draws no section row of its own.
 *
 * Every workspace whose sections are separate addresses joins this mode: through WorkspaceSectionBar / WorkspaceFrame,
 * or, for a workspace with its own section row (Marketing, Projects & Inventory), by calling this hook. In-page Tabs
 * stay only for views of one thing (P6.4).
 */
export function useSectionsInSidebar({ label, tabs, active, allowed }: {
  label: string; tabs: readonly WorkspaceTab[]; active: string | undefined; allowed: boolean;
}): boolean {
  const narrow = useNarrowScreen();
  const placement = useSectionPlacement((s) => s.placement);
  const railCollapsed = useSectionPlacement((s) => s.railCollapsed);
  const showSections = useSectionPlacement((s) => s.showSections);
  const clearSections = useSectionPlacement((s) => s.clearSections);
  // Two bars on screen: when the newer one leaves and empties the menu, the one still here hands its sections in again.
  const menuEmpty = useSectionPlacement((s) => s.sections === null);
  const inSidebar = allowed && !narrow && !railCollapsed && placement === 'sidebar' && tabs.length > 0;
  const owner = useRef(Symbol('section-bar'));
  const names = tabs.map((tab) => `${tab.key}\u0000${tab.href}\u0000${tab.label}`).join('\u0001');
  useLayoutEffect(() => {
    const me = owner.current;
    if (!inSidebar) {
      clearSections(me);
      return;
    }
    showSections({ owner: me, label, tabs, active });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inSidebar, label, names, active, menuEmpty, showSections, clearSections]);
  useEffect(() => {
    const me = owner.current;
    return () => clearSections(me);
  }, [clearSections]);
  return inSidebar;
}

export function WorkspaceSectionBar({ label, tabs, active, tools, sidebar = true, section }: {
  /** The bar's name for screen readers ("أقسام المبيعات"). */
  label: string;
  tabs: readonly WorkspaceTab[];
  active: string | undefined;
  /** The workspace's tools at the end of the row (Sales: the Tools menu). */
  tools?: ReactNode;
  /** False keeps the bar on the page even when the person lists sections in the side menu. */
  sidebar?: boolean;
  /**
   * The workspace's sections when `tabs` are the open section's places: a picker at the start of the row. When the
   * person lists sections in the side menu, these sections go there and the places keep their row on the page.
   */
  section?: WorkspaceSectionChoice;
}) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const narrow = useNarrowScreen();
  const inSidebar = useSectionsInSidebar(section
    ? { label: section.label, tabs: section.tabs, active: section.active, allowed: sidebar }
    : { label, tabs, active, allowed: sidebar });
  // With a section picker only the sections go to the side menu; the places stay a row on the page.
  const rowInMenu = inSidebar && !section;
  const picker = section && !inSidebar ? section : null;
  const toolsHost = useSectionPlacement((s) => s.toolsHost);
  const navigate = useNavigate();
  const [moreOpen, setMoreOpen] = useState(false);
  const [layout, setLayout] = useState<{ key: string; slots: number; tight: boolean; squeeze?: boolean; tightFailed?: boolean; moreIcon?: boolean } | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const natural = useRef<{ widths: number[]; gap: number; chrome: number; room: number; more: number } | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  // A section chosen from «المزيد», with the one open when it was chosen (BW-F1): once it opens, focus moves to its tab.
  const picked = useRef<{ key: string; from: string | undefined } | null>(null);

  // The shell's breadcrumb and the phone back control name sections from here.
  const names = tabs.map((tab) => `${tab.href}\u0000${tab.label}`).join('\u0001');
  useLayoutEffect(() => {
    registerSectionNames(language, Object.fromEntries(tabs.map((tab) => [tab.href, tab.label])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, names]);

  // Phone fit (P6.1, SHELL-R1-01). The row is measured whenever the width, the language, the tabs or the loaded fonts
  // change: every tab at its natural width, with «المزيد» beside them when there are more than three sections.
  //  - Three sections or fewer always show together and never get «المزيد»; when they do not fit at 16 px they are
  //    drawn tighter (14 px, 6 px padding, a name on two lines where still too wide, an ellipsis only for a single
  //    word wider than its tab), as the simple view's switch always was.
  //  - More than three: as many of the first three as fit beside «المزيد» (P6.1), whose width is taken off the row
  //    first. The order never changes, except that an open section later than those takes the last visible slot
  //    (ST-UI-10), so it is always on screen; «المزيد» is marked current only if it ever holds the open one.
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? 0 : window.innerWidth));
  const [fonts, setFonts] = useState(0);
  const openIndex = tabs.findIndex((tab) => tab.key === active);
  const fitFor = [narrow ? 'phone' : 'computer', width, fonts, language, names, openIndex].join('|');
  // A computer row is measured too (P13.F2): its room changes with the window and with the side menu folding, so the
  // bar watches its own width there.
  const measuring = !rowInMenu && layout?.key !== fitFor;
  useEffect(() => {
    if (rowInMenu || typeof window === 'undefined') return;
    let live = true;
    void document.fonts?.ready.then(() => { if (live) setFonts((value) => value + 1); });
    if (narrow) {
      const retry = () => setWidth(window.innerWidth);
      window.addEventListener('resize', retry);
      return () => { live = false; window.removeEventListener('resize', retry); };
    }
    const nav = navRef.current;
    if (!nav || typeof ResizeObserver === 'undefined') return () => { live = false; };
    // Only a room other than the one last measured asks for a new measure, so the first observation adds no pass.
    const observer = new ResizeObserver(() => {
      const room = Math.round(nav.clientWidth);
      if (room !== Math.round(natural.current?.room ?? -1)) setWidth(room);
    });
    observer.observe(nav);
    return () => { live = false; observer.disconnect(); };
  }, [narrow, rowInMenu]);
  useLayoutEffect(() => {
    const nav = navRef.current;
    const list = listRef.current;
    if (!measuring || !nav || !list) return;
    const listStyle = getComputedStyle(list);
    const chrome = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth']
      .reduce((sum, side) => sum + (parseFloat(listStyle[side as 'paddingLeft']) || 0), 0);
    const gap = parseFloat(listStyle.columnGap) || 0;
    const navGap = parseFloat(getComputedStyle(nav).columnGap) || 0;
    const widths = [...list.children].map((item) => item.getBoundingClientRect().width);
    const more = moreRef.current ? moreRef.current.getBoundingClientRect().width + navGap : 0;
    const { slots, tight } = narrow
      ? phoneFit({ widths, gap, chrome, room: nav.clientWidth, more, open: openIndex })
      : { slots: computerFit({ widths, gap, chrome, room: nav.clientWidth, more, open: openIndex }), tight: false };
    setLayout({ key: fitFor, slots, tight });
    // Kept for the second pass below: the widths at 16 px, to fall back to one slot without measuring again.
    natural.current = { widths, gap, chrome, room: nav.clientWidth, more };
  });
  // DS-SHELL-350: a tight row keeps each tab at least as wide as its longest word, so names take a second line before
  // anything is cut. Only when even those words do not fit together (a much wider font than Tajawal) does the row
  // drop that floor and let the ellipsis be the last resort, rather than push a tab past the bar.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!narrow || measuring || !layout?.tight || layout.squeeze || !list) return;
    // Three lines count only where the bar can step down (more than three sections); three or fewer keep their row.
    if (list.scrollWidth <= list.clientWidth + 1 && !(tabs.length > PHONE_SLOTS && !layout.tightFailed && pastTwoLines(list))) return;
    // ST-BW-6: tight tabs beside «المزيد» that do not fit step down one at a time: three tight, two tight, two tight
    // with «المزيد» as its icon alone (its name stays its accessible name), then the open section alone; only then
    // the ellipsis. The bar measures each step as drawn, so no width is guessed.
    if (tabs.length > PHONE_SLOTS && !layout.tightFailed && natural.current) {
      if (layout.slots > 2) setLayout({ ...layout, slots: layout.slots - 1 });
      else if (layout.slots === 2 && !layout.moreIcon) setLayout({ ...layout, moreIcon: true });
      else if (layout.slots === 2) setLayout({ ...layout, ...phoneFit({ ...natural.current, open: openIndex, tightFailed: true }), tightFailed: true, moreIcon: false });
      else setLayout({ ...layout, squeeze: true });
      return;
    }
    setLayout({ ...layout, squeeze: true });
  });

  const slots = measuring || !layout ? tabs.length : layout.slots;
  const tight = narrow && !measuring && Boolean(layout?.tight);
  const squeeze = tight && Boolean(layout!.squeeze);
  const moreIcon = tight && Boolean(layout!.moreIcon);
  // While measuring, «المزيد» is drawn so its width is known: a phone needs it past three sections, a computer row
  // whenever there are two or more (it may not fit them all).
  const needsMore = measuring ? tabs.length > (narrow ? PHONE_SLOTS : 1) : slots < tabs.length;
  // The open section is never behind «المزيد»: it takes the last visible slot, as the standard Tabs do (P4.5).
  const shown = measuring ? [...tabs] : phoneShown(tabs, slots, openIndex);
  const rest = measuring ? [] : tabs.filter((tab) => !shown.includes(tab));
  const currentInMore = rest.some((tab) => tab.key === active);

  const go = (href: string) => {
    setMoreOpen(false);
    navigate(href);
  };
  const pick = (tab: WorkspaceTab) => (href: string) => {
    picked.current = { key: tab.key, from: active };
    go(href);
  };
  // BW-F1: after a choice from «المزيد», focus lands on the chosen section's tab (it takes the last visible slot), not
  // back on «المزيد». The dialog hands focus back to its opener on a 0 ms timer as it closes; this timer is set after
  // it, once the section is open and the row measured, so it runs last. A choice that never opens (refused, or another
  // section opened instead) is dropped.
  useEffect(() => {
    const choice = picked.current;
    if (!choice || moreOpen || measuring || active === choice.from) return;
    picked.current = null;
    if (active !== choice.key) return;
    const timer = window.setTimeout(() => {
      listRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [active, moreOpen, measuring]);

  // Sections listed in the side menu: the page has no row above its header at all. Owner, 8 Dec 2026 (Sales «عملي»):
  // "the actual page should go up". The workspace's tools move up into the top bar's slot (Header.tsx); only without a
  // top bar do they keep a row of their own, so they are never lost.
  if (rowInMenu) {
    if (tools && !toolsHost) {
      return (
        <div className="shell-tabs shell-tabs--computer shell-tabs--tools-only" dir={standardDirection(language)}>
          <div className="shell-tabs__tools">{tools}</div>
        </div>
      );
    }
    // The mark lets the page drop its own top padding (shell.css), so its header sits 8 px under the top bar.
    return (
      <>
        <span className="shell-tabs-in-menu" hidden />
        {tools && toolsHost && createPortal(<div className="shell-tabs__tools" dir={standardDirection(language)}>{tools}</div>, toolsHost)}
      </>
    );
  }

  return (
    <div
      className={`shell-tabs ${narrow ? 'shell-tabs--phone' : 'shell-tabs--computer'}${measuring ? ' shell-tabs--measuring' : ''}${tight ? ' shell-tabs--tight' : ''}${squeeze ? ' shell-tabs--squeeze' : ''}${moreIcon ? ' shell-tabs--more-icon' : ''}`}
      dir={standardDirection(language)}
    >
      {picker && <SectionPicker choice={picker} fallback={text.sections} navigate={navigate} />}
      <nav ref={navRef} className="shell-tabs__nav" aria-label={label}>
        <ul ref={listRef} className="shell-tabs__list">
          {shown.map((tab) => {
            const current = tab.key === active;
            return (
              <li key={tab.key} className="shell-tabs__slot">
                <a
                  className={`shell-tabs__tab${current ? ' shell-tabs__tab--current' : ''}`}
                  href={tab.href}
                  aria-current={current ? 'page' : undefined}
                  onClick={follow(tab.href, go)}
                >
                  {/* Names only on the bar (P13.F2): a computer's 28 px icon and gap per place would push places into
                      «المزيد» (Property management's eight in English need 1,090 px with icons, 866 without, of 974);
                      the «المزيد» list keeps them. */}
                  <span>{tab.label}</span>
                </a>
              </li>
            );
          })}
        </ul>
        {needsMore && (
          <button
            ref={moreRef}
            type="button"
            className={`shell-tabs__more${currentInMore ? ' shell-tabs__more--current' : ''}`}
            aria-current={currentInMore ? 'page' : undefined}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            aria-label={text.moreCount(rest.length)}
            onClick={() => setMoreOpen(true)}
          >
            <icons.more className="shell-tabs__more-icon" />
            <span>{text.more}</span>
          </button>
        )}
      </nav>
      {/* Sections in the side menu with the places still here: the tools go up into the top bar, as they do without
          a picker, so the row holds only the places. */}
      {tools && (inSidebar && toolsHost
        ? createPortal(<div className="shell-tabs__tools" dir={standardDirection(language)}>{tools}</div>, toolsHost)
        : <div className="shell-tabs__tools">{tools}</div>)}
      {rest.length > 0 && (
        <Overlay open={moreOpen} onClose={() => setMoreOpen(false)} title={text.moreSections} phonePresentation="sheet">
          <ul className="shell-tabs__sheet" dir={standardDirection(language)} aria-label={label}>
            {rest.map((tab) => {
              const Icon = tab.icon;
              return (
                <li key={tab.key}>
                  <a
                    className={`shell-tabs__sheet-item${tab.key === active ? ' shell-tabs__sheet-item--current' : ''}`}
                    href={tab.href}
                    aria-current={tab.key === active ? 'page' : undefined}
                    onClick={follow(tab.href, pick(tab))}
                  >
                    {Icon && <Icon size={20} className="shell-tabs__icon" aria-hidden="true" />}
                    <span>{tab.label}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </Overlay>
      )}
    </div>
  );
}

/**
 * The open section at the start of the bar (`section`): one button with the section's icon, its name and ▾, opening the
 * standard sheet (a dialog on a computer) with every section, the open one marked. Escape closes it and focus returns
 * to the button, which then names the section chosen.
 */
function SectionPicker({ choice, fallback, navigate }: {
  choice: WorkspaceSectionChoice;
  fallback: string;
  navigate: (href: string) => void;
}) {
  const language = useStandardLanguage();
  const [open, setOpen] = useState(false);
  const current = choice.tabs.find((tab) => tab.key === choice.active);
  const name = current?.label ?? fallback;
  const Icon = current?.icon;
  const go = (href: string) => {
    setOpen(false);
    navigate(href);
  };
  return (
    <>
      <button
        type="button"
        className={`shell-tabs__section${Icon ? ' shell-tabs__section--icon' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${choice.label}: ${name}`}
        onClick={() => setOpen(true)}
      >
        {Icon && <Icon size={20} className="shell-tabs__icon" aria-hidden="true" />}
        <span className="shell-tabs__section-name">{name}</span>
        <ChevronDown size={20} className="shell-tabs__section-chevron" aria-hidden="true" />
      </button>
      <Overlay open={open} onClose={() => setOpen(false)} title={choice.label} phonePresentation="sheet">
        <ul className="shell-tabs__sheet" dir={standardDirection(language)} aria-label={choice.label}>
          {choice.tabs.map((tab) => {
            const TabIcon = tab.icon;
            const here = tab.key === choice.active;
            return (
              <li key={tab.key}>
                <a
                  className={`shell-tabs__sheet-item${here ? ' shell-tabs__sheet-item--current' : ''}`}
                  href={tab.href}
                  aria-current={here ? 'page' : undefined}
                  onClick={follow(tab.href, go)}
                >
                  {TabIcon && <TabIcon size={20} className="shell-tabs__icon" aria-hidden="true" />}
                  <span>{tab.label}</span>
                </a>
              </li>
            );
          })}
        </ul>
      </Overlay>
    </>
  );
}

/**
 * A workspace's section bar, then the open section's title when the section does not draw its own, then the section.
 * The workspace's breadcrumb is the shell's (Header.tsx), so there is one `h1` and no second top bar (F2, B2.4).
 */
export function WorkspaceFrame({ label, tabs, active, tools, title = 'shown', section, children }: {
  label: string;
  tabs: readonly WorkspaceTab[];
  active: string | undefined;
  tools?: ReactNode;
  title?: SectionTitle;
  /** The workspace's sections when `tabs` are the open section's places (WorkspaceSectionBar `section`). */
  section?: WorkspaceSectionChoice;
  children: ReactNode;
}) {
  const narrow = useNarrowScreen();
  const open = tabs.find((tab) => tab.key === active);
  // `shell-frame` scopes the standard title size to the workspaces on this frame (SH-1).
  return (
    <div className="shell-frame">
      <WorkspaceSectionBar label={label} tabs={tabs} active={active} tools={tools} section={section} />
      {open && title === 'shown' && <PageTop title={open.label} phone={narrow} />}
      {open && title === 'hidden' && <h1 className="standard-visually-hidden">{open.label}</h1>}
      <FrameTitle.Provider value={Boolean(open) && title === 'shown'}>{children}</FrameTitle.Provider>
    </div>
  );
}
