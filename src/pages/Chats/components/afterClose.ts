/**
 * Runs `fn` once a closing standard pop-up has given focus back to what opened it (it does so a moment after it
 * closes). A pop-up opened from inside another one (a tool from «أدوات», an action from the actions sheet) opens
 * after that, so focus lands inside the new pop-up and not behind its backdrop (BW-CH-4).
 */
export function afterOverlayClose(fn: () => void) {
  window.setTimeout(() => window.setTimeout(fn, 0), 0);
}
