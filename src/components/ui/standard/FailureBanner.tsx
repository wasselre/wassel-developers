import { useEffect, useRef, useState, type RefObject } from 'react';
import { CircleAlert, X } from 'lucide-react';
import { Button, IconButton } from './Button';
import { userFacingMessage } from './UserFacingError';
import './tokens.css';
import './FailureBanner.css';

export interface FailureBannerProps {
  message: string;
  attempt: number;
  onRetry: () => void | Promise<void>;
  onClose: () => void;
  retryLabel?: string;
  closeLabel?: string;
  retryFailedMessage?: string;
  returnFocusRef?: RefObject<HTMLElement | null>;
}

function failureText(reason: unknown, fallback: string) {
  return userFacingMessage(reason, fallback);
}

export function FailureBanner({
  message,
  attempt,
  onRetry,
  onClose,
  retryLabel = 'إعادة المحاولة',
  closeLabel = 'إغلاق',
  retryFailedMessage = 'لم تنجح إعادة المحاولة. بياناتك ما زالت هنا.',
  returnFocusRef,
}: FailureBannerProps) {
  const [busy, setBusy] = useState(false);
  const [retryFailure, setRetryFailure] = useState<{ id: number; message: string } | null>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const operation = useRef(0);
  const previousFocus = useRef<HTMLElement | null>(null);
  const callbacks = useRef({ onRetry, onClose, returnFocusRef });
  callbacks.current = { onRetry, onClose, returnFocusRef };

  useEffect(() => {
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      previousFocus.current = document.activeElement;
    }
  }, []);

  useEffect(() => {
    operation.current += 1;
    setBusy(false);
    setRetryFailure(null);
  }, [message, attempt]);

  const restoreFocus = () => {
    const target = callbacks.current.returnFocusRef?.current ?? previousFocus.current;
    if (target?.isConnected) target.focus();
  };

  const close = () => {
    operation.current += 1;
    callbacks.current.onClose();
    window.setTimeout(restoreFocus, 0);
  };

  const retry = async () => {
    if (busy) return;
    const id = ++operation.current;
    setBusy(true);
    setRetryFailure(null);
    try {
      await callbacks.current.onRetry();
      if (operation.current !== id) return;
      close();
    } catch (reason) {
      if (operation.current !== id) return;
      setBusy(false);
      setRetryFailure({ id, message: failureText(reason, retryFailedMessage) });
      retryButton.current?.focus();
    }
  };

  return (
    <div className="standard-failure-banner" role="alert" aria-atomic="true">
      <CircleAlert className="standard-failure-banner__icon" aria-hidden="true" />
      <div className="standard-failure-banner__content">
        <div key={`${attempt}:${retryFailure?.id ?? 0}`}>
          <p>{message}</p>
          {retryFailure && <p className="standard-failure-banner__retry-failure">{retryFailure.message}</p>}
        </div>
        <Button ref={retryButton} tone="secondary" busy={busy} onClick={() => { void retry(); }}>{retryLabel}</Button>
      </div>
      <IconButton
        label={closeLabel}
        icon={<X />}
        className="standard-failure-banner__close"
        onClick={close}
      />
    </div>
  );
}
