import type { ReactNode } from 'react';
import { currentLinkKey, navigateOnClick, type FrameLink } from './frameLinks';
import { MenuBadge } from './MenuBadge';
import { standardDirection, useStandardLanguage } from './language';
import type { Navigate } from './useBackWithState';
import './tokens.css';
import './Frame.css';
import './SideMenuFold.css';

export interface SideMenuProps {
  items: FrameLink[];
  /** The current workspace; leave out and pass `currentPath` to follow the route through each item's `match`. */
  currentKey?: string;
  currentPath?: string;
  /** The logo slot at the top; the Wassel word mark by default. */
  logo?: ReactNode;
  /** Entries at the bottom of the menu: Settings, Logs, the builder (filtered by the caller's permissions). */
  menuFooter?: FrameLink[];
  /** The account section at the very bottom: language, profile, logout. */
  account?: ReactNode;
  /** The menu's name for screen readers. */
  label?: string;
  onNavigate?: Navigate;
  /**
   * Opt-in: a button beside the logo folds the menu to a narrow strip of icons and opens it again. The caller keeps
   * the state (and remembers it); without `onToggleFolded` the menu cannot fold.
   */
  folded?: boolean;
  onToggleFolded?: () => void;
  /** The logo slot while folded (a small symbol). */
  foldedLogo?: ReactNode;
}

const TEXT = {
  ar: { label: 'مساحات العمل', footer: 'الإعدادات والأدوات', logo: 'وصل', fold: 'إخفاء القائمة', unfold: 'إظهار القائمة' },
  en: { label: 'Workspaces', footer: 'Settings and tools', logo: 'Wassel', fold: 'Hide the menu', unfold: 'Show the menu' },
} as const;

function MenuList({ items, current, onNavigate, folded }: { items: FrameLink[]; current?: string; onNavigate?: Navigate; folded?: boolean }) {
  return (
    <ul className="standard-side-menu__list">
      {items.map(({ key, label, href, icon: Icon, badge }) => {
        const isCurrent = key === current;
        return (
          <li key={key}>
            <a
              className={`standard-side-menu__item${isCurrent ? ' standard-side-menu__item--current' : ''}`}
              href={href}
              aria-current={isCurrent ? 'page' : undefined}
              title={folded ? (badge ? `${label} (${badge.label})` : label) : undefined}
              onClick={navigateOnClick(href, onNavigate)}
            >
              {Icon && <Icon className="standard-side-menu__icon" />}
              <span className={folded ? 'sr-only' : undefined}>{label}</span>
              {badge && (folded ? <span className="standard-side-menu__dot" aria-hidden="true" /> : <MenuBadge badge={badge} />)}
              {badge && folded && <span className="sr-only">{badge.label}</span>}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * F1: the computer side menu on the right, white, 240 px, the workspaces with icons and the current one in sand.
 * Settings and tools sit at its foot, then the account section, so no second top bar is needed (F2).
 */
export function SideMenu({ items, currentKey, currentPath, logo, menuFooter, account, label, onNavigate, folded = false, onToggleFolded, foldedLogo }: SideMenuProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const current = currentLinkKey([...items, ...(menuFooter ?? [])], currentKey, currentPath);
  return (
    <aside className={`standard-side-menu${onToggleFolded && folded ? ' standard-side-menu--folded' : ''}`} dir={standardDirection(language)}>
      <div className="standard-side-menu__logo">
        {onToggleFolded && folded ? foldedLogo : (logo ?? <span className="standard-side-menu__word">{text.logo}</span>)}
        {onToggleFolded && (
          <button type="button" className="standard-side-menu__fold" onClick={onToggleFolded} aria-expanded={!folded}
            aria-label={folded ? text.unfold : text.fold} title={folded ? text.unfold : text.fold}>
            <FoldIcon folded={folded} rtl={language === 'ar'} />
          </button>
        )}
      </div>
      <nav className="standard-side-menu__main" aria-label={label ?? text.label}>
        <MenuList items={items} current={current} onNavigate={onNavigate} folded={onToggleFolded ? folded : false} />
      </nav>
      {(menuFooter?.length || account) && (
        <div className="standard-side-menu__foot">
          {menuFooter && menuFooter.length > 0 && (
            <nav aria-label={text.footer}>
              <MenuList items={menuFooter} current={current} onNavigate={onNavigate} folded={onToggleFolded ? folded : false} />
            </nav>
          )}
          {account && <div className="standard-side-menu__account">{account}</div>}
        </div>
      )}
    </aside>
  );
}

/** A chevron toward the screen edge the menu sits on (fold) or away from it (unfold). */
function FoldIcon({ folded, rtl }: { folded: boolean; rtl: boolean }) {
  // The menu is on the right in Arabic: folding points right, toward its edge.
  const pointsRight = rtl !== folded;
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={pointsRight ? 'm9 18 6-6-6-6' : 'm15 18-6-6 6-6'} />
    </svg>
  );
}
