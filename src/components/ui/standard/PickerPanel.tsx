import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type AriaRole,
  type KeyboardEventHandler,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { Button, IconButton } from './Button';
import { standardDirection, standardText, useStandardLanguage } from './language';
import { Overlay, useOverlayContext, useOverlayLayer, type OverlayAction } from './Overlay';
import { useNarrowScreen } from './responsive';
import './Pickers.css';

export interface PickerTriggerProps {
  label: string;
  value: string;
  open: boolean;
  onClick: () => void;
  icon: ReactNode;
  placeholder?: string;
  disabled?: boolean;
  role?: AriaRole;
  ariaControls?: string;
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>;
  onClear?: () => void;
  clearLabel?: string;
  /**
   * The id of a visible heading that already names this field. The box then shows only its value, so the name is not
   * said twice; the heading and the value name the button (aria-labelledby), and the label stays for screen readers.
   */
  labelledBy?: string;
  /** Drawn in place of the value text (chosen values as chips); `value` still names the button for screen readers. */
  valueNode?: ReactNode;
}

export function PickerTrigger({
  label,
  value,
  open,
  onClick,
  icon,
  placeholder,
  disabled = false,
  role,
  ariaControls,
  onKeyDown,
  onClear,
  clearLabel,
  labelledBy,
  valueNode,
}: PickerTriggerProps) {
  const language = useStandardLanguage();
  const valueId = useId();
  const clearable = Boolean(onClear && value);
  return (
    <div className="standard-picker-trigger-shell" dir={standardDirection(language)}>
      <button
        type="button"
        className={`standard-picker-trigger${open ? ' standard-picker-trigger--open' : ''}${labelledBy ? ' standard-picker-trigger--named' : ''}`}
        data-picker-trigger
        style={{ paddingInlineEnd: clearable ? '76px' : undefined }}
        onClick={onClick}
        onKeyDown={onKeyDown}
        aria-haspopup={role === 'combobox' ? 'listbox' : 'dialog'}
        aria-expanded={open}
        aria-controls={ariaControls}
        aria-labelledby={labelledBy ? `${labelledBy} ${valueId}` : undefined}
        role={role}
        disabled={disabled}
      >
        <span className={`standard-picker-trigger__label${labelledBy ? ' standard-picker-trigger__label--hidden' : ''}`}>{label}</span>
        <span id={valueId} className={`standard-picker-trigger__value${value ? '' : ' standard-picker-trigger__value--empty'}`}>
          {valueNode && value ? valueNode : <bdi>{value || placeholder || (language === 'ar' ? 'اختر' : 'Choose')}</bdi>}
        </span>
        <span className="standard-picker-trigger__icon" aria-hidden="true">{icon}</span>
      </button>
      {clearable && (
        <IconButton
          className="standard-picker-trigger__clear"
          label={clearLabel ?? (language === 'ar' ? 'مسح' : 'Clear')}
          icon={<X />}
          onClick={onClear}
        />
      )}
    </div>
  );
}

export interface PickerPanelProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  containerRef: RefObject<HTMLDivElement | null>;
  primary?: OverlayAction;
  phonePresentation?: 'sheet' | 'full-screen';
  className?: string;
}

