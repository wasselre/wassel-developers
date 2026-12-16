/** Whether two sources give one unit different values (Engineering Agent: never silently pick one). */
const FLOOR_WORDS = ['ارضي', 'اول', 'ثاني', 'ثالث', 'رابع', 'خامس', 'سادس', 'سابع', 'ثامن', 'تاسع', 'عاشر'];
/** A floor as a number: "2", «الثاني», «ثاني», "G" and «أرضي» (0) compare equal to their number; basements ("B1",
 *  «القبو») are below zero. Floors it cannot place (roof, annex, mezzanine, parking, a range) give null: never flagged. */
function floorAsNumber(value: unknown): number | null {
  const s = String(value ?? '').replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).trim().toUpperCase().replace(/[أإآ]/g, 'ا').replace(/^ال/, '');
  if (!s) return null;
  if (/^(G|GF|GROUND)$/.test(s)) return 0;
  const word = FLOOR_WORDS.indexOf(s);
  if (word >= 0) return word;
  if (s === 'قبو' || /^(?:B|BASEMENT)\s*1?$/.test(s)) return -1;
  const basement = /^(?:B|BASEMENT\s*)(\d)$/.exec(s);
  if (basement) return -Number(basement[1]);
  if (!/^-?\d{1,3}$/.test(s) && !/^(?:L|LEVEL\s*|FLOOR\s*)\d{1,3}$/.test(s)) return null;
  return Number(/-?\d+/.exec(s)![0]);
}
export function differs(key: string, a: unknown, b: unknown): boolean {
  if (key === 'floor') { const x = floorAsNumber(a), y = floorAsNumber(b); return x !== null && y !== null && x !== y; }
  if (key === 'unit_area') return Number(a) > 0 && Number(b) > 0 && Math.abs(Number(a) - Number(b)) > Math.max(0.05, Number(a) * 0.005);
  return Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Number(a) !== Number(b);
}
