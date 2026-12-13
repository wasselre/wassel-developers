import { useLayoutEffect, useRef } from 'react';

/** A drawn screen's scale: how wide the device's screen is beside the canvas it was drawn on, as --post-scale. */
export function useScale(canvas: number) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const fit = () => { if (node.clientWidth) node.style.setProperty('--post-scale', String(node.clientWidth / canvas)); };
    const watch = new ResizeObserver(fit);
    watch.observe(node);
    fit();
    return () => watch.disconnect();
  }, [canvas]);
  return ref;
}
