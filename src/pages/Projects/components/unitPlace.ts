/** Where an opened unit shows. A window that holds a units list gives its own place: the unit then replaces the window's
    content, with Back to the list, and no window opens on a window (P3.6). Without one it is a centred window. */
import { createContext } from 'react';

export interface UnitPlace {
  element: HTMLElement;
  /** Closes the whole window. */
  close: () => void;
  /** When the window is for choosing units: which are chosen, and how to change one. */
  choice: { ids: string[]; soldLocked: boolean; set: (unitId: string, chosen: boolean) => void } | null;
}
export const UnitPlaceContext = createContext<UnitPlace | null>(null);
