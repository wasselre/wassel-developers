/**
 * One price column per table (CEO, 16 Dec; a long AI-read price list): the AI returned the price on some pages of a long
 * price list and left it empty on others, although the row it saved prints the price. Within one file, the
 * column that holds the price on the pages where the AI gave it is taken on every other page of the same table
 * (same number of cells). The price is checked as area × a printed price per m² on the same row; a price that
 * passes carries a review note, one that does not is flagged for a person.
 */
import type { SourcePage } from './fuse';
import type { VisionUnit } from './pipeline';

const cellsOf = (printed: string): string[] => printed.split(' | ').map((c) => c.trim());
/** A printed number: Arabic-Indic digits, thousands commas and spaces allowed; anything else is not a number. */
export function cellNumber(cell: string | undefined): number | null {
  if (!cell) return null;
  const s = cell.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/٬|,/g, '').replace(/٫/g, '.').replace(/\s+/g, '');
  if (!/^\d+(?:\.\d+)?$/.test(s)) return null;
  return Number(s);
}
const same = (a: number, b: number): boolean => Math.abs(a - b) <= 1;

/** Whether `price` equals the row's area times another number printed on the row (its price per m²). */
export function priceChecks(cells: readonly string[], priceAt: number, price: number, area: number | null): boolean {
  if (!(area && area > 0)) return false;
  return cells.some((c, j) => {
    if (j === priceAt || j === 0) return false;   // the first cell is the row number
    const perM2 = cellNumber(c);
    return perM2 !== null && perM2 >= 100 && Math.abs(area * perM2 - price) <= Math.max(1, price * 0.005);   // a real price per m², not a count
  });
}

/** The pages with empty AI prices filled from the table's price column; pages are copied, never changed. */
export function withPriceColumn(sources: readonly SourcePage[]): SourcePage[] {
  // Votes: in each file, for each table shape (number of cells), which cell held the price the AI gave.
  const votes = new Map<string, Map<number, number>>();
  const taxed = new Map<string, { yes: number; no: number }>();
  for (const { fileId, page } of sources) {
    for (const u of page.visionUnits ?? []) {
      if (u.price_sar === null || u.price_sar === undefined || !u.printed_row || u.price_from_column) continue;
      const cells = cellsOf(u.printed_row);
      const key = `${fileId}|${cells.length}`;
      const tally = votes.get(key) ?? new Map<number, number>();
      cells.forEach((c, i) => { const n = cellNumber(c); if (n !== null && same(n, u.price_sar!)) tally.set(i, (tally.get(i) ?? 0) + 1); });
      votes.set(key, tally);
      const t = taxed.get(key) ?? { yes: 0, no: 0 };
      if (u.price_includes_tax) t.yes += 1; else t.no += 1;
      taxed.set(key, t);
    }
  }
  // A column is taken only when at least two rows agree on it and no other column has as many votes.
  const column = new Map<string, number>();
  for (const [key, tally] of votes) {
    const ranked = [...tally].sort((a, b) => b[1] - a[1]);
    const [best, second] = ranked;
    if (best && best[1] >= 2 && (!second || second[1] < best[1])) column.set(key, best[0]);
  }
  if (!column.size) return [...sources];
  return sources.map((src) => {
    const units = src.page.visionUnits;
    if (!units?.some((u) => u.price_sar === null || u.price_sar === undefined)) return src;
    let changed = false;
    const filled = units.map((u): VisionUnit => {
      if ((u.price_sar !== null && u.price_sar !== undefined) || !u.printed_row) return u;
      const cells = cellsOf(u.printed_row);
      const key = `${src.fileId}|${cells.length}`;
      const at = column.get(key);
      if (at === undefined) return u;
      const price = cellNumber(cells[at]);
      if (!(price && price > 0)) return u;
      changed = true;
      const tax = taxed.get(key);
      return {
        ...u,
        price_sar: price,
        price_from_column: priceChecks(cells, at, price, u.area_m2) ? 'checked' : 'unchecked',
        ...(u.price_includes_tax === null || u.price_includes_tax === undefined ? { price_includes_tax: !!tax && tax.yes > tax.no } : {}),
      };
    });
    return changed ? { ...src, page: { ...src.page, visionUnits: filled } } : src;
  });
}
