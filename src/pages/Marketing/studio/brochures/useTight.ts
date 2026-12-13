import { useLayoutEffect, useState } from 'react';

/** True while the box is narrower than `least`: a tablet beside the side menu leaves a page about 510 px. The box may come and go. */
export function useTight<T extends HTMLElement>(least: number) {
  const [node, box] = useState<T | null>(null), [tight, setTight] = useState(false);
  useLayoutEffect(() => {
    if (!node || typeof ResizeObserver === 'undefined') return;
    const measure = () => setTight(node.clientWidth > 0 && node.clientWidth < least);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    return () => watch.disconnect();
  }, [node, least]);
  return { box, tight };
}
