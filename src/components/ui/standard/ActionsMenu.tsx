import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, MoreHorizontal } from 'lucide-react';
import { Button } from './Button';
import { standardDirection, useStandardLanguage } from './language';
import { Overlay } from './Overlay';
import './tokens.css';
import './ActionsMenu.css';

/**
 * One action in the menu. Permission alone decides whether an item is passed at all; an item the person may use but
 * cannot use yet stays listed, greyed, with its reason (owner decision 2026-12-06, which replaces P1.5's "hide").
 */
export interface ActionsMenuItem {
  key: string;
  label: string;
  onClick: () => void;
  /** Greys the item and says why under its label; the item stays in the list and can be read with the keyboard. */
  disabledReason?: string;
  /**
   * A menu that chooses how something is shown (a board's grouping): the item is one of the choices, read as such
   * (menuitemradio) and checked when it is the current one. Leave it out on a menu of actions.
   */
  checked?: boolean;
}

export interface ActionsMenuProps {
  items: ActionsMenuItem[];
  /** The trigger's words, also the menu's and the phone sheet's name. Default «إجراءات أخرى» / "More actions". */
  label?: string;
  /**
   * The trigger's accessible name when several menus share a screen (one per row): for example «إجراءات أخرى لعقد 1042».
   * The visible words stay `label`.
   */
  ariaLabel?: string;
  className?: string;
  /**
   * Only the ⋯ icon shows, 44 × 44 like the refresh icon; the words stay the button's name (read aloud) and its tooltip.
   * PageTop sets it when its one row would otherwise wrap (UI-P13R8-3). A page sets it only where the menu repeats once
   * a row in a list or stands in a tool bar with no room for the words, with an `ariaLabel` naming what it acts on.
   */
  compact?: boolean;
}

