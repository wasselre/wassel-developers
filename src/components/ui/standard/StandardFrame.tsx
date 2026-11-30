import { useLayoutEffect, type CSSProperties, type ReactNode } from 'react';
import type { FrameLink } from './frameLinks';
import { standardDirection, useStandardLanguage } from './language';
import { PageTop, type PageTopProps } from './PageTop';
import { PhoneMenu } from './PhoneMenu';
import { PhoneTopBar, type PhoneTopBarProps } from './PhoneTopBar';
import { RecordContactBar, type RecordContactBarProps } from './RecordContactBar';
import { useNarrowScreen } from './responsive';
import { SideMenu } from './SideMenu';
import type { Navigate } from './useBackWithState';
import './tokens.css';
import './Frame.css';

export interface StandardFrameProps {
  /** The workspaces the person may open (filtered by the caller's permissions): all of them in the side menu. */
  menu: FrameLink[];
  /** The current workspace; leave out and pass `currentPath` to follow the route through each item's `match`. */
  currentKey?: string;
  /** The route's path ("/sales/clients/42"), matched against each item's `match`. */
  currentPath?: string;
  /**
   * The phone bottom menu; the workspaces by default. Past the fifth slot, and for the tools and account below, the
   * fifth slot becomes «المزيد» with a sheet of the rest (F4). Any workspace of `menu` this list leaves out (by key)
   * is always added to the «المزيد» sheet, so a custom phone menu never hides a workspace.
   */
  phoneMenu?: FrameLink[];
  phoneCurrentKey?: string;
  /** Settings, Logs, the builder: the side menu's foot on a computer, the «المزيد» sheet on a phone. */
  menuFooter?: FrameLink[];
  /** The account section (language, profile, logout): the side menu's foot, or the «المزيد» sheet on a phone. */
  account?: ReactNode;
  /**
   * 'none' hides the menus and bars for a full-screen page (an open WhatsApp conversation); the page draws its own
   * way out. 'full' by default.
   */
  chrome?: 'full' | 'none';
  logo?: ReactNode;
  /** Opt-in folding side menu on a computer (see SideMenu): the state, the toggle and the small logo shown folded. */
  menuFolded?: boolean;
  onToggleMenuFolded?: () => void;
  foldedLogo?: ReactNode;
  /** The page top: breadcrumb, title and the title row's main button. On a phone the button moves to the bottom. */
  top?: PageTopProps;
  /** False when the page draws its own phone heading (a record page's identity block, L2.1). */
  phoneTitle?: boolean;
  phoneTop?: PhoneTopBarProps;
  /** A record page's contact bar; on a phone it replaces the bottom menu (L2.4, F4). */
  contactBar?: Omit<RecordContactBarProps, 'placement'>;
  onNavigate?: Navigate;
  children: ReactNode;
}

/** Heights the phone bottom keeps clear: the bottom bar and the main button above it (safe area added in CSS). */
const PHONE_BAR = 64;
const PHONE_ACTION = 72;

/**
 * Puts the frame together by width (F1–F4, A3): the side menu and page top on a computer, the top bar and bottom bar
 * on a phone, with the B3.4 padding. The phone bottom is reserved for the bar, the bottom main button and the undo
 * bar, which is lifted above them, so nothing covers the main button.
 */
export function StandardFrame({
  menu,
  currentKey,
  currentPath,
  phoneMenu,
  phoneCurrentKey,
  menuFooter,
  account,
  chrome = 'full',
  logo,
  menuFolded,
  onToggleMenuFolded,
  foldedLogo,
  top,
  phoneTitle = true,
  phoneTop,
  contactBar,
  onNavigate,
  children,
}: StandardFrameProps) {
  const language = useStandardLanguage();
  const narrow = useNarrowScreen();
  const direction = standardDirection(language);
  const bare = chrome === 'none';
  const phoneAction = narrow && !bare ? top?.action : undefined;
  const bottom = narrow && !bare ? PHONE_BAR + (phoneAction ? PHONE_ACTION : 0) : 0;

  useLayoutEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.style.setProperty('--standard-frame-bottom', `${bottom}px`);
    // A list's selection bar takes the bottom main button's place, just above the menu.
    root.style.setProperty('--standard-selection-bottom', `${narrow && !bare ? PHONE_BAR : 0}px`);
    return () => {
      root.style.removeProperty('--standard-frame-bottom');
      root.style.removeProperty('--standard-selection-bottom');
    };
  }, [bottom, narrow, bare]);

  const style = { '--standard-frame-bottom': `${bottom}px` } as CSSProperties;
  const leftover = phoneMenu ? menu.filter((item) => !phoneMenu.some((phoneItem) => phoneItem.key === item.key)) : [];

  if (bare) {
    return (
      <div className={`standard-frame standard-frame--bare standard-frame--${narrow ? 'phone' : 'computer'}`} dir={direction} lang={language} style={style} data-chrome="none">
        <main className="standard-frame__main standard-frame__main--bare">{children}</main>
      </div>
    );
  }

  if (!narrow) {
    return (
      <div className="standard-frame standard-frame--computer" dir={direction} lang={language} style={style}>
        <SideMenu
          items={menu}
          currentKey={currentKey}
          currentPath={currentPath}
          logo={logo}
          folded={menuFolded}
          onToggleFolded={onToggleMenuFolded}
          foldedLogo={foldedLogo}
          menuFooter={menuFooter}
          account={account}
          onNavigate={onNavigate}
        />
        <main className="standard-frame__main">
          {top && <PageTop {...top} onNavigate={top.onNavigate ?? onNavigate} />}
          {children}
        </main>
      </div>
    );
  }

  return (
    <div
      className={`standard-frame standard-frame--phone${phoneAction ? ' standard-frame--with-action' : ''}`}
      dir={direction}
      lang={language}
      style={style}
    >
      <PhoneTopBar {...phoneTop} onNavigate={phoneTop?.onNavigate ?? onNavigate} />
      <main className="standard-frame__main">
        {top && phoneTitle && <PageTop {...top} phone />}
        {children}
      </main>
      <div className="standard-frame__bottom">
        {phoneAction && <div className="standard-frame__phone-action">{phoneAction}</div>}
        {contactBar
          ? <RecordContactBar {...contactBar} placement="bar" />
          : (
            <PhoneMenu
              items={phoneMenu ?? menu}
              moreItems={leftover}
              currentKey={phoneCurrentKey ?? currentKey}
              currentPath={currentPath}
              menuFooter={menuFooter}
              account={account}
              onNavigate={onNavigate}
            />
          )}
      </div>
    </div>
  );
}
