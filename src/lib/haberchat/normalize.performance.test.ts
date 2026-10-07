import { describe, expect, it } from 'vitest';
import { matchRecordByPhone, normalizePhoneDigits, ksaCanonicalPhone } from './normalize';
import type { AppRecord } from '@/types';

const record = (id: string, phone: string, alt = '') => ({ id, data: { phone, alt } } as unknown as AppRecord);
function previousMatch(phone: string, rows: AppRecord[], slugs: string[]) {
  const target = normalizePhoneDigits(phone);
  if (target.length < 6) return null;
  for (const row of rows) for (const slug of slugs) {
    const p = normalizePhoneDigits(row.data[slug] as string);
    if (p.length >= 6 && (p === target || ksaCanonicalPhone(p) === ksaCanonicalPhone(target) || p.endsWith(target) || target.endsWith(p))) return row;
  }
  return null;
}
describe('indexed phone linking', () => {
  it('preserves first-match precedence for canonical, suffix, alternate and ambiguous phones', () => {
    const rows = [record('suffix-first', '5295461'), record('exact-later', '+966505295461'), record('local', '0554446109', '+971501234567')];
    const queries = ['0505295461', '+966505295461', '5295461', '00966554446109', '554446109', '+971501234567', '501234567', '12345', 'unmatched'];
    for (const query of queries) expect(matchRecordByPhone(query, rows, ['phone', 'alt'])).toBe(previousMatch(query, rows, ['phone', 'alt']));
  });
  it('avoids scanning the entire client bucket per conversation and refreshes on replacement', () => {
    let reads = 0;
    const rows = Array.from({ length: 11_257 }, (_, i) => ({ id: String(i), data: { get phone() { reads++; return `+966${String(500000000 + i)}`; } } } as unknown as AppRecord));
    for (let i = 0; i < 500; i++) expect(matchRecordByPhone(`+966${500000000 + i}`, rows, ['phone'])?.id).toBe(String(i));
    expect(reads).toBe(11_257);
    const replaced = [record('new', '+966500000000'), ...rows.slice(1)];
    expect(matchRecordByPhone('+966500000000', replaced, ['phone'])?.id).toBe('new');
    expect(matchRecordByPhone('+966500000000', replaced, ['alt'])).toBeNull();
  });
});
