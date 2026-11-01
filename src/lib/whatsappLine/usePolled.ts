import { useEffect, useRef, useState } from 'react';

const POLL_MS = 60_000;

/**
 * Reads now, every minute while the page is in view, and when the person comes back to it.
 * A failed read keeps what is on screen: it says nothing about the lines.
 */
export function usePolled<T>(read: () => Promise<T>, empty: T, enabled: boolean, label: string): [T, () => void] {
  const [value, setValue] = useState<T>(empty);
  const reader = useRef(read);
  reader.current = read;
  const refresh = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!enabled) { setValue(empty); return undefined; }
    let alive = true;
    const run = () => {
      if (document.visibilityState === 'hidden') return;
      void reader.current().then((next) => { if (alive) setValue(next); })
        .catch((err: unknown) => console.error(`[whatsapp-line] ${label} read failed:`, err));
    };
    refresh.current = run;
    run();
    const timer = setInterval(run, POLL_MS);
    window.addEventListener('focus', run);
    document.addEventListener('visibilitychange', run);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener('focus', run);
      document.removeEventListener('visibilitychange', run);
    };
    // `empty` is a constant at every call site; a fresh [] each render must not restart the poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, label]);

  return [value, () => refresh.current()];
}
