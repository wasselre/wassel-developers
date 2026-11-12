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
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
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

const TEXT = {
  ar: { more: 'المزيد', moreSections: 'المزيد من الأقسام', moreCount: (n: number) => `المزيد: ${n} أقسام` },
  en: { more: 'More', moreSections: 'More sections', moreCount: (n: number) => `More: ${n} sections` },
} as const;

/** P6.1: three sections plus «المزيد» at most. */
const PHONE_SLOTS = 3;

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
  const [fitState, setFitState] = useState({ key: '', fit: PHONE_SLOTS });
  const listRef = useRef<HTMLUListElement>(null);

  // The shell's breadcrumb and the phone back control name sections from here.
  const names = tabs.map((tab) => `${tab.href}\u0000${tab.label}`).join('\u0001');
  useLayoutEffect(() => {
    registerSectionNames(language, Object.fromEntries(tabs.map((tab) => [tab.href, tab.label])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, names]);

  // On a phone, show three, or fewer when three do not fit; try three again when the width, the tabs, the open one
  // or the language change.
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? 0 : window.innerWidth));
  const fitFor = [narrow, width, language, active, tabs.map((tab) => tab.key).join(',')].join('|');
  const fit = fitState.key === fitFor ? fitState.fit : PHONE_SLOTS;
  useEffect(() => {
    if (!narrow || typeof window === 'undefined') return;
    const retry = () => setWidth(window.innerWidth);
    window.addEventListener('resize', retry);
    return () => window.removeEventListener('resize', retry);
  }, [narrow]);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!narrow || !list) return;
    if (fit > 1 && list.scrollWidth > list.clientWidth + 1) setFitState({ key: fitFor, fit: fit - 1 });
  });

  const slots = Math.min(fit, PHONE_SLOTS);
  const needsMore = narrow && tabs.length > slots;
  const leading = tabs.slice(0, slots);
  const shown = !needsMore
    ? tabs
    : leading.some((tab) => tab.key === active)
      ? leading
      : [...tabs.slice(0, slots - 1), ...tabs.filter((tab) => tab.key === active)];
  const rest = needsMore ? tabs.filter((tab) => !shown.includes(tab)) : [];

  const go = (href: string) => {
    setMoreOpen(false);
    navigate(href);
  };

  return (
    <div className={`shell-tabs ${narrow ? 'shell-tabs--phone' : 'shell-tabs--computer'}`} dir={standardDirection(language)}>
      <nav className="shell-tabs__nav" aria-label={label}>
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
            type="button"
            className="shell-tabs__more"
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
      {needsMore && (
        <Overlay open={moreOpen} onClose={() => setMoreOpen(false)} title={text.moreSections} phonePresentation="sheet">
          <ul className="shell-tabs__sheet" dir={standardDirection(language)} aria-label={label}>
            {rest.map((tab) => {
              const Icon = tab.icon;
              return (
                <li key={tab.key}>
                  <a className="shell-tabs__sheet-item" href={tab.href} onClick={follow(tab.href, go)}>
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
  return (
    <>
      <WorkspaceSectionBar label={label} tabs={tabs} active={active} tools={tools} />
      {open && title === 'shown' && <PageTop title={open.label} phone={narrow} />}
      {open && title === 'hidden' && <h1 className="standard-visually-hidden">{open.label}</h1>}
      {children}
    </>
  );
}
