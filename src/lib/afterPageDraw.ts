// ─────────────────────────────────────────────────────────────────
// After the opened page draws — for boot work that can wait a moment.
//
// When `initialized` flips, React re-renders what is mounted in the same
// task, but the opened page is usually a lazy route: its module's last loading
// steps and its render run as tasks of their own, queued after that one.
// Main-thread work started at `initialized` (deserializing rows read from
// IndexedDB) runs ahead of them and delays the page's first frame.
//
// The app shell reports when the opened page has rendered: a marker inside
// AppLayout's Suspense boundary, next to the page, commits only once the page
// does (notePageRendered). afterPageDraw() resolves just after the frame that
// draws it. A hidden tab draws nothing, so it does not wait; `capMs` bounds
// the wait when no page or no frame comes (a chunk that does not load, a
// window that draws no frames).
// ─────────────────────────────────────────────────────────────────

let pageRendered = false;
const waiting: Array<() => void> = [];

/** The opened page has rendered (called by the app shell; idempotent). */
export function notePageRendered(): void {
  if (pageRendered) return;
  pageRendered = true;
  for (const run of waiting.splice(0)) run();
}

/** Resolves just after the opened page's first frame, or after `capMs`. */
export function afterPageDraw(capMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    if (typeof document === 'undefined' || document.visibilityState === 'hidden') {
      resolve();
      return;
    }
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      clearTimeout(cap);
      resolve();
    };
    const cap = setTimeout(finish, capMs);
    const afterNextFrame = (): void => {
      if (typeof requestAnimationFrame !== 'function') {
        finish();
        return;
      }
      // The frame callback runs before that frame is drawn; the task it posts
      // runs after it.
      requestAnimationFrame(() => { setTimeout(finish, 0); });
    };
    if (pageRendered) afterNextFrame();
    else waiting.push(afterNextFrame);
  });
}
