import { navigateOnClick, warnOnce, type FrameLink } from './frameLinks';
import { standardDirection, useStandardLanguage } from './language';
import type { Navigate } from './useBackWithState';
import './tokens.css';
import './Frame.css';

export interface PhoneMenuProps {
  /** At most five workspaces (F4). */
  items: FrameLink[];
  currentKey: string;
  label?: string;
  onNavigate?: Navigate;
}

const TEXT = { ar: { label: 'القائمة' }, en: { label: 'Menu' } } as const;

/** F4: the phone bottom bar of at most five items with the current one marked. */
export function PhoneMenu({ items, currentKey, label, onNavigate }: PhoneMenuProps) {
  const language = useStandardLanguage();
  warnOnce(items.length > 5, 'PhoneMenu: at most five items (F4); the rest are not shown.');
  return (
    <nav className="standard-phone-menu" dir={standardDirection(language)} aria-label={label ?? TEXT[language].label}>
      <ul className="standard-phone-menu__list">
        {items.slice(0, 5).map(({ key, label: itemLabel, href, icon: Icon }) => {
          const current = key === currentKey;
          return (
            <li key={key}>
              <a
                className={`standard-phone-menu__item${current ? ' standard-phone-menu__item--current' : ''}`}
                href={href}
                aria-current={current ? 'page' : undefined}
                onClick={navigateOnClick(href, onNavigate)}
              >
                <span className="standard-phone-menu__icon">{Icon && <Icon />}</span>
                <span className="standard-phone-menu__label">{itemLabel}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
