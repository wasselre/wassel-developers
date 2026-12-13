/** Where a pin's card goes on the map: straight above the pin with an arrow on it, or below when there is no room above.
    A map too short for either (a 768 px high laptop) puts it beside the pin, at its full size. Always inside the map, and
    never over its own pin. Our own sum, so it serves any map service. */
export interface PinCardBox {
  left: number; top: number; width: number; maxHeight: number; side: 'above' | 'below' | 'left' | 'right' | 'sheet';
  /** The arrow's middle along the card's edge: from its left for above and below, from its top for left and right. */
  arrow: number;
}

const EDGE = 8;
/** Room between the pin and the card, where the arrow sits. */
const GAP = 10;
/** The arrow stays on the straight part of the card's edge. */
const ARROW_IN = 22;
/** The least width that still holds the card's rows, for a card beside a pin with a long name. */
const BESIDE = 440;
/** Narrower than this the card sits at the bottom of the map, as on a phone. */
export const SHEET_BELOW = 560;

const within = (value: number, min: number, max: number) => Math.round(Math.max(min, Math.min(value, max)));

export function placePinCard(map: { width: number; height: number }, pin: { x: number; top: number; bottom: number; halfWidth: number }, cardHeight: number, wanted = 560): PinCardBox {
  if (map.width < SHEET_BELOW) {
    const maxHeight = Math.round(map.height * 0.8);
    return { left: EDGE, top: map.height - EDGE - Math.min(cardHeight, maxHeight), width: map.width - EDGE * 2, maxHeight, side: 'sheet', arrow: 0 };
  }
  const width = Math.min(wanted, map.width - EDGE * 2);
  const above = pin.top - GAP - EDGE, below = map.height - EDGE - pin.bottom - GAP;
  const whole = map.height - EDGE * 2;
  if (cardHeight > above && cardHeight > below && cardHeight <= whole) {
    const roomRight = map.width - EDGE - (pin.x + pin.halfWidth + GAP), roomLeft = pin.x - pin.halfWidth - GAP - EDGE;
    const fitsRight = roomRight >= Math.min(width, BESIDE), fitsLeft = roomLeft >= Math.min(width, BESIDE);
    if (fitsRight || fitsLeft) {
      // The side with more map left, so the card hides fewer pins' way to the middle.
      const side = fitsRight && (!fitsLeft || pin.x <= map.width / 2) ? 'right' : 'left';
      const middle = (pin.top + pin.bottom) / 2;
      const top = within(middle - cardHeight / 2, EDGE, map.height - EDGE - cardHeight);
      const beside = Math.round(Math.min(width, side === 'right' ? roomRight : roomLeft));
      return { left: Math.round(side === 'right' ? pin.x + pin.halfWidth + GAP : pin.x - pin.halfWidth - GAP - beside), top, width: beside, maxHeight: whole, side, arrow: within(middle - top, ARROW_IN, cardHeight - ARROW_IN) };
    }
  }
  const left = within(pin.x - width / 2, EDGE, map.width - EDGE - width);
  const side = cardHeight <= above || (cardHeight > below && above >= below) ? 'above' : 'below';
  const maxHeight = Math.max(120, Math.round(side === 'above' ? above : below));
  const top = side === 'above' ? pin.top - GAP - Math.min(cardHeight, maxHeight) : pin.bottom + GAP;
  return { left, top: Math.round(Math.max(EDGE, top)), width, maxHeight, side, arrow: within(pin.x - left, ARROW_IN, width - ARROW_IN) };
}
