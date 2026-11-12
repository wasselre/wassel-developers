import { useEffect, useState } from 'react';

/**
 * True only once `active` has stayed true for `delay` milliseconds (S2: loading shapes appear after 300 ms,
 * so a quick load never flashes). Turns false as soon as `active` does.
 */
export function useDelayedFlag(active: boolean, delay = 300) {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!active) {
      setShown(false);
      return;
    }
    if (delay <= 0) {
      setShown(true);
      return;
    }
    const timer = window.setTimeout(() => setShown(true), delay);
    return () => window.clearTimeout(timer);
  }, [active, delay]);

  return active && shown;
}
