import type { ReactNode } from 'react';
import { IconButton } from './Button';
import { navigateOnClick, warnOnce } from './frameLinks';
import { backIcon } from './icons';
import { standardDirection, useStandardLanguage } from './language';
import type { Navigate } from './useBackWithState';
import './tokens.css';
import './Frame.css';

export interface TopBarBack {
  /** The previous page's name ("العملاء"). */
  label: string;
  /** A link back; leave out and pass onClick to use useBackWithState's back(). */
  href?: string;
  onClick?: () => void;
}

export interface TopBarAction {
  key: string;
  label: string;
  icon: ReactNode;
  onClick: () => void;
  opensDialog?: boolean;
}

export interface PhoneTopBarProps {
  back?: TopBarBack;
  /** At most two icon actions, on the left in Arabic (F3). */
  actions?: TopBarAction[];
  /** Shown on the right when there is no back link (a section's own page): the product's logo. */
  brand?: ReactNode;
  onNavigate?: Navigate;
}

const TEXT = {
  ar: { back: (name: string) => `رجوع إلى ${name}`, label: 'أعلى الصفحة' },
  en: { back: (name: string) => `Back to ${name}`, label: 'Page top' },
} as const;

/** F3: the phone top bar, 56 px, back on the right with → and the previous page's name, up to two icon actions. */
export function PhoneTopBar({ back, actions = [], brand, onNavigate }: PhoneTopBarProps) {
  const language = useStandardLanguage();
  const direction = standardDirection(language);
  const text = TEXT[language];
  const Arrow = backIcon(direction);
  warnOnce(actions.length > 2, 'PhoneTopBar: at most two icon actions (F3); the rest are not shown.');
  const content = back && (
    <>
      <Arrow className="standard-phone-top__arrow" />
      <span>{back.label}</span>
    </>
  );
  return (
    <header className="standard-phone-top" dir={direction} aria-label={text.label}>
      {!back && brand && <div className="standard-phone-top__brand">{brand}</div>}
      {back && (back.href
        ? (
          <a
            className="standard-phone-top__back"
            href={back.href}
            aria-label={text.back(back.label)}
            onClick={(event) => {
              if (back.onClick) {
                event.preventDefault();
                back.onClick();
                return;
              }
              navigateOnClick(back.href!, onNavigate)(event);
            }}
          >
            {content}
          </a>
        )
        : (
          <button type="button" className="standard-phone-top__back" aria-label={text.back(back.label)} onClick={back.onClick}>
            {content}
          </button>
        ))}
      <div className="standard-phone-top__actions">
        {actions.slice(0, 2).map((action) => (
          <IconButton
            key={action.key}
            label={action.label}
            icon={action.icon}
            aria-haspopup={action.opensDialog ? 'dialog' : undefined}
            onClick={action.onClick}
          />
        ))}
      </div>
    </header>
  );
}
