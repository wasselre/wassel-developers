/**
 * The room a Property management page has, measured on the page itself and not the window: at 820 px beside the open
 * side menu it is about 476 px, on a 1366 computer 1020 px (a page inside the section bar's frame has 48 px less). It goes
 * around the workspace's TaskPageBoundary: an open record is drawn outside the page, and the page under it is hidden. A list whose table needs more room than the page has draws
 * the phone's cards instead (DataList `cards`), so no column is ever out of sight behind a sideways swipe.
 */
import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import './pmRoom.css';

/** 0 = not measured (a page drawn alone, as in a test): the window alone decides, as before. */
const Room = createContext(0);

/** Measures its own width in steps of 20 px, so a slow resize does not redraw the page at every pixel. */
export function PmRoom({ children }: { children: ReactNode }) {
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
  return <div ref={box} className="pm-room" data-tight={(room > 0 && room < 640) || undefined}><Room.Provider value={room}>{children}</Room.Provider></div>;
}

/** True when a list shows as cards: on a phone, or when the page is narrower than `least`, the room its table needs. */
export function usePmCards(least = 900): boolean {
  const phone = useNarrowScreen(), room = useContext(Room);
  return phone || (room > 0 && room < least);
}
