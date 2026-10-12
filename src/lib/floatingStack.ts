import { useEffect } from 'react';

/**
 * Floating items in the bottom corner on the sidebar's side (.float-corner-*
 * in index.css) stack instead of overlapping. While mounted and active, an item
 * reserves its height plus the gap above it, and the items stacked above it
 * move up by that much.
 */
export type FloatingSlot = 'fab' | 'jobs';

export function useFloatingSlot(slot: FloatingSlot, height: string, active = true) {
  useEffect(() => {
    if (!active) return;
    const style = document.documentElement.style;
    style.setProperty(`--float-${slot}`, height);
    return () => { style.removeProperty(`--float-${slot}`); };
  }, [slot, height, active]);
}
