import type { ReactNode } from 'react';
import { currentLinkKey, navigateOnClick, type FrameLink } from './frameLinks';
import { MenuBadge } from './MenuBadge';
import { standardDirection, useStandardLanguage } from './language';
import type { Navigate } from './useBackWithState';
import './tokens.css';
import './Frame.css';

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
}

const TEXT = {
  ar: { label: 'مساحات العمل', footer: 'الإعدادات والأدوات', logo: 'وصل' },
  en: { label: 'Workspaces', footer: 'Settings and tools', logo: 'Wassel' },
} as const;

function MenuList({ items, current, onNavigate }: { items: FrameLink[]; current?: string; onNavigate?: Navigate }) {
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
              onClick={navigateOnClick(href, onNavigate)}
            >
              {Icon && <Icon className="standard-side-menu__icon" />}
              <span>{label}</span>
              {badge && <MenuBadge badge={badge} />}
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
export function SideMenu({ items, currentKey, currentPath, logo, menuFooter, account, label, onNavigate }: SideMenuProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const current = currentLinkKey([...items, ...(menuFooter ?? [])], currentKey, currentPath);
  return (
    <aside className="standard-side-menu" dir={standardDirection(language)}>
      <div className="standard-side-menu__logo">{logo ?? <span className="standard-side-menu__word">{text.logo}</span>}</div>
      <nav className="standard-side-menu__main" aria-label={label ?? text.label}>
        <MenuList items={items} current={current} onNavigate={onNavigate} />
      </nav>
      {(menuFooter?.length || account) && (
        <div className="standard-side-menu__foot">
          {menuFooter && menuFooter.length > 0 && (
            <nav aria-label={text.footer}>
              <MenuList items={menuFooter} current={current} onNavigate={onNavigate} />
            </nav>
          )}
          {account && <div className="standard-side-menu__account">{account}</div>}
        </div>
      )}
    </aside>
  );
}
