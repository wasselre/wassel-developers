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
import { Overlay, OverlayLayerParent, useOverlayContext, useOverlayLayer, type OverlayAction } from './Overlay';
import { useNarrowScreen } from './responsive';
import './Pickers.css';

/** Whether an ancestor that scrolls or clips cuts the open card off at its left or right edge. */
function clippedSideways(panel: HTMLElement, container: HTMLElement | null) {
  const card = panel.getBoundingClientRect();
  for (let node = container?.parentElement ?? null; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
    const edge = node.getBoundingClientRect();
    if (card.left < edge.left - 1 || card.right > edge.right + 1) return true;
  }
  return false;
}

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
  /** Shows the required asterisk after the label, hidden from screen readers as on text fields. */
  required?: boolean;
  /**
   * The id of a visible heading that already names this field. The box then shows only its value, so the name is not
   * said twice; the heading and the value name the button (aria-labelledby), and the label stays for screen readers.
   */
  labelledBy?: string;
  /** Keep the label for screen readers only (the trigger's name stays «label value»), for a filter beside a search box
   *  whose label is hidden the same way, so the two boxes line up (P13 UI-P13P-07). */
  hideLabel?: boolean;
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
  required = false,
  hideLabel = false,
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
        onClick={onClick}
        onKeyDown={onKeyDown}
        aria-haspopup={role === 'combobox' ? 'listbox' : 'dialog'}
        aria-expanded={open}
        aria-controls={ariaControls}
        aria-labelledby={labelledBy ? `${labelledBy} ${valueId}` : undefined}
        role={role}
        disabled={disabled}
      >
        <span className={`standard-picker-trigger__label${labelledBy || hideLabel ? ' standard-picker-trigger__label--hidden' : ''}`}>{label}{required && <span aria-hidden="true"> *</span>}</span>
        <span id={valueId} className={`standard-picker-trigger__value${value ? '' : ' standard-picker-trigger__value--empty'}`} style={{ paddingInlineEnd: clearable ? '84px' : undefined }}>
          <bdi>{value || placeholder || (language === 'ar' ? 'اختر' : 'Choose')}</bdi>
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

/** Why the panel is asked to close: a click outside, Escape, focus leaving it, or its own close button. */
export type PickerCloseReason = 'outside' | 'escape' | 'focus' | 'button';

export interface PickerPanelProps {
  open: boolean;
  /** Return false to keep the panel open (a short form inside it goes back a step instead). */
  onClose: (reason?: PickerCloseReason) => void | boolean;
  title: string;
  children: ReactNode;
  containerRef: RefObject<HTMLDivElement | null>;
  primary?: OverlayAction;
  phonePresentation?: 'sheet' | 'full-screen';
  className?: string;
  /** Always draw the card fixed to the screen on a computer, as inside a pop-up: for a box in a scrolling column that
   *  would cut the card's bottom off (the chat header above the composer). */
  fixedToScreen?: boolean;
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
  fixedToScreen = false,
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
    // A picker inside another picker's panel (the building picker in a unit's short form) is drawn fixed too: the
    // outer panel's scrolling body would otherwise cut it off and its header cover it (RV6-2).
    const nested = Boolean(containerRef.current?.parentElement?.closest('.standard-picker-panel'));
    let fixed = insideOverlay || nested || fixedToScreen;
    // A card fixed to the screen keeps about six choices in view: once, as it opens, a box that sits too low in a
    // scrolling column (the chat's Previous look) moves up by just the missing room, as far as the column can scroll,
    // keeping its label in view. Nothing scrolls when the room is already there.
    if (fixedToScreen) {
      const trigger = containerRef.current?.querySelector<HTMLElement>('[data-picker-trigger]');
      // Title, search, count, a «recent» and an «all» heading, and six choices.
      const room = 560;
      const rect = trigger?.getBoundingClientRect();
      const short = rect ? room - (window.innerHeight - rect.bottom - 16) : 0;
      let next: HTMLElement | null = rect && short > 0 ? containerRef.current?.parentElement ?? null : null;
      while (rect && next && next !== document.body) {
        const node: HTMLElement = next;
        next = node.parentElement;
        const style = getComputedStyle(node);
        if (!/(auto|scroll)/.test(style.overflowY) || node.scrollHeight <= node.clientHeight) continue;
        const spare = node.scrollHeight - node.clientHeight - node.scrollTop;
        const labelRoom = rect.top - node.getBoundingClientRect().top - 40;
        const move = Math.floor(Math.min(short, spare, labelRoom));
        if (move > 0) node.scrollTop += move;
        break;
      }
    }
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
      const above = triggerRect.top - margin * 2;
      const openAbove = panel.offsetHeight > below && above > below;
      panel.classList.toggle('standard-picker-panel--above', openAbove);
      panel.style.maxHeight = `${Math.max(0, Math.floor(openAbove ? above : below))}px`;
      if (body && body.scrollTop !== scrolled) body.scrollTop = scrolled;
      if (fixed) {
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
      const shift = Math.max(margin - rect.left, Math.min(0, window.innerWidth - margin - rect.right));
      panel.style.insetInlineStart = `${getComputedStyle(panel).direction === 'rtl' ? -shift : shift}px`;
      // A box in a narrow column that scrolls or clips (the chat's Previous look, 21 Dec 2026) would cut the card at
      // the column's edge: the card is then drawn fixed to the screen, as inside a pop-up.
      if (clippedSideways(panel, containerRef.current)) {
        fixed = true;
        window.addEventListener('scroll', position, true);
        position();
        return;
      }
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
    if (fixed) window.addEventListener('scroll', position, true);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [containerRef, fixedToScreen, insideOverlay, narrow, open]);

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
      if (target instanceof Node && !containerRef.current?.contains(target)) closeRef.current('outside');
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // A picker opened inside this panel (the building picker in a short form) answers Escape first.
      const target = event.target instanceof Element ? event.target : null;
      const innermost = target?.closest('.standard-picker-panel');
      if (innermost && innermost !== panel && panel.contains(innermost)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (closeRef.current('escape') === false) return;
      const opener = openerRef.current;
      window.setTimeout(() => opener?.isConnected && opener.focus({ preventScroll: true }), 0);
    };
    const focusout = (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (next instanceof Node && containerRef.current?.contains(next)) return;
      if (next) {
        closeRef.current('focus');
        return;
      }
      window.setTimeout(() => {
        const active = document.activeElement;
        if (active && active !== document.body && !containerRef.current?.contains(active)) closeRef.current('focus');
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
      closeRef.current('escape');
    };
    document.addEventListener('keydown', keydown, true);
    return () => document.removeEventListener('keydown', keydown, true);
  }, [embedded, layer?.active, open]);

  if (!open) return null;
  if (embedded) {
    if (!layer?.mounted || !layer.bodyElement) return null;
    // Covered by a picker opened from inside it (the building picker in a unit's short form, RV6-2 at 390): hidden but
    // kept, so the short form keeps what was typed and gets the choice back when the covering sheet closes.
    return (
      <>
        {createPortal(
          <div className={`standard-picker-panel__embedded ${className}`.trim()} hidden={!layer.active}>
            <OverlayLayerParent value={layer.id}>{children}</OverlayLayerParent>
          </div>,
          layer.bodyElement,
        )}
        {primary && layer.active && layer.actionsElement && createPortal(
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
        onClose={() => onClose('button')}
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
        <IconButton label={text.close} icon={<X />} onClick={() => onClose('button')} />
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
