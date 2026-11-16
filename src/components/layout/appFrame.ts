/**
 * The classes of the app's outer frame (AppLayout), shared with the screen previews so a rendered
 * check runs inside the same frame. `overflow-x: clip`, never `hidden`: `hidden` makes this box a
 * scroll container that never scrolls, so `position: sticky` inside any page stops sticking (S4 UI-S4-1).
 * Clipping still keeps the off-canvas phone menu from widening the page.
 */
export const APP_FRAME_CLASS = 'min-h-screen bg-cream-light overflow-x-clip';
export const APP_MAIN_CLASS = 'safe-bottom px-4 md:px-8 py-6';
