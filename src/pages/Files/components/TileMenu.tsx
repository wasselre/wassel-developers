import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';

interface Props {
  open: boolean;
  /** The trigger element (kebab button) the menu anchors to. */
  anchorRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  isAr: boolean;
  /** Menu width in px. Default 192 (12rem). */
  width?: number;
  children: ReactNode;
}

/**
 * Dropdown menu rendered through a portal to document.body and positioned
 * (position:fixed) next to its anchor button.
 *
 * Escaping the normal DOM flow is deliberate: file/folder tiles use
 * `overflow-hidden` (to clip image thumbnails to their rounded corners) and
 * the Drive picker lives inside an `overflow-auto` modal — both clip an
 * in-flow absolutely-positioned menu, so previously only the top sliver of
 * the dropdown showed. Portaling + fixed positioning means the menu always
 * floats in front, never cut off by an ancestor's overflow or stacking
 * context.
 *
 * It is a contextual action menu, not a dialog (SPEC P3): it names itself to assistive technology as a menu,
 * focuses its first action on open, moves with the arrow keys, Home and End, and returns focus to the button
 * that opened it on Escape or Tab. The trigger carries aria-haspopup and aria-expanded while it is open.
 */
export default function TileMenu({ open, anchorRef, onClose, isAr, width = 192, children }: Props) {
  const menuRef = useRef<HTMLDivElement>(null);
  // Start offscreen + hidden; useLayoutEffect measures and repositions before
  // the browser paints, so there's no visible flicker at the wrong spot.
  const [style, setStyle] = useState<CSSProperties>({
    position: 'fixed',
    top: -9999,
    left: -9999,
    visibility: 'hidden',
  });

  useLayoutEffect(() => {
    if (!open) return;
    const anchor = anchorRef.current;
    const menu = menuRef.current;
    if (!anchor || !menu) return;
    const a = anchor.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    const gap = 4;
    const pad = 8;
    // Vertical — prefer opening below the button; flip above if it would
    // overflow the bottom of the viewport.
    let top = a.bottom + gap;
    if (top + m.height > window.innerHeight - pad) {
      const above = a.top - m.height - gap;
      top = above >= pad ? above : Math.max(pad, window.innerHeight - m.height - pad);
    }
    // Horizontal — align the menu's "end" edge with the button (RTL-aware),
    // then clamp into the viewport.
    let left = isAr ? a.left : a.right - width;
    left = Math.max(pad, Math.min(left, window.innerWidth - width - pad));
    setStyle({ position: 'fixed', top, left, width, visibility: 'visible' });
  }, [open, isAr, width]);

  // Menu semantics for whatever actions the tile passes in, then focus the first one.
  useEffect(() => {
    const anchor = anchorRef.current;
    anchor?.setAttribute('aria-haspopup', 'menu');
    anchor?.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!open) return;
    const items = menuItems(menuRef.current);
    items.forEach((item) => { item.setAttribute('role', 'menuitem'); item.tabIndex = -1; });
  }, [open, anchorRef, children]);

  // Focus the first action once the menu is placed and visible (a hidden element cannot take focus).
  const placed = style.visibility === 'visible';
  useEffect(() => {
    if (open && placed) menuItems(menuRef.current)[0]?.focus({ preventScroll: true });
  }, [open, placed]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t)) return;
      if (anchorRef.current?.contains(t)) return;
      onClose();
    };
    // A scroll queued by bringing the trigger into view can arrive after this menu opens.
    // Close only when the anchor actually moves; scrolling inside the menu also keeps it open.
    const anchoredAt = anchorRef.current?.getBoundingClientRect();
    const onScroll = () => {
      const current = anchorRef.current?.getBoundingClientRect();
      if (!current || !anchoredAt || current.top !== anchoredAt.top || current.left !== anchoredAt.left
        || current.width !== anchoredAt.width || current.height !== anchoredAt.height) onClose();
    };
    const onResize = () => onClose();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') {
        if (e.key === 'Escape') e.preventDefault();
        onClose();
        anchorRef.current?.focus();
        return;
      }
      const items = menuItems(menuRef.current);
      const at = items.indexOf(document.activeElement as HTMLElement);
      if (at < 0 || items.length === 0) return;
      const next = e.key === 'ArrowDown' ? (at + 1) % items.length
        : e.key === 'ArrowUp' ? (at - 1 + items.length) % items.length
        : e.key === 'Home' ? 0
        : e.key === 'End' ? items.length - 1
        : -1;
      if (next < 0) return;
      e.preventDefault();
      items[next]!.focus({ preventScroll: true });
    };
    // Capture phase so we see the event even if a child stops propagation.
    document.addEventListener('mousedown', onDown, true);
    // A moved anchor detaches the fixed menu; a resize requires a fresh placement.
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose, anchorRef]);

  if (!open) return null;
  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={anchorRef.current?.getAttribute('aria-label') ?? (isAr ? 'إجراءات' : 'Actions')}
      style={style}
      dir={isAr ? 'rtl' : 'ltr'}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      className="z-200 bg-white border border-(--standard-cream) rounded-xl shadow-lg py-1"
    >
      {children}
    </div>,
    document.body,
  );
}

function menuItems(menu: HTMLElement | null): HTMLElement[] {
  if (!menu) return [];
  return Array.from(menu.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]'));
}
