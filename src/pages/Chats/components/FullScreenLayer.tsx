import { Suspense, useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { LoadingShapes } from '@/components/ui/standard/States';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import './chats.css';

/**
 * A whole record page (the client's page, a project's page) opened over the conversation, which stays mounted
 * underneath. It is not a pop-up: those pages open their own standard pop-ups, and the standard Overlay cannot hold
 * another Overlay, so they are drawn on a full-screen layer of the cream ground. The hosted page's own «رجوع» closes
 * it (one way back, so the layer draws no second close button). The caller makes it a history entry
 * (useHistoryLayer), so the system back closes it too (C1); Escape closes it unless one of that page's own dialogs
 * is open; focus returns to what opened it. It sits at the old host's z-index (40), under the app's older dialogs,
 * toasts and alerts.
 */
export default function FullScreenLayer({ label, onClose, children }: {
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const language = useStandardLanguage();
  const surface = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    surface.current?.focus({ preventScroll: true });
    const keydown = (event: KeyboardEvent) => {
      // A pop-up of the page inside handles its own Escape first.
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('.standard-overlay, .modal-overlay, [aria-modal="true"]')) return;
      close.current();
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div
      ref={surface}
      className="chats-layer"
      role="region"
      aria-label={label}
      tabIndex={-1}
      dir={standardDirection(language)}
      lang={language}
    >
      <Suspense fallback={<LoadingShapes variant="record" label={language === 'ar' ? 'جارٍ فتح الصفحة' : 'Opening the page'} />}>
        {children}
      </Suspense>
    </div>,
    document.body,
  );
}
