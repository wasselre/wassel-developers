import type { MouseEvent } from 'react';
import { icons, type StandardIcon } from './icons';
import { standardDirection, useStandardLanguage } from './language';
import './tokens.css';
import './Frame.css';

export type ContactAction =
  | { href: string; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void; opensDialog?: never }
  | { onClick: () => void; href?: never; opensDialog?: boolean };

export interface RecordContactBarProps {
  /** A tel: link, so the phone dials directly. */
  call: ContactAction;
  whatsapp: ContactAction;
  appointment: ContactAction;
  activity: ContactAction;
  file: ContactAction;
  /** 'bar' replaces the phone menu on a record page; 'column' sits in the computer side column (L2.4). */
  placement?: 'bar' | 'column';
}

const TEXT = {
  ar: { label: 'تواصل سريع', call: 'اتصال', whatsapp: 'واتساب', appointment: 'موعد', activity: 'النشاط', file: 'الملف' },
  en: { label: 'Quick contact', call: 'Call', whatsapp: 'WhatsApp', appointment: 'Appointment', activity: 'Activity', file: 'File' },
} as const;

const ORDER: Array<{ key: 'call' | 'whatsapp' | 'appointment' | 'activity' | 'file'; icon: StandardIcon }> = [
  { key: 'call', icon: icons.phone },
  { key: 'whatsapp', icon: icons.whatsapp },
  { key: 'appointment', icon: icons.appointment },
  { key: 'activity', icon: icons.activity },
  { key: 'file', icon: icons.folder },
];

/** L2.4 / F4: اتصال، واتساب، موعد، النشاط، الملف, in the phone bottom bar or the computer side column. */
export function RecordContactBar({ placement = 'bar', ...actions }: RecordContactBarProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  return (
    <nav className={`standard-contact-bar standard-contact-bar--${placement}`} dir={standardDirection(language)} aria-label={text.label}>
      <ul className="standard-contact-bar__list">
        {ORDER.map(({ key, icon: Icon }) => {
          const action = actions[key];
          const content = (
            <>
              <Icon className="standard-contact-bar__icon" />
              <span className="standard-contact-bar__label">{text[key]}</span>
            </>
          );
          return (
            <li key={key}>
              {action.href !== undefined
                ? <a className="standard-contact-bar__item" href={action.href} onClick={action.onClick}>{content}</a>
                : (
                  <button
                    type="button"
                    className="standard-contact-bar__item"
                    aria-haspopup={action.opensDialog ? 'dialog' : undefined}
                    onClick={() => action.onClick()}
                  >
                    {content}
                  </button>
                )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