const NARROW = '(max-width: 767px)';
/** The phone layout (a bottom sheet), tolerant of a page or test with no matchMedia. */
function usePhoneWidth() {
  const supported = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function';
  const [narrow, setNarrow] = useState(() => supported() && window.matchMedia(NARROW).matches);
  useEffect(() => {
    if (!supported()) return;
    const query = window.matchMedia(NARROW);
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return narrow;
}

/** The item a menu key moves to: arrows wrap, Home and End jump; null for a key the list does not handle. */
export function menuKeyTarget(key: string, current: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowDown': return current < 0 ? 0 : (current + 1) % count;
    case 'ArrowUp': return current < 0 ? count - 1 : (current - 1 + count) % count;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}

/**
 * Where the menu sits on a computer: under its trigger (over it when the screen has no room below), its inline-end edge
 * on the trigger's, kept 8 px inside the screen. The menu is drawn fixed to the screen, so a table or card that cuts off
 * its own overflow cannot clip it.
 */
export function menuPlacement(
  trigger: { top: number; bottom: number; left: number; right: number },
  menu: { width: number; height: number },
  screen: { width: number; height: number },
  rtl: boolean,
) {
  const gap = 4;
  const margin = 8;
  let top = trigger.bottom + gap;
  if (top + menu.height > screen.height - margin && trigger.top - gap - menu.height >= margin) {
    top = trigger.top - gap - menu.height;
  }
  const preferred = rtl ? trigger.left : trigger.right - menu.width;
  const left = Math.max(margin, Math.min(preferred, screen.width - menu.width - margin));
  return { top: Math.round(top), left: Math.round(left) };
}

/**
 * Several secondary actions side by side become this one menu (owner rule 11). A real button, «إجراءات أخرى», opens
 * the list under it on a computer and as a bottom sheet on a phone. Arrow keys, Home and End move through the items,
 * Enter or Space runs one, Escape closes the menu and focus returns to the button.
 */
export function ActionsMenu({ items, label, ariaLabel, className = '', compact = false }: ActionsMenuProps) {
  const language = useStandardLanguage();
  const direction = standardDirection(language);
  const phone = usePhoneWidth();
  const menuId = useId();
  const name = label ?? (language === 'ar' ? 'إجراءات أخرى' : 'More actions');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  /** On a phone an action runs once the sheet has closed and given focus back to the button (see below). */
  const pendingRef = useRef<(() => void) | null>(null);

  const focusItem = useCallback((index: number) => {
    setActive(index);
    itemRefs.current[index]?.focus({ preventScroll: true });
  }, []);

  // UI-RV4-1: a choice menu opens on the current choice, so it is the first one heard; a menu of actions on its first.
  const start = Math.max(0, items.findIndex((item) => item.checked));
  const openAt = (index: number) => {
    setActive(Math.max(0, Math.min(index, items.length - 1)));
    setOpen(true);
  };

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus({ preventScroll: true });
  }, []);

  const run = (item: ActionsMenuItem) => {
    if (item.disabledReason?.trim()) return;
    if (phone) {
      // The sheet gives focus back to the button a moment after it closes; running the action after that keeps a
      // pop-up the action opens from losing its focus to the button.
      pendingRef.current = item.onClick;
      setOpen(false);
      return;
    }
    close(true);
    item.onClick();
  };

  useEffect(() => {
    if (open || !pendingRef.current) return;
    const action = pendingRef.current;
    pendingRef.current = null;
    const timer = window.setTimeout(action, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Computer: focus the chosen item once the menu is drawn.
  useEffect(() => {
    if (!open || phone) return;
    itemRefs.current[active]?.focus({ preventScroll: true });
    // Only on opening: later moves focus the item themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, phone]);

  // Computer: place the menu under its button and keep it there while the page scrolls or resizes, and again when
  // the button turns compact or back: the header row may have moved it to another line (RV-POL-1).
  useLayoutEffect(() => {
    if (!open || phone) return;
    const menu = menuRef.current;
    const trigger = triggerRef.current;
    if (!menu || !trigger || typeof window === 'undefined') return;
    const place = () => {
      const rect = trigger.getBoundingClientRect();
      menu.style.minWidth = `${Math.ceil(rect.width)}px`;
      const screen = { width: document.documentElement.clientWidth || window.innerWidth, height: window.innerHeight };
      const spot = menuPlacement(rect, { width: menu.offsetWidth, height: menu.offsetHeight }, screen, direction === 'rtl');
      menu.style.top = `${spot.top}px`;
      menu.style.left = `${spot.left}px`;
      menu.dataset.placed = 'true';
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [compact, direction, open, phone]);

  // Computer: a press outside the menu and its button closes it, leaving focus where the person pressed.
  useEffect(() => {
    if (!open || phone || typeof document === 'undefined') return;
    const pointerdown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', pointerdown, true);
    return () => document.removeEventListener('pointerdown', pointerdown, true);
  }, [open, phone]);

  if (items.length === 0) return null;

  const onTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (phone) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      openAt(start);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      openAt(items.length - 1);
    }
  };

  const onListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = menuKeyTarget(event.key, active, items.length);
    if (target !== null) {
      event.preventDefault();
      focusItem(target);
      return;
    }
    if (phone) return; // The sheet handles Escape and keeps Tab inside itself.
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') {
      // Tab leaves the menu: focus goes back to the button first, so the browser moves on from there.
      close(true);
    }
  };

  const list = (
    <div
      ref={phone ? undefined : menuRef}
      id={menuId}
      role="menu"
      aria-label={name}
      aria-orientation="vertical"
      dir={direction}
      className={phone ? 'standard-actions-menu__sheet' : 'standard-actions-menu__menu'}
      onKeyDown={onListKeyDown}
    >
      {items.map((item, index) => (
        <MenuItem
          key={item.key}
          item={item}
          tabIndex={index === active ? 0 : -1}
          initialFocus={phone && index === active}
          buttonRef={(element) => { itemRefs.current[index] = element; }}
          onFocus={() => setActive(index)}
          onRun={() => run(item)}
        />
      ))}
    </div>
  );

  return (
    <span className={`standard-actions-menu ${className}`.trim()} dir={direction}>
      <Button
        ref={triggerRef}
        tone="secondary"
        // A choice menu (its items carry `checked`) opens like a picker, with a chevron; a menu of actions keeps ⋯.
        icon={items.some((item) => item.checked !== undefined) ? <ChevronDown aria-hidden="true" /> : <MoreHorizontal aria-hidden="true" />}
        aria-haspopup={phone ? 'dialog' : 'menu'}
        aria-expanded={open}
        aria-controls={open && !phone ? menuId : undefined}
        aria-label={ariaLabel}
        title={compact ? name : undefined}
        className={`standard-actions-menu__trigger${compact ? ' standard-icon-button standard-actions-menu__trigger--compact' : ''}`}
        onClick={() => (open ? close(false) : openAt(start))}
        onKeyDown={onTriggerKeyDown}
      >
        {compact ? <span className="standard-visually-hidden">{name}</span> : name}
      </Button>
      {phone ? (
        <Overlay open={open} onClose={() => setOpen(false)} title={name} phonePresentation="sheet">
          {list}
        </Overlay>
      ) : open && typeof document !== 'undefined' && createPortal(list, document.body)}
    </span>
  );
}

function MenuItem({ item, tabIndex, initialFocus, buttonRef, onFocus, onRun }: {
  item: ActionsMenuItem;
  tabIndex: number;
  initialFocus: boolean;
  buttonRef: (element: HTMLButtonElement | null) => void;
  onFocus: () => void;
  onRun: () => void;
}) {
  const labelId = useId();
  const reasonId = useId();
  const reason = item.disabledReason?.trim();
  return (
    <button
      ref={buttonRef}
      type="button"
      role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={item.checked === undefined ? undefined : item.checked}
      tabIndex={tabIndex}
      className={`standard-actions-menu__item${reason ? ' standard-actions-menu__item--disabled' : ''}${item.checked === undefined ? '' : ' standard-actions-menu__item--choice'}`}
      aria-disabled={reason ? true : undefined}
      aria-labelledby={labelId}
      aria-describedby={reason ? reasonId : undefined}
      data-overlay-initial-focus={initialFocus || undefined}
      onFocus={onFocus}
      onClick={onRun}
    >
      <span id={labelId} className="standard-actions-menu__label">{item.label}</span>
      {item.checked && <Check className="standard-actions-menu__check" aria-hidden="true" />}
      {reason && <span id={reasonId} className="standard-actions-menu__reason">{reason}</span>}
    </button>
  );
}
