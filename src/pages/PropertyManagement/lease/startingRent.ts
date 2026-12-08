/** The rent a new lease of this unit starts from: the unit's asking rent, else its latest lease's rent; null when neither. */
export function startingRent(unit: Record<string, unknown> | null | undefined): string | null {
  if (unit?.asking_rent != null && unit.asking_rent !== "") return String(unit.asking_rent);
  if (unit?.last_rent != null && unit.last_rent !== "") return String(unit.last_rent);
  return null;
}

