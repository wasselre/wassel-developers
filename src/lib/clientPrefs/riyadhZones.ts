/** The quick booking-call location choice lives inside the existing location
 * preference, so autosave and preference profiles preserve it together. */
export const RIYADH_ZONES = ['north', 'east', 'south', 'west'] as const;
export type RiyadhZone = typeof RIYADH_ZONES[number];

export function readRiyadhZone(location: unknown): RiyadhZone | '' {
  const value = location && typeof location === 'object' && !Array.isArray(location)
    ? (location as Record<string, unknown>).riyadh_zone : undefined;
  return RIYADH_ZONES.includes(value as RiyadhZone) ? value as RiyadhZone : '';
}

/** Preserve saved city/district/map preferences; those remain in Advanced. */
export function setRiyadhZone(location: unknown, zone: RiyadhZone | ''): Record<string, unknown> {
  const next = location && typeof location === 'object' && !Array.isArray(location)
    ? { ...location as Record<string, unknown> } : {};
  if (zone) next.riyadh_zone = zone;
  else delete next.riyadh_zone;
  return next;
}
