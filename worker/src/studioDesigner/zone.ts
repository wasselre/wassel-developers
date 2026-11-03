import type { FormatKey } from './core/index.js';

/** A profile's wanted building position for a format: [highest top, base], shares of the height. Null when it sets none or it is malformed. */
export function cardZone(imagerySettings: unknown, f: FormatKey): readonly [number, number] | null {
  const zones = (imagerySettings as { building_zone?: Partial<Record<FormatKey, unknown>> } | null | undefined)?.building_zone;
  const z = zones?.[f];
  if (!Array.isArray(z) || z.length !== 2) return null;
  const [top, base] = z as unknown[];
  if (typeof top !== 'number' || typeof base !== 'number' || !(top > 0 && base < 1 && base - top > 0.1)) return null;
  return [top, base];
}
