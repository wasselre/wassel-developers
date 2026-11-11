import { useEffect, useRef, useState } from 'react';
import { CircleAlert, X } from 'lucide-react';
import { Button, IconButton } from './Button';
import './tokens.css';
import './FailureBanner.css';

export interface FailureBannerProps {
  message: string;
  onRetry: () => void | Promise<void>;
  onClose?: () => void;
  retryLabel?: string;
  closeLabel?: string;
}

export function FailureBanner({
  message,
  onRetry,
  onClose,
  retryLabel = 'إعادة المحاولة',
  closeLabel = 'إغلاق',
}: FailureBannerProps) {
  const [visible, setVisible] = useState(true);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    setVisible(true);
    return () => { mounted.current = false; };
  }, [message]);

  const retry = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onRetry();
      if (mounted.current) setVisible(false);
    } catch {
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  if (!visible) return null;

  return (
    <div className="standard-failure-banner" role="alert">
      <CircleAlert className="standard-failure-banner__icon" aria-hidden="true" />
      <div className="standard-failure-banner__content">
        <p>{message}</p>
        <Button tone="secondary" busy={busy} onClick={retry}>{retryLabel}</Button>
      </div>
      <IconButton
        label={closeLabel}
        icon={<X />}
        className="standard-failure-banner__close"
        onClick={() => { setVisible(false); onClose?.(); }}
      />
    </div>
  );
}
