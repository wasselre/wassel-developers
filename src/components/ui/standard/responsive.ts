import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export function useNarrowScreen() {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined'
    && window.matchMedia('(max-width: 767px)').matches);

  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  return narrow;
}

/**
 * How many of `limits` (px) the page itself is narrower than, measured on the element the ref is put on. The window
 * says nothing about a tablet's page beside the open side menu: 820 px of window leave about 430.
 */
export function useNarrowPage(...limits: number[]) {
  const ref = useRef<HTMLDivElement>(null);
  const [under, setUnder] = useState(0);
  const key = limits.join(',');
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof element.getBoundingClientRect !== 'function') return;
    const measure = () => {
      const { width } = element.getBoundingClientRect();
      setUnder(key.split(',').filter((limit) => width < Number(limit)).length);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [key]);
  return [ref, under] as const;
}
