/**
 * For the ref of a window's step (with its own `key`): the new step starts at its top, not where the last one was left.
 * On a phone the window's content scrolls, on a computer the box around it (Overlay.css).
 */
export function atTheTop(step: HTMLElement | null): void {
  for (const box of ['.standard-overlay__original', '.standard-overlay__body']) step?.closest(box)?.scrollTo?.(0, 0);
}
