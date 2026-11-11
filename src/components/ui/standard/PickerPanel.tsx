import { useEffect, useId, useRef, type AriaRole, type KeyboardEventHandler, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';
import { Button, IconButton } from './Button';
import { Overlay, type OverlayAction } from './Overlay';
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
}

export function PickerTrigger({
  label,
  value,
  open,
  onClick,
  icon,
  placeholder = 'اختر',
  disabled = false,
  role,
  ariaControls,
  onKeyDown,
}: PickerTriggerProps) {
  return (
    <button
      type="button"
      className={`standard-picker-trigger${open ? ' standard-picker-trigger--open' : ''}`}
      data-picker-trigger
      onClick={onClick}
      onKeyDown={onKeyDown}
      aria-haspopup={role === 'combobox' ? 'listbox' : 'dialog'}
      aria-expanded={open}
      aria-controls={ariaControls}
      role={role}
      disabled={disabled}
    >
      <span className="standard-picker-trigger__label">{label}</span>
      <span className={`standard-picker-trigger__value${value ? '' : ' standard-picker-trigger__value--empty'}`}>
        <bdi>{value || placeholder}</bdi>
      </span>
      <span className="standard-picker-trigger__icon" aria-hidden="true">{icon}</span>
    </button>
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
  const narrow = useNarrowScreen();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open || narrow || !panelRef.current) return;
    const panel = panelRef.current;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const initial = panel.querySelector<HTMLElement>('[data-picker-initial-focus]')
      ?? panel.querySelector<HTMLElement>('input, button');
    initial?.focus({ preventScroll: true });

    const pointerdown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !containerRef.current?.contains(target)) closeRef.current();
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
      const opener = openerRef.current;
      window.setTimeout(() => opener?.isConnected && opener.focus({ preventScroll: true }), 0);
    };
    document.addEventListener('pointerdown', pointerdown);
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('pointerdown', pointerdown);
      document.removeEventListener('keydown', keydown);
      const opener = openerRef.current;
      window.setTimeout(() => {
        const active = document.activeElement;
        if ((active === document.body || !active?.isConnected) && opener?.isConnected) {
          opener.focus({ preventScroll: true });
        }
      }, 0);
    };
  }, [containerRef, narrow, open]);

  if (!open) return null;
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
        <IconButton label="إغلاق" icon={<X />} onClick={onClose} />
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
