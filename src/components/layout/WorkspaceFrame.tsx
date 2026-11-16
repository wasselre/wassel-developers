/**
 * The one section bar of every workspace on the standard frame (Sales, HR, Property management, Legal, Finance), and
 * the title of a section that does not draw its own (SPEC P6, F2, B2.4, B3.2, A1).
 *
 * - Computer: underline tabs, every one visible, wrapping to a second line; never a sideways scroll (P6.2, P6.3).
 * - Phone: a segmented control of at most three sections plus «المزيد», which opens the rest in a sheet (P6.1).
 *   Fewer show when three do not fit the width, and the open section is always one of them.
 * - Tabs are links (A2), the open one marked with aria-current; text is earth or shade on white or sand (A1), and the
 *   open phone tab is sand with an earth outline, never an earth fill that reads as a main button (P1.2, B1.3).
 * - Taps are 44 px on a phone and 40 px on a computer (B3.2).
 *
 * The bar tells the shell its section names (shellTrail.ts), so the breadcrumb names the open section.
 */
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { registerSectionNames } from './shellTrail';
import '@/components/ui/standard/tokens.css';
import './shell.css';

export interface WorkspaceTab {
  key: string;
  label: string;
  href: string;
  icon?: LucideIcon;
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

const TEXT = {
  ar: { more: 'المزيد', moreSections: 'المزيد من الأقسام', moreCount: (n: number) => `المزيد: ${n} أقسام` },
  en: { more: 'More', moreSections: 'More sections', moreCount: (n: number) => `More: ${n} sections` },
} as const;

/** P6.1: three sections plus «المزيد» at most. */
const PHONE_SLOTS = 3;

/**
 * How many phone tabs show (SHELL-R1-01): `widths` are every tab's natural width in order, `gap` and `chrome` the
 * list's gap and its padding plus border, `room` the width the bar may use, `more` the «المزيد» button with its gap.
 */
export function phoneFit({ widths, gap, chrome, room, more }: { widths: number[]; gap: number; chrome: number; room: number; more: number }) {
  const row = (count: number) => widths.slice(0, count).reduce((sum, value) => sum + value, 0) + gap * Math.max(0, count - 1) + chrome;
  const fits = (width: number) => width <= room + 0.5;
  // Three or fewer always show together, tighter when they must; never with «المزيد».
  if (widths.length <= PHONE_SLOTS) return { slots: widths.length, tight: !fits(row(widths.length)) };
  // More than three: at most three beside «المزيد» (P6.1), as many of the first ones as fit once its width is taken.
  for (let count = PHONE_SLOTS; count >= 1; count -= 1) {
    if (fits(row(count) + more)) return { slots: count, tight: false };
  }
  return { slots: 1, tight: true };
}

function follow(href: string, navigate: (href: string) => void) {
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(href);
  };
}

export function WorkspaceSectionBar({ label, tabs, active, tools }: {
  /** The bar's name for screen readers ("أقسام المبيعات"). */
  label: string;
  tabs: readonly WorkspaceTab[];
  active: string | undefined;
  /** The workspace's tools at the end of the row (Sales: the Tools menu). */
  tools?: ReactNode;
}) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const narrow = useNarrowScreen();
  const navigate = useNavigate();
  const [moreOpen, setMoreOpen] = useState(false);
  const [layout, setLayout] = useState<{ key: string; slots: number; tight: boolean; squeeze?: boolean } | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);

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
  //    first. The order never changes; when the open section is in the
  //    sheet, «المزيد» is marked as the current place.
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? 0 : window.innerWidth));
  const [fonts, setFonts] = useState(0);
  const fitFor = [width, fonts, language, names].join('|');
  const measuring = narrow && layout?.key !== fitFor;
  useEffect(() => {
    if (!narrow || typeof window === 'undefined') return;
    const retry = () => setWidth(window.innerWidth);
    window.addEventListener('resize', retry);
    let live = true;
    void document.fonts?.ready.then(() => { if (live) setFonts((value) => value + 1); });
    return () => { live = false; window.removeEventListener('resize', retry); };
  }, [narrow]);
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
    const { slots, tight } = phoneFit({ widths, gap, chrome, room: nav.clientWidth, more });
    setLayout({ key: fitFor, slots, tight });
  });
  // DS-SHELL-350: a tight row keeps each tab at least as wide as its longest word, so names take a second line before
  // anything is cut. Only when even those words do not fit together (a much wider font than Tajawal) does the row
  // drop that floor and let the ellipsis be the last resort, rather than push a tab past the bar.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!narrow || measuring || !layout?.tight || layout.squeeze || !list) return;
    if (list.scrollWidth > list.clientWidth + 1) setLayout({ ...layout, squeeze: true });
  });

  const slots = !narrow ? tabs.length : measuring ? tabs.length : layout!.slots;
  const tight = narrow && !measuring && layout!.tight;
  const squeeze = tight && Boolean(layout!.squeeze);
  const needsMore = narrow && (measuring ? tabs.length > PHONE_SLOTS : slots < tabs.length);
  const shown = tabs.slice(0, slots);
  const rest = narrow && !measuring ? tabs.slice(slots) : [];
  const currentInMore = rest.some((tab) => tab.key === active);

  const go = (href: string) => {
    setMoreOpen(false);
    navigate(href);
  };

  return (
    <div
      className={`shell-tabs ${narrow ? 'shell-tabs--phone' : 'shell-tabs--computer'}${measuring ? ' shell-tabs--measuring' : ''}${tight ? ' shell-tabs--tight' : ''}${squeeze ? ' shell-tabs--squeeze' : ''}`}
      dir={standardDirection(language)}
    >
      <nav ref={navRef} className="shell-tabs__nav" aria-label={label}>
        <ul ref={listRef} className="shell-tabs__list">
          {shown.map((tab) => {
            const current = tab.key === active;
            const Icon = tab.icon;
            return (
              <li key={tab.key} className="shell-tabs__slot">
                <a
                  className={`shell-tabs__tab${current ? ' shell-tabs__tab--current' : ''}`}
                  href={tab.href}
                  aria-current={current ? 'page' : undefined}
                  onClick={follow(tab.href, go)}
                >
                  {Icon && !narrow && <Icon size={20} className="shell-tabs__icon" aria-hidden="true" />}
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
      {tools && <div className="shell-tabs__tools">{tools}</div>}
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
                    onClick={follow(tab.href, go)}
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
 * A workspace's section bar, then the open section's title when the section does not draw its own, then the section.
 * The workspace's breadcrumb is the shell's (Header.tsx), so there is one `h1` and no second top bar (F2, B2.4).
 */
export function WorkspaceFrame({ label, tabs, active, tools, title = 'shown', children }: {
  label: string;
  tabs: readonly WorkspaceTab[];
  active: string | undefined;
  tools?: ReactNode;
  title?: SectionTitle;
  children: ReactNode;
}) {
  const narrow = useNarrowScreen();
  const open = tabs.find((tab) => tab.key === active);
  // `shell-frame` scopes the standard title size to the workspaces on this frame (SH-1), not to Procurement's.
  return (
    <div className="shell-frame">
      <WorkspaceSectionBar label={label} tabs={tabs} active={active} tools={tools} />
      {open && title === 'shown' && <PageTop title={open.label} phone={narrow} />}
      {open && title === 'hidden' && <h1 className="standard-visually-hidden">{open.label}</h1>}
      <FrameTitle.Provider value={Boolean(open) && title === 'shown'}>{children}</FrameTitle.Provider>
    </div>
  );
}
