// A proposal's message lines in words, also for proposals made before 20261222900000. Those stored the project's
// facts as they were kept: an area or price range as {"min":…,"max":…}, a place as {"city":<id>,"district":<id>}.
// Their stored text is never rewritten; the tab words it when it shows it, as the builder words it now, so every
// company's old proposals read the same without a data change.

import type { ProposalMessage, ProposalPlan } from '@/lib/marketingCampaigns/api';
import { RECORD_ID } from '@/lib/projects/factWords';
import { factValue, type FactNames } from '../workspace/facts';

type Range = { min?: unknown; max?: unknown };

const amount = (n: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

/** Every {…} JSON object written into an old line, with where it stands; text that is not JSON is left alone. */
function fragments(line: string): { at: number; end: number; value: Record<string, unknown> }[] {
  const found: { at: number; end: number; value: Record<string, unknown> }[] = [];
  for (const m of line.matchAll(/\{[^{}]*\}/g)) {
    try {
      const value = JSON.parse(m[0]) as unknown;
      if (value && typeof value === 'object' && !Array.isArray(value)) found.push({ at: m.index!, end: m.index! + m[0].length, value: value as Record<string, unknown> });
    } catch { /* not a stored fact */ }
  }
  return found;
}

const sameRange = (a: Record<string, unknown>, b: unknown) =>
  !!b && typeof b === 'object' && num(a.min) === num((b as Range).min) && num(a.max) === num((b as Range).max);

/** A range as the builder says it: «من 317 إلى 480 م²» / "from 317 to 480 m²", one number when both ends agree. */
function rangeWords(r: Record<string, unknown>, kind: 'area' | 'price', ar: boolean): string | null {
  const lo = num(r.min) ?? num(r.max), hi = num(r.max) ?? num(r.min);
  if (lo === null || hi === null) return null;
  const one = lo === hi;
  if (kind === 'area') {
    if (ar) return one ? `${amount(lo)} م²` : `من ${amount(lo)} إلى ${amount(hi)} م²`;
    return one ? `of ${amount(lo)} m²` : `from ${amount(lo)} to ${amount(hi)} m²`;
  }
  if (ar) return one ? `${amount(lo)} ريال` : `من ${amount(lo)} إلى ${amount(hi)} ريال`;
  return one ? `SAR ${amount(lo)}` : `from SAR ${amount(lo)} to ${amount(hi)}`;
}

/** What a stored fact is: the proposal's own inventory tells an area from a price; the line's angle decides otherwise. */
function kindOf(value: Record<string, unknown>, angle: string, inventory: ProposalPlan['inventory'] | undefined, nth: number): 'area' | 'price' | 'place' | null {
  if ('city' in value || 'district' in value) return 'place';
  if (!('min' in value) && !('max' in value)) return null;
  if (sameRange(value, inventory?.area)) return 'area';
  if (sameRange(value, inventory?.price)) return 'price';
  if (angle === 'space') return 'area';
  if (angle === 'price') return 'price';
  return nth === 0 ? 'area' : 'price';
}

/**
 * An old location line with no {…}: the project's city as it was kept, a city record's id or a name typed by hand.
 * The builder now says «في الرياض» / "In Riyadh"; an id it cannot name is «غير محدد» / "not stated", never shown.
 */
function oldPlaceLine(line: string, ar: boolean, names?: FactNames): string {
  const typed = line.trim();
  if (RECORD_ID.test(typed)) {
    const said = factValue('city_name', typed, ar, names);
    return said === '—' ? (ar ? 'غير محدد' : 'not stated') : `${ar ? 'في' : 'In'} ${said}`;
  }
  if (!typed || /^(في|in)\s/i.test(typed)) return line;
  return `${ar ? 'في' : 'In'} ${typed}`;
}

/** The line to show: as stored when it holds no raw fact, otherwise each fact in words, as the builder writes it today. */
export function proposalLine(m: ProposalMessage, inventory: ProposalPlan['inventory'] | undefined, ar: boolean, names?: FactNames): string {
  const line = ar ? m.line_ar : m.line_en;
  const found = typeof line === 'string' ? fragments(line) : [];
  if (!found.length) return m.angle === 'location' && typeof line === 'string' ? oldPlaceLine(line, ar, names) : line;
  let out = '', from = 0, ranges = 0;
  for (const f of found) {
    const kind = kindOf(f.value, m.angle, inventory, ranges);
    let words: string | null = null;
    if (kind === 'place') {
      const said = factValue('location', f.value, ar, names);
      words = said === '—' ? null : `${ar ? 'في' : 'In'} ${said}`;
    } else if (kind) {
      ranges += 1;
      const said = rangeWords(f.value, kind, ar);
      // A search line kept only the range; the builder now names what it is.
      words = said && m.angle === 'search' ? `${kind === 'area' ? (ar ? 'مساحات' : 'Homes') : (ar ? 'الأسعار' : 'Prices')} ${said}` : said;
    }
    let before = line.slice(from, f.at);
    // Old lines said «Homes of {…}»; the builder now says "Homes from … to …" or "Homes of …" itself.
    if (words && !ar && kind === 'area' && /\bof\s*$/.test(before)) before = before.replace(/of\s*$/, '');
    out += before + (words ?? (ar ? 'غير محدد' : 'not stated'));
    from = f.end;
    // The words carry the unit; an old line also wrote it after the fact.
    const unit = words && kind && kind !== 'place' ? /^\s*(م²|م2|m²|m2|ريال|SAR)(?![\p{L}\d])/u.exec(line.slice(from)) : null;
    if (unit) from += unit[0].length;
  }
  return (out + line.slice(from)).replace(/\s{2,}/g, ' ').trim();
}
