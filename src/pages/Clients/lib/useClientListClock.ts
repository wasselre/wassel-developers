import { useEffect, useState } from 'react';

/** Keep overdue/relative times fresh without invalidating all filters on a page click. */
export function useClientListClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, []);
  return now;
}
