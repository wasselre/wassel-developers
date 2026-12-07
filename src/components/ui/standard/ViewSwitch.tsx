import { useRef, type KeyboardEvent } from 'react';
import { Num } from './Num';
import { standardDirection, useStandardLanguage } from './language';
import './tokens.css';
import './ViewSwitch.css';

/**
 * P13.S1.6 (owner approved 7 Dec 2026): a page's own two or three views («المباني | كل الوحدات», «نظرة عامة | المسند
 * إليك») are a compact switch in the header row, never a row of their own. It is a tab list: the page draws the view
 * below it in an element with role="tabpanel", id `panelId` and aria-labelledby `viewSwitchTabId(id, value)`.
 */
export interface ViewSwitchItem {
  key: string;
  label: string;
  /** Leave out when not known; never a false zero. */
  count?: number | string;
}

export interface ViewSwitchProps {
  /** Names the switch for screen readers («عرض الأملاك»). */
  label: string;
  items: ViewSwitchItem[];
  value: string;
  onChange: (key: string) => void;
  /** A stable id for the switch; each tab's id is viewSwitchTabId(id, key). */
  id: string;
  /** The id of the element that shows the chosen view (role="tabpanel"). */
  panelId: string;
  className?: string;
}

/** The id of a view's tab, for the panel's aria-labelledby. */
export function viewSwitchTabId(id: string, key: string) {
  return `${id}-tab-${key}`;
}

/** The tab a key moves to: the next one is to the left in Arabic and to the right in English; Home and End jump. */
export function viewSwitchKeyTarget(key: string, index: number, count: number, rtl: boolean): number | null {
  if (count <= 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  const next = rtl ? 'ArrowLeft' : 'ArrowRight';
  const previous = rtl ? 'ArrowRight' : 'ArrowLeft';
  if (key === next || key === 'ArrowDown') return (index + 1) % count;
  if (key === previous || key === 'ArrowUp') return (index - 1 + count) % count;
  return null;
}

export function ViewSwitch({ label, items, value, onChange, id, panelId, className = '' }: ViewSwitchProps) {
  const language = useStandardLanguage();
  const direction = standardDirection(language);
  const buttons = useRef<Record<string, HTMLButtonElement | null>>({});
  if (items.length === 0) return null;
  const chosen = items.some((item) => item.key === value) ? value : items[0]!.key;

  const keydown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = viewSwitchKeyTarget(event.key, index, items.length, direction === 'rtl');
    if (target === null) return;
    event.preventDefault();
    const item = items[target]!;
    onChange(item.key);
    buttons.current[item.key]?.focus();
  };

  return (
    <div className={`standard-view-switch ${className}`.trim()} role="tablist" aria-label={label} dir={direction}>
      {items.map((item, index) => (
        <button
          key={item.key}
          ref={(element) => { buttons.current[item.key] = element; }}
          id={viewSwitchTabId(id, item.key)}
          type="button"
          role="tab"
          aria-selected={item.key === chosen}
          aria-controls={panelId}
          tabIndex={item.key === chosen ? 0 : -1}
          className="standard-view-switch__view"
          onClick={() => onChange(item.key)}
          onKeyDown={(event) => keydown(event, index)}
        >
          <span>{item.label}</span>
          {item.count !== undefined && <Num className="standard-view-switch__count">{item.count}</Num>}
        </button>
      ))}
    </div>
  );
}
