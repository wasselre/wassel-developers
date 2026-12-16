import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { arabicCount, type ArabicNoun } from '@/lib/arabicCount';
import { Num } from './Num';
import { Overlay } from './Overlay';
import { standardDirection, useStandardLanguage } from './language';
import { useNarrowScreen } from './responsive';
import './tokens.css';
import './Tabs.css';

export interface TabItem {
  key: string;
  label: string;
  count?: number;
  /** The count is still being worked out: a quiet empty pill keeps the tab's width, so nothing jumps when it lands. */
  countPending?: boolean;
  /** How many of them need the person (unread chats): a small late-coloured figure after the count, on a phone too. */
  alert?: number;
  /** Its words for screen readers («3 غير مقروءة»). */
  alertLabel?: (count: number) => string;
  content: ReactNode;
  disabled?: boolean;
}

/** «قسم» with its number agreement: «قسم واحد», «قسمان», «3 أقسام», «11 قسماً» (RV-D2). */
const SECTIONS: ArabicNoun = { one: 'قسم واحد', two: 'قسمان', few: 'أقسام', many: 'قسماً', other: 'قسم' };

/** The More button's name for screen readers: how many sections it holds, in the right number form. */
export function moreLabel(language: string, count: number): string {
  return language === 'ar' ? `المزيد: ${arabicCount(count, SECTIONS)}` : `More: ${count} ${count === 1 ? 'section' : 'sections'}`;
}

export interface TabsProps {
  label: string;
  items: TabItem[];
  selectedKey: string;
  onChange: (key: string) => void;
  urlKey?: string;
}

