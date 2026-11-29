import { useState, type MouseEvent, type ReactNode } from 'react';
import { currentLinkKey, navigateOnClick, type FrameLink } from './frameLinks';
import { icons } from './icons';
import { MenuBadge } from './MenuBadge';
import { standardDirection, useStandardLanguage } from './language';
import { Overlay } from './Overlay';
import type { Navigate } from './useBackWithState';
import './tokens.css';
import './Frame.css';

export interface PhoneMenuProps {
  /** Every workspace the person may open; past the fifth slot they move into «المزيد» (F4). */
  items: FrameLink[];
  /**
   * Workspaces shown only in the «المزيد» sheet, after the bar's own overflow: the side menu's workspaces a custom
   * phone menu leaves out, so none of them becomes unreachable on a phone.
   */
  moreItems?: FrameLink[];
  /** The current workspace; leave out and pass `currentPath` to follow the route through each item's `match`. */
  currentKey?: string;
  currentPath?: string;
  /** Entries for the «المزيد» sheet after the workspaces: Settings, Logs, the builder. */
  menuFooter?: FrameLink[];
  /** The account section of the «المزيد» sheet: language, profile, logout. */
  account?: ReactNode;
  label?: string;
  onNavigate?: Navigate;
}

const TEXT = {
  ar: { label: 'القائمة', more: 'المزيد', workspaces: 'مساحات العمل', tools: 'الإعدادات والأدوات', account: 'الحساب' },
  en: { label: 'Menu', more: 'More', workspaces: 'Workspaces', tools: 'Settings and tools', account: 'Account' },
} as const;

/** The bar has five slots (F4). */
const SLOTS = 5;

function SheetList({ items, current, label, onPick }: { items: FrameLink[]; current?: string; label: string; onPick: (href: string) => (event: MouseEvent<HTMLAnchorElement>) => void }) {
  return (
    <nav aria-label={label}>
      <ul className="standard-phone-more__list">
        {items.map(({ key, label: itemLabel, href, icon: Icon, badge }) => (
          <li key={key}>
            <a
              className={`standard-phone-more__item${key === current ? ' standard-phone-more__item--current' : ''}`}
              href={href}
              aria-current={key === current ? 'page' : undefined}
              onClick={onPick(href)}
            >
              {Icon && <Icon className="standard-phone-more__icon" />}
              <span>{itemLabel}</span>
              {badge && <MenuBadge badge={badge} />}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * F4: the phone bottom bar of at most five slots with the current one marked. When there are more workspaces than
 * fit, or tools or an account section to reach, the fifth slot is «المزيد», which opens a sheet with the rest.
 */
export function PhoneMenu({ items, moreItems = [], currentKey, currentPath, menuFooter = [], account, label, onNavigate }: PhoneMenuProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const [moreOpen, setMoreOpen] = useState(false);
  const needsMore = items.length > SLOTS || moreItems.length > 0 || menuFooter.length > 0 || Boolean(account);
  const shown = needsMore ? items.slice(0, SLOTS - 1) : items;
  const rest = [...items.slice(shown.length), ...moreItems];
  const current = currentLinkKey([...items, ...moreItems, ...menuFooter], currentKey, currentPath);
  const currentInMore = Boolean(current) && !shown.some((item) => item.key === current);

  const pick = (href: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    setMoreOpen(false);
    navigateOnClick(href, onNavigate)(event);
  };

  return (
    <nav className="standard-phone-menu" dir={standardDirection(language)} aria-label={label ?? text.label}>
      <ul className="standard-phone-menu__list">
        {shown.map(({ key, label: itemLabel, phoneLabel, href, icon: Icon, badge }) => {
          const isCurrent = key === current;
          return (
            <li key={key}>
              <a
                className={`standard-phone-menu__item${isCurrent ? ' standard-phone-menu__item--current' : ''}`}
                href={href}
                aria-current={isCurrent ? 'page' : undefined}
                onClick={navigateOnClick(href, onNavigate)}
              >
                <span className="standard-phone-menu__icon">{Icon && <Icon />}{badge && <span className="standard-menu-badge" aria-hidden="true">{badge.text}</span>}</span>
                <span className="standard-phone-menu__label">{phoneLabel ?? itemLabel}</span>
                {/* Read after the label, as in the side menu. */}
                {badge && <span className="sr-only">{badge.label}</span>}
              </a>
            </li>
          );
        })}
        {needsMore && (
          <li>
            <button
              type="button"
              className={`standard-phone-menu__item${currentInMore ? ' standard-phone-menu__item--current' : ''}`}
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
              aria-current={currentInMore ? 'page' : undefined}
              onClick={() => setMoreOpen(true)}
            >
              <span className="standard-phone-menu__icon"><icons.more /></span>
              <span className="standard-phone-menu__label">{text.more}</span>
            </button>
          </li>
        )}
      </ul>
      {needsMore && (
        <Overlay open={moreOpen} onClose={() => setMoreOpen(false)} title={text.more} phonePresentation="sheet">
          <div className="standard-phone-more" dir={standardDirection(language)}>
            {rest.length > 0 && <SheetList items={rest} current={current} label={text.workspaces} onPick={pick} />}
            {menuFooter.length > 0 && <SheetList items={menuFooter} current={current} label={text.tools} onPick={pick} />}
            {account && (
              <section className="standard-phone-more__account" aria-label={text.account}>
                {account}
              </section>
            )}
          </div>
        </Overlay>
      )}
    </nav>
  );
}
