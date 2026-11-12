import { Suspense, useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { IconButton } from '@/components/ui/standard/Button';
import { LoadingShapes } from '@/components/ui/standard/States';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import './chats.css';

/**
 * A whole record page (the client's page, a project's page) opened over the conversation, which stays mounted
 * underneath. It is not a pop-up: those pages open their own standard pop-ups, and the standard Overlay cannot hold
 * another Overlay, so they are drawn on a full-screen layer of the cream ground with a close button. The caller
 * makes it a history entry (useHistoryLayer), so back closes it (C1); Escape closes it too, and focus returns to
 * what opened it.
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
      if (document.querySelector('.standard-overlay')) return;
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
      <div className="chats-layer__close">
        <IconButton label={language === 'ar' ? 'إغلاق' : 'Close'} icon={<X />} onClick={onClose} />
      </div>
      <Suspense fallback={<LoadingShapes variant="record" label={language === 'ar' ? 'جارٍ فتح الصفحة' : 'Opening the page'} />}>
        {children}
      </Suspense>
    </div>,
    document.body,
  );
}
