import type { ReactNode } from 'react';
import { standardText, useStandardLanguage } from './standard/language';
import { Overlay } from './standard/Overlay';
import './standard/ConfirmAction.css';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  /** Body — a string or richer content. */
  message: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  /** Draws the confirm button in the standard's danger tone. Default true — this
   *  component exists mostly for destructive actions. */
  danger?: boolean;
  /** Locks both buttons, keeps the window open and spins the confirm button while the action runs. */
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * App-styled replacement for window.confirm, drawn with the standard Overlay and its buttons (P1, P3): Escape, the X
 * and pressing outside cancel, except while busy, and focus starts on the cancel button. Opened from inside an
 * Overlay's content it becomes a step of that window, which shows again on closing (P3.6: no second window on top).
 * For a plain consequence, or a name to type first, use the standard ConfirmAction.
 */
export default function ConfirmModal({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  danger = true,
  busy = false,
  onConfirm,
  onClose,
}: ConfirmModalProps) {
  const running = standardText[useStandardLanguage()].running;
  // Closed, there is no window at all: a page that only may ask keeps none waiting behind it.
  if (!open) return null;
  return (
    <Overlay
      open
      onClose={onClose}
      title={title}
      replace
      closeBlocked={busy}
      primary={{ label: confirmLabel, onClick: () => { onConfirm(); }, busy, tone: danger ? 'danger' : 'main' }}
      secondary={{ label: cancelLabel, onClick: onClose, disabledReason: busy ? running : undefined, initialFocus: true }}
    >
      <div className="standard-confirm__consequence wrap-anywhere">{message}</div>
    </Overlay>
  );
}
