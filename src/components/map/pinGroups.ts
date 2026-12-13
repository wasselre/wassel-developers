/** A long catalogue gathers pins that would lie on each other into one numbered pin. */
export interface GroupablePin { id: string; lat: number; lng: number }
export interface PinGroup<T> { key: string; x: number; y: number; pins: T[] }

export function groupPins<T extends GroupablePin>(pins: T[], project: (pin: T) => { x: number; y: number }, cell = 72): PinGroup<T>[] {
  const groups: PinGroup<T>[] = [];
  for (const pin of pins) {
    const at = project(pin);
    const near = groups.find((group) => Math.abs(group.x - at.x) < cell && Math.abs(group.y - at.y) < cell / 2);
    if (near) near.pins.push(pin);
    else groups.push({ key: pin.id, x: at.x, y: at.y, pins: [pin] });
  }
  return groups;
}
