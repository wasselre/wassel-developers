import { useEffect, useRef } from 'react';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import '../records.css';

/**
 * C3: a save that did not go through on a long record form is brought into view and takes focus, so a Save pressed
 * at the top of the page (or in the phone's fixed bar) is seen to have failed. `attempt` rises with each failure, so
 * the same reason is announced and scrolled to again.
 */
export function FailureInView({ failure, onRetry, onClose }: {
  failure: { message: string; attempt: number };
  onRetry?: () => void | Promise<void>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    box.scrollIntoView({ block: 'center' });
    box.focus({ preventScroll: true });
  }, [failure.attempt]);
  return (
    <div ref={ref} tabIndex={-1} className="records-failure-in-view" data-failure-in-view>
      <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={onRetry} onClose={onClose} />
    </div>
  );
}
