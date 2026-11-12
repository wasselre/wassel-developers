import type { ReactNode } from 'react';
import { navigateOnClick, type FrameLink } from './frameLinks';
import { standardDirection, useStandardLanguage } from './language';
import type { Navigate } from './useBackWithState';
import './tokens.css';
import './Frame.css';

export interface SideMenuProps {
  items: FrameLink[];
  currentKey: string;
  /** The logo slot at the top; the Wassel word mark by default. */
  logo?: ReactNode;
  /** The menu's name for screen readers. */
  label?: string;
  onNavigate?: Navigate;
}

const TEXT = {
  ar: { label: 'مساحات العمل', logo: 'وصل' },
  en: { label: 'Workspaces', logo: 'Wassel' },
} as const;

/** F1: the computer side menu on the right, white, 240 px, the workspaces with icons and the current one in sand. */
export function SideMenu({ items, currentKey, logo, label, onNavigate }: SideMenuProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  return (
    <aside className="standard-side-menu" dir={standardDirection(language)}>
      <div className="standard-side-menu__logo">{logo ?? <span className="standard-side-menu__word">{text.logo}</span>}</div>
      <nav aria-label={label ?? text.label}>
        <ul className="standard-side-menu__list">
          {items.map(({ key, label: itemLabel, href, icon: Icon }) => {
            const current = key === currentKey;
            return (
              <li key={key}>
                <a
                  className={`standard-side-menu__item${current ? ' standard-side-menu__item--current' : ''}`}
                  href={href}
                  aria-current={current ? 'page' : undefined}
                  onClick={navigateOnClick(href, onNavigate)}
                >
                  {Icon && <Icon className="standard-side-menu__icon" />}
                  <span>{itemLabel}</span>
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
  );
}
