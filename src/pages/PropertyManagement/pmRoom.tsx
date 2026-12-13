/**
 * The room a Property management page has, measured on the page itself and not the window: at 820 px beside the open
 * side menu it is about 476 px, on a 1366 computer 1020 px (a page inside the section bar's frame has 48 px less). It goes
 * around the workspace's TaskPageBoundary: an open record is drawn outside the page, and the page under it is hidden. A list whose table needs more room than the page has draws
 * the phone's cards instead (DataList `cards`), so no column is ever out of sight behind a sideways swipe.
 */
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import './pmRoom.css';

/** `room` 0 = not measured (a page drawn alone, as in a test): the window alone decides, as before. */
const Room = createContext({ room: 0, least: 900 });

/**
 * Measures its own width in steps of 20 px, so a slow resize does not redraw the page at every pixel. `least` is the room
 * this place's tables need: 900 px in the workspace; the portal is one narrow column on a computer too, and its tables
 * are made for it.
 */
export function PmRoom({ children, least = 900 }: { children: ReactNode; least?: number }) {
  const box = useRef<HTMLDivElement>(null), [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = () => setRoom(Math.floor(element.getBoundingClientRect().width / 20) * 20);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  const value = useMemo(() => ({ room, least }), [room, least]);
  return <div ref={box} className="pm-room" data-tight={(room > 0 && room < 640) || undefined}><Room.Provider value={value}>{children}</Room.Provider></div>;
}

/** True when a list shows as cards: on a phone, or when the page is narrower than the room its tables need. */
export function usePmCards(): boolean {
  const phone = useNarrowScreen(), { room, least } = useContext(Room);
  return phone || (room > 0 && room < least);
}

/** A table cell with its main fact and a quiet second line under it, so a fact needs no column of its own (P13.S5.1). */
export function PmTwoLines({ children, second }: { children: ReactNode; second?: string }) {
  return <span className="pm-room__lines">{children}{second ? <span className="pm-room__second">{second}</span> : null}</span>;
}
