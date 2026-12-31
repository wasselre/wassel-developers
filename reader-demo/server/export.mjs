// Save: Excel or JSON of the confirmed homes. Homes left out are not in it.
import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url';
const HEAD = { number: 'Home number', building: 'Building', floor: 'Floor', type: 'Type', area: 'Area (m²)', price: 'Price (SAR)', status: 'Status', bedrooms: 'Bedrooms', bathrooms: 'Bathrooms', plan_page: 'Plan page' };
const title = (k) => HEAD[k] ?? k[0].toUpperCase() + k.slice(1), only = (r) => r.homes.filter((h) => h.state === 'confirmed');
const xlsx = () => { try { return createRequire(import.meta.url)('xlsx'); } catch { return createRequire((process.env.READER_DIR || fileURLToPath(new URL('../reader', import.meta.url))) + '/x.js')('xlsx'); } };
/** what the Reader had read: one value, or both when it asked */
const asRead = (h, v) => v.read ?? (h.questions.filter((q) => q.field === v.key && q.choices.length).flatMap((q) => q.choices.map((c) => c.value)).join(' / ') || null);
export function toExcel(record) {
  const X = xlsx(), homes = only(record), keys = [...new Set([...Object.keys(HEAD), ...homes.flatMap((h) => h.values.map((v) => v.key))])].filter((k) => homes.some((h) => h.values.some((v) => v.key === k)));
  const rows = [['Home', ...keys.map(title), ...keys.map((k) => `${title(k)}, as read`), 'State'], ...homes.map((h) => { const v = (k) => h.values.find((x) => x.key === k); return [h.label, ...keys.map((k) => v(k)?.value ?? null), ...keys.map((k) => (v(k) ? asRead(h, v(k)) : null)), 'Confirmed']; })];
  const B = X.utils.book_new(), S = X.utils.aoa_to_sheet(rows); S['!cols'] = rows[0].map((t) => ({ wch: Math.max(12, t.length + 2) })); X.utils.book_append_sheet(B, S, 'Homes');
  const rooms = homes.flatMap((h) => h.rooms.map((r) => [h.label, r.floor ?? null, r.name, r.length, r.width, r.area ?? null, r.from])); if (rooms.length) X.utils.book_append_sheet(B, X.utils.aoa_to_sheet([['Home', 'Floor', 'Room', 'Length (m)', 'Width (m)', 'Area (m²)', 'From'], ...rooms]), 'Rooms');
  return X.write(B, { type: 'buffer', bookType: 'xlsx' });
}
export const toJson = (record, name) => JSON.stringify({ name, kind: record.kind, file_questions: record.file_questions, file_notes: record.file_notes, homes: only(record) }, null, 1);
