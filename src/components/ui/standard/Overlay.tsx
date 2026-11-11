import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { Button, IconButton } from './Button';
import { useNarrowScreen } from './responsive';
import './tokens.css';
import './Overlay.css';

export interface OverlayAction {
  label: string;
  onClick: () => void | Promise<void>;
  busy?: boolean;
  disabledReason?: string;
}

export interface OverlayProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  primary?: OverlayAction;
  secondary?: OverlayAction;
  phonePresentation?: 'sheet' | 'full-screen';
}

let openOverlayCount = 0;

function focusableElements(surface: HTMLElement) {
  return [...surface.querySelectorAll<HTMLElement>(
    'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]',
  )].filter((element) => element.tabIndex >= 0
    && element.getAttribute('aria-hidden') !== 'true'
    && element.getClientRects().length > 0);
}

export function Overlay({
  open,
  onClose,
  title,
  children,
  primary,
  secondary,
  phonePresentation = 'sheet',
}: OverlayProps) {
  const narrow = useNarrowScreen();
  const titleId = useId();
  const [claimed, setClaimed] = useState(false);
  const claimedRef = useRef(false);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    if (!open) {
      setClaimed(false);
      return;
    }
    if (claimedRef.current) return;
    if (openOverlayCount > 0) {
      if (import.meta.env.DEV) {
        console.warn('Overlay: another Overlay is already open; close it before opening a second one.');
      }
      setClaimed(false);
      return;
    }
    openOverlayCount += 1;
    claimedRef.current = true;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setClaimed(true);
    return () => {
      if (!claimedRef.current) return;
      claimedRef.current = false;
      openOverlayCount = Math.max(0, openOverlayCount - 1);
    };
  }, [open]);

  useEffect(() => {
    if (!claimed || !open || !surfaceRef.current) return;
    const surface = surfaceRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const initial = surface.querySelector<HTMLElement>('[data-overlay-initial-focus]')
      ?? focusableElements(surface)[0]
      ?? surface;
    initial.focus({ preventScroll: true });

    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const controls = focusableElements(surface);
      if (!controls.length) {
        event.preventDefault();
        surface.focus({ preventScroll: true });
        return;
      }
      const first = controls[0]!;
      const last = controls[controls.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !surface.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !surface.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      document.body.style.overflow = previousOverflow;
      const opener = openerRef.current;
      window.setTimeout(() => {
        if (opener?.isConnected) opener.focus({ preventScroll: true });
      }, 0);
    };
  }, [claimed, open]);

  if (!open || !claimed || typeof document === 'undefined') return null;

  const presentation = narrow ? phonePresentation : 'dialog';
  return createPortal(
    <div className={`standard-overlay standard-overlay--${presentation}`} dir="rtl">
      <button
        type="button"
        className="standard-overlay__backdrop"
        aria-label="إغلاق النافذة"
        aria-hidden="true"
        tabIndex={-1}
        onClick={onClose}
      />
      <div
        ref={surfaceRef}
        className={`standard-overlay__surface standard-overlay__surface--${presentation}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        {presentation === 'sheet' && <div className="standard-overlay__handle" aria-hidden="true" />}
        <div className="standard-overlay__header">
          <h2 id={titleId}>{title}</h2>
          <IconButton label="إغلاق" icon={<X />} onClick={onClose} />
        </div>
        <div className="standard-overlay__body">{children}</div>
        {(primary || secondary) && (
          <div className="standard-overlay__actions">
            {primary && (
              <Button
                fullWidth={narrow}
                busy={primary.busy}
                disabledReason={primary.disabledReason}
                onClick={() => primary.onClick()}
              >
                {primary.label}
              </Button>
            )}
            {secondary && (
              <Button
                tone="quiet"
                fullWidth={narrow}
                busy={secondary.busy}
                disabledReason={secondary.disabledReason}
                onClick={() => secondary.onClick()}
              >
                {secondary.label}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
