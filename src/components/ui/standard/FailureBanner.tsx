import { useEffect, useRef, useState, type RefObject } from 'react';
import { CircleAlert, X } from 'lucide-react';
import { Button, IconButton } from './Button';
import { standardDirection, standardText, useStandardLanguage } from './language';
import { userFacingMessage } from './UserFacingError';
import './tokens.css';
import './FailureBanner.css';

interface FailureBannerBaseProps {
  message: string;
  /** Raise it for each new failure so the same message is announced again (D7). */
  attempt: number;
  /**
   * Tries again. It must reject (throw) when the retry fails, so the banner says so and stays; a retry that resolves
   * counts as done.
   */
  onRetry?: () => void | Promise<void>;
  retryLabel?: string;
  closeLabel?: string;
  retryFailedMessage?: string;
  returnFocusRef?: RefObject<HTMLElement | null>;
}

/**
 * An ordinary banner: the caller controls when it goes, so `onClose` is required (D7).
 * `placement: 'in-place'` is only for the failed state (S3), where the banner stands in place of the content and has
 * nothing to close to; the caller's status decides when it goes.
 */
export type FailureBannerProps = FailureBannerBaseProps & (
  | { placement?: 'banner'; onClose: () => void }
  | { placement: 'in-place'; onClose?: never }
);

function failureText(reason: unknown, fallback: string) {
  return userFacingMessage(reason, fallback);
}

export function FailureBanner({
  message,
  attempt,
  onRetry,
  onClose,
  placement = 'banner',
  retryLabel,
  closeLabel,
  retryFailedMessage,
  returnFocusRef,
}: FailureBannerProps) {
  const language = useStandardLanguage();
  const text = standardText[language];
  const retryText = retryLabel ?? text.retry;
  const closeText = closeLabel ?? text.close;
  const retryFailureText = retryFailedMessage ?? (language === 'ar'
    ? 'لم تنجح إعادة المحاولة. بياناتك ما زالت هنا.'
    : 'The retry failed. Your data is still here.');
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
    callbacks.current.onClose?.();
    window.setTimeout(restoreFocus, 0);
  };

  const retry = async () => {
    if (busy) return;
    const id = ++operation.current;
    setBusy(true);
    setRetryFailure(null);
    try {
      await callbacks.current.onRetry?.();
      if (operation.current !== id) return;
      if (placement === 'in-place') {
        // The caller's status decides whether the banner goes; if it is still here, it can be pressed again.
        setBusy(false);
        return;
      }
      close();
    } catch (reason) {
      if (operation.current !== id) return;
      setBusy(false);
      setRetryFailure({ id, message: failureText(reason, retryFailureText) });
      retryButton.current?.focus();
    }
  };

  return (
    <div className="standard-failure-banner" data-placement={placement} dir={standardDirection(language)} role="alert" aria-atomic="true">
      <CircleAlert className="standard-failure-banner__icon" aria-hidden="true" />
      <div className="standard-failure-banner__content">
        <div key={`${attempt}:${retryFailure?.id ?? 0}`}>
          <p>{message}</p>
          {retryFailure && <p className="standard-failure-banner__retry-failure">{retryFailure.message}</p>}
        </div>
        {onRetry && <Button ref={retryButton} tone="secondary" busy={busy} onClick={() => { void retry(); }}>{retryText}</Button>}
      </div>
      {placement !== 'in-place' && onClose && (
        <IconButton
          label={closeText}
          icon={<X />}
          className="standard-failure-banner__close"
          onClick={close}
        />
      )}
    </div>
  );
}

/** C3/P5.3: a failed long form brings its banner into view without changing the shared retry behavior. */
export function RevealedFailureBanner(props: FailureBannerProps) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!props.message || !box.current) return;
    box.current.scrollIntoView?.({ block: 'center' });
    box.current.focus({ preventScroll: true });
  }, [props.message, props.attempt]);
  if (!props.message) return null;
  return <div ref={box} tabIndex={-1} className="standard-failure-in-view"><FailureBanner {...props} /></div>;
}