export function PickerPanel({
  open,
  onClose,
  title,
  children,
  containerRef,
  primary,
  phonePresentation = 'sheet',
  className = '',
}: PickerPanelProps) {
  const language = useStandardLanguage();
  const text = standardText[language];
  const narrow = useNarrowScreen();
  const overlay = useOverlayContext();
  const embedded = narrow && Boolean(overlay?.open);
  const layer = useOverlayLayer({ open, enabled: embedded, title, kind: 'picker', onClose });
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Inside a pop-up the panel is drawn fixed to the screen, so the pop-up's scrolling body cannot cut it off
  // (forms UI-1, UI-2); elsewhere it opens under or over its box as before.
  const insideOverlay = Boolean(overlay?.open);

  useLayoutEffect(() => {
    if (!open || narrow || !panelRef.current) return;
    const panel = panelRef.current;
    let frame = 0;
    const position = () => {
      const trigger = containerRef.current?.querySelector<HTMLElement>('[data-picker-trigger]');
      if (!trigger) return;
      const margin = 8;
      // Measuring clears the height cap, so for a moment the body does not scroll and the browser drops its scroll
      // position; keep it, or each reposition (a resize, new content) jumps the list back to the top.
      const body = panel.querySelector<HTMLElement>('.standard-picker-panel__body');
      const scrolled = body?.scrollTop ?? 0;
      panel.classList.remove('standard-picker-panel--above');
      panel.style.maxHeight = '';
      const triggerRect = trigger.getBoundingClientRect();
      const below = window.innerHeight - triggerRect.bottom - margin * 2;
      // Opening upward never covers the page's own header (the task page's title row, the pop-up's header, the app's
      // top bar): the room above ends under it, so a short room sends the list down instead (owner feedback 7 Dec 2026).
      const header = trigger.closest('.standard-overlay__surface')?.querySelector('.standard-overlay__header')
        ?? trigger.closest('[data-task-page]')?.querySelector(':scope > .standard-task-page__header');
      const shellBar = parseFloat(getComputedStyle(panel).getPropertyValue('--shell-bar-h')) || 0;
      const ceiling = Math.max(0, shellBar, header ? header.getBoundingClientRect().bottom : 0);
      const above = triggerRect.top - ceiling - margin * 2;
      const openAbove = panel.offsetHeight > below && above > below;
      panel.classList.toggle('standard-picker-panel--above', openAbove);
      panel.style.maxHeight = `${Math.max(0, Math.floor(openAbove ? above : below))}px`;
      if (body && body.scrollTop !== scrolled) body.scrollTop = scrolled;
      if (insideOverlay) {
        const rtl = getComputedStyle(panel).direction === 'rtl';
        const start = rtl ? window.innerWidth - triggerRect.right : triggerRect.left;
        const room = window.innerWidth - panel.offsetWidth - margin;
        panel.classList.add('standard-picker-panel--fixed');
        panel.style.insetInlineStart = `${Math.max(margin, Math.min(start, room))}px`;
        panel.style.insetBlockStart = openAbove ? 'auto' : `${Math.ceil(triggerRect.bottom + margin)}px`;
        panel.style.insetBlockEnd = openAbove ? `${Math.ceil(window.innerHeight - triggerRect.top + margin)}px` : 'auto';
        return;
      }
      // Ordinary anchored fields also need room at either viewport edge. Reset to the CSS anchor before
      // measuring, so repeated resize/content passes never accumulate an earlier correction. Logical offsets
      // follow the panel direction, while getBoundingClientRect reports physical left/right coordinates.
      panel.style.insetInlineStart = '0px';
      const rect = panel.getBoundingClientRect();
      // A panel wider than its box, under a box in the far half of the screen, lines up with the box's far edge so it
      // opens toward the page instead of hanging past the card (owner feedback 6 Dec 2026).
      const rtlPanel = getComputedStyle(panel).direction === 'rtl';
      const farHalf = rtlPanel ? triggerRect.right < window.innerWidth / 2 : triggerRect.left > window.innerWidth / 2;
      const toEnd = rect.width > triggerRect.width + 1 && farHalf ? (rtlPanel ? triggerRect.left - rect.left : triggerRect.right - rect.right) : 0;
      const shift = Math.max(margin - (rect.left + toEnd), Math.min(0, window.innerWidth - margin - (rect.right + toEnd))) + toEnd;
      panel.style.insetInlineStart = `${getComputedStyle(panel).direction === 'rtl' ? -shift : shift}px`;
      if (rect.bottom > window.innerHeight - margin || rect.top < margin) {
        panel.scrollIntoView({ block: 'nearest' });
      }
    };
    position();
    frame = window.requestAnimationFrame(position);
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    window.addEventListener('resize', position);
    // A fixed panel follows its box when the pop-up's body scrolls.
    if (insideOverlay) window.addEventListener('scroll', position, true);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [containerRef, insideOverlay, narrow, open]);

  useEffect(() => {
    if (!open || narrow || !panelRef.current) return;
    const panel = panelRef.current;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusInitial = () => {
      if (document.activeElement instanceof Node && panel.contains(document.activeElement)) return;
      const initial = panel.querySelector<HTMLElement>('[data-picker-initial-focus]')
        ?? panel.querySelector<HTMLElement>('.standard-picker-panel__body input');
      initial?.focus({ preventScroll: true });
    };
    focusInitial();
    const observer = new MutationObserver(focusInitial);
    observer.observe(panel, { childList: true, subtree: true });
    const pointerdown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !containerRef.current?.contains(target)) closeRef.current();
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closeRef.current();
      const opener = openerRef.current;
      window.setTimeout(() => opener?.isConnected && opener.focus({ preventScroll: true }), 0);
    };
    const focusout = (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (next instanceof Node && containerRef.current?.contains(next)) return;
      if (next) {
        closeRef.current();
        return;
      }
      window.setTimeout(() => {
        const active = document.activeElement;
        if (active && active !== document.body && !containerRef.current?.contains(active)) closeRef.current();
      }, 0);
    };
    document.addEventListener('pointerdown', pointerdown);
    document.addEventListener('keydown', keydown, true);
    // The trigger and the panel together: focus leaving both, in either direction (Tab or Shift+Tab), closes it.
    const focusArea = containerRef.current ?? panel;
    focusArea.addEventListener('focusout', focusout);
    return () => {
      observer.disconnect();
      document.removeEventListener('pointerdown', pointerdown);
      document.removeEventListener('keydown', keydown, true);
      focusArea.removeEventListener('focusout', focusout);
      const opener = openerRef.current;
      window.setTimeout(() => {
        const active = document.activeElement;
        if ((active === document.body || !active?.isConnected) && opener?.isConnected) {
          opener.focus({ preventScroll: true });
        }
      }, 0);
    };
  }, [containerRef, narrow, open]);

  useEffect(() => {
    if (!open || !embedded || !layer?.active) return;
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closeRef.current();
    };
    document.addEventListener('keydown', keydown, true);
    return () => document.removeEventListener('keydown', keydown, true);
  }, [embedded, layer?.active, open]);

  if (!open) return null;
  if (embedded) {
    if (!layer?.active || !layer.bodyElement) return null;
    return (
      <>
        {createPortal(
          <div className={`standard-picker-panel__embedded ${className}`.trim()}>{children}</div>,
          layer.bodyElement,
        )}
        {primary && layer.actionsElement && createPortal(
          <Button
            fullWidth
            busy={primary.busy}
            disabledReason={primary.disabledReason}
            onClick={() => primary.onClick()}
          >
            {primary.label}
          </Button>,
          layer.actionsElement,
        )}
      </>
    );
  }

  if (narrow) {
    return (
      <Overlay
        open={open}
        onClose={onClose}
        title={title}
        primary={primary}
        phonePresentation={phonePresentation}
      >
        {children}
      </Overlay>
    );
  }

  return (
    <div
      ref={panelRef}
      className={`standard-picker-panel ${className}`.trim()}
      role="dialog"
      aria-labelledby={titleId}
    >
      <div className="standard-picker-panel__header">
        <h2 id={titleId}>{title}</h2>
        <IconButton label={text.close} icon={<X />} onClick={onClose} />
      </div>
      <div className="standard-picker-panel__body">{children}</div>
      {primary && (
        <div className="standard-picker-panel__actions">
          <Button
            busy={primary.busy}
            disabledReason={primary.disabledReason}
            onClick={() => primary.onClick()}
          >
            {primary.label}
          </Button>
        </div>
      )}
    </div>
  );
}
