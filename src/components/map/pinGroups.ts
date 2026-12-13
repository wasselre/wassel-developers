/** A long catalogue gathers pins that would lie on each other into one numbered pin. */
export interface GroupablePin { id: string; lat: number; lng: number }
/** Whether a pin this far from a group's first one, across and down in px, joins it. */
export type PinHides = (across: number, down: number, first: GroupablePin, pin: GroupablePin) => boolean;
export const within = (cell: number): PinHides => (across, down) => across < cell && down < cell / 2;

/** A name's height on the map, and about how wide it is drawn (placesMap.css: 13 px letters, its padding, 240 px at most). */
const NAME_HIGH = 30;
export const nameWidth = (name: string) => Math.min(240, name.length * 7 + 32);
/** Named pins gather when one name would cover a quarter of the other or more; names that only touch stay apart. */
export const nameHidden: PinHides = (across, down, first, pin) => {
  const a = nameWidth((first as { name?: string }).name ?? ''), b = nameWidth((pin as { name?: string }).name ?? '');
  return down < NAME_HIGH && (a + b) / 2 - across > Math.min(a, b) / 4;
};

export interface PinGroup<T> { key: string; x: number; y: number; pins: T[] }

export function groupPins<T extends GroupablePin>(pins: T[], project: (pin: T) => { x: number; y: number }, hides: PinHides = within(72)): PinGroup<T>[] {
  const groups: PinGroup<T>[] = [];
  for (const pin of pins) {
    const at = project(pin);
    const near = groups.find((group) => hides(Math.abs(group.x - at.x), Math.abs(group.y - at.y), group.pins[0]!, pin));
    if (near) near.pins.push(pin);
    else groups.push({ key: pin.id, x: at.x, y: at.y, pins: [pin] });
  }
  return groups;
}