export function Tabs({ label, items, selectedKey, onChange, urlKey }: TabsProps) {
  const language = useStandardLanguage();
  const narrow = useNarrowScreen();
  const id = useId();
  const [moreOpen, setMoreOpen] = useState(false);
  const buttons = useRef<Record<string, HTMLButtonElement | null>>({});
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const keys = items.map((item) => item.key).join('\u0000');
  const pendingUrlSelection = useRef<string | null>(null);
  const selected = items.find((item) => item.key === selectedKey) ?? items[0];
  const selectedValue = selected?.key ?? '';
  // P6.1: up to three segments plus المزيد; retain only the selected segment if two labels do not fit.
  const [fit, setFit] = useState(3);
  // A measuring pass: retrying while three tabs already show must still render, or a narrower bar is never measured
  // and a tab stays hidden under «المزيد» (BW-POL-1, RV-POL-2).
  const [, setFitPass] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const shownCount = Math.min(fit, 3);
  const leading = items.slice(0, shownCount);
  const visible = !narrow || items.length <= shownCount
    ? items
    : leading.some((item) => item.key === selectedValue)
      ? leading
      : [...items.slice(0, shownCount - 1), ...items.filter((item) => item.key === selectedValue)];
  const remaining = narrow ? items.filter((item) => !visible.includes(item)) : [];

  useLayoutEffect(() => {
    const element = list.current;
    if (!narrow || !element) return;
    if (fit > 1 && element.scrollWidth > element.clientWidth + 1) setFit(fit - 1);
  });
  // Fit only steps down, so it starts again whenever the room could have changed: the window or the tabs' own width
  // changes (wider or narrower), or the fonts arrive. Otherwise a measure taken too early left one section alone in
  // «المزيد» though it fits (RV-D2), and a bar that narrowed again kept a tab it no longer had room for.
  useEffect(() => {
    if (!narrow || typeof window === 'undefined') return;
    const retry = () => {
      setFit(3);
      setFitPass((pass) => pass + 1);
    };
    window.addEventListener('resize', retry);
    let width = root.current?.getBoundingClientRect().width ?? 0;
    const observer = typeof ResizeObserver === 'undefined' || !root.current ? null : new ResizeObserver(([entry]) => {
      const next = entry?.contentRect.width ?? 0;
      if (Math.abs(next - width) < 1) return;
      width = next;
      retry();
    });
    if (observer && root.current) observer.observe(root.current);
    let live = true;
    if (typeof document !== 'undefined') void document.fonts?.ready.then(() => { if (live) retry(); });
    return () => {
      live = false;
      window.removeEventListener('resize', retry);
      observer?.disconnect();
    };
  }, [narrow]);
  const tabId = (key: string) => `${id}-${key}-tab`;
  const panelId = `${id}-panel`;

  useEffect(() => {
    if (!urlKey || typeof window === 'undefined') return;
    const restore = () => {
      const key = new URLSearchParams(window.location.search).get(urlKey);
      if (!key || !items.some((item) => item.key === key && !item.disabled)) return;
      if (key !== selectedValue) {
        pendingUrlSelection.current = key;
        onChangeRef.current(key);
      }
    };
    restore();
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [keys, urlKey]);

  useEffect(() => {
    if (!urlKey || typeof window === 'undefined' || !selectedValue) return;
    if (pendingUrlSelection.current) {
      if (pendingUrlSelection.current === selectedValue) pendingUrlSelection.current = null;
      else return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set(urlKey, selectedValue);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [selectedValue, urlKey]);

  const keydown = (event: KeyboardEvent<HTMLButtonElement>, shown: TabItem[], index: number) => {
    let next = index;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = shown.length - 1;
    // The next item is to the left in Arabic and to the right in English (R1-06).
    else if (event.key === (language === 'ar' ? 'ArrowLeft' : 'ArrowRight') || event.key === 'ArrowDown') next = index + 1;
    else if (event.key === (language === 'ar' ? 'ArrowRight' : 'ArrowLeft') || event.key === 'ArrowUp') next = index - 1;
    else return;
    event.preventDefault();
    const step = next < index ? -1 : 1;
    while (next >= 0 && next < shown.length) {
      const item = shown[next]!;
      if (!item.disabled) {
        onChange(item.key);
        buttons.current[item.key]?.focus();
        return;
      }
      next += step;
    }
  };

  const renderTab = (item: TabItem, shown: TabItem[], inSheet = false) => {
    const index = shown.indexOf(item);
    return (
      <button
        key={item.key}
        ref={(element) => { buttons.current[item.key] = element; }}
        id={tabId(item.key)}
        type="button"
        role="tab"
        aria-selected={selectedValue === item.key}
        aria-controls={panelId}
        disabled={item.disabled}
        tabIndex={selectedValue === item.key ? 0 : -1}
        className={inSheet ? 'standard-tabs__sheet-tab' : 'standard-tabs__tab'}
        onKeyDown={(event) => keydown(event, shown, index)}
        onClick={() => {
          onChange(item.key);
          if (inSheet) setMoreOpen(false);
        }}
      >
        <span>{item.label}</span>
        {item.count !== undefined && (!narrow || inSheet) && <Num className="standard-tabs__count">{item.count}</Num>}
        {item.count === undefined && item.countPending && (!narrow || inSheet) && <span className="standard-tabs__count standard-tabs__count--pending" aria-hidden="true" />}
        {!!item.alert && item.count !== undefined && (!narrow || inSheet) && <span className="standard-tabs__alert"><span aria-hidden="true"><Num>{item.alert}</Num></span>{item.alertLabel && <span className="standard-visually-hidden">{item.alertLabel(item.alert)}</span>}</span>}
      </button>
    );
  };

  return (
    <div ref={root} className={`standard-tabs${narrow ? ' standard-tabs--phone' : ' standard-tabs--computer'}`} dir={standardDirection(language)}>
      <div className="standard-tabs__control">
        <div ref={list} className="standard-tabs__list" role="tablist" aria-label={label}>
          {visible.map((item) => renderTab(item, visible))}
        </div>
        {remaining.length > 0 && (
          <button
            type="button"
            className="standard-tabs__more"
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            aria-label={moreLabel(language, remaining.length)}
            onClick={() => setMoreOpen(true)}
          >
            <MoreHorizontal aria-hidden="true" />
            <span>{language === 'ar' ? 'المزيد' : 'More'}</span>
          </button>
        )}
      </div>
      {selected && (
        <div id={panelId} className="standard-tabs__panel" role="tabpanel" aria-labelledby={tabId(selected.key)} tabIndex={0}>
          {selected.content}
        </div>
      )}
      <Overlay open={moreOpen} onClose={() => setMoreOpen(false)} title={language === 'ar' ? 'المزيد من الأقسام' : 'More sections'}>
        <div className="standard-tabs__sheet-list" role="tablist" aria-label={label}>
          {remaining.map((item) => renderTab(item, remaining, true))}
        </div>
      </Overlay>
    </div>
  );
}
