import { describe, expect, it } from 'vitest';
import { rowById, rowsById, boundedSelection } from './largeCollections';
import { collectionPage } from './useCollectionPagination';

describe('large collection behavior', () => {
  const rows = Array.from({ length: 11_257 }, (_, i) => ({ id: String(i), label: `Client ${i}` }));
  it('indexes once per immutable bucket and invalidates replaced/deleted rows', () => {
    expect(rowsById(rows)).toBe(rowsById(rows));
    expect(rowById(rows, '11256')).toBe(rows[11256]);
    const changed = [...rows.slice(0, -1), { id: '11256', label: 'Updated' }];
    expect(rowById(changed, '11256')?.label).toBe('Updated');
    expect(rowById(rows.slice(0, -1), '11256')).toBeUndefined();
    expect(rowById([{ id: 'a', label: 'First' }, { id: 'a', label: 'Duplicate' }], 'a')?.label).toBe('First');
  });
  it('bounds options without losing selected records beyond the first page or current search', () => {
    expect(boundedSelection(rows, rows, '11256')).toHaveLength(51);
    expect(boundedSelection(rows, rows, '11256').at(-1)).toBe(rows.at(-1));
    expect(boundedSelection([rows[0]!], rows, '11256')).toEqual([rows[0], rows[11256]]);
  });
  it('keeps the entire collection accessible and bounds even invalid configured limits', () => {
    expect(collectionPage(rows, 226).items).toHaveLength(7);
    expect(collectionPage(rows.filter(r => r.id === '11256'), 226).items).toEqual([rows[11256]]);
    expect(collectionPage(rows, 1, 10_000).items).toHaveLength(100);
    expect(collectionPage([], 999).start).toBe(0);
  });
});
