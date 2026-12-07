/**
 * A unit's type between Property management and Projects & Inventory. The units model's Unit Type list stores the
 * Arabic word (seedModels CLIENT_UNIT_TYPE_OPTIONS: value = label_ar), so PM saves the Arabic word in either language,
 * with P&I's spelling where the two lists differ, and shows it in the screen's language.
 */
import { UNIT_TYPES } from '../contractRequestWords';

/** P&I writes «دبلكس»; the contract request list writes «دوبلكس». */
const PI_SPELLING: Record<string, string> = { 'دوبلكس': 'دبلكس' };
export const pmTypeValue = (ar: string) => PI_SPELLING[ar] ?? ar;

/** The saved type in the screen's language; a type the lists don't know is shown as written. */
export function unitTypeWord(value: string | null | undefined, isAr: boolean): string {
  const v = (value ?? '').trim();
  if (!v) return '';
  const pair = UNIT_TYPES.find(([ar, en]) => v === ar || v === pmTypeValue(ar) || v.toLowerCase() === en.toLowerCase());
  return pair ? (isAr ? pair[0] : pair[1]) : v;
}
