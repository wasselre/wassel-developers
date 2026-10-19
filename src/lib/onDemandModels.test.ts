import { describe, expect, it } from 'vitest';
import { beginDeleteWindow, mergeLoadedRows, noteRecordDeleted } from '@/lib/onDemandModels';
import { fallbackReadModelIds } from '@/lib/modelReads';
import type { AppModel, AppRecord } from '@/types';

const rec = (id: string, version: number, updated_at = '2026-10-19T08:00:00+00:00'): AppRecord =>
  ({ id, model_id: 'options', data: { v: version }, created_at: updated_at, updated_at, version }) as AppRecord;

describe('mergeLoadedRows (a model loaded after the first paint)', () => {
  it('is the snapshot when the store held nothing', () => {
    expect(mergeLoadedRows(undefined, [rec('a', 1), rec('b', 1)], new Set()).map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('keeps a realtime row the store holds at a newer version, and the snapshot row otherwise', () => {
    const out = mergeLoadedRows([rec('a', 3), rec('b', 1)], [rec('a', 2), rec('b', 2)], new Set());
    expect(out.map((r) => [r.id, r.version])).toEqual([['a', 3], ['b', 2]]);
  });

  it('adds rows inserted after the snapshot was read', () => {
    const out = mergeLoadedRows([rec('new', 1)], [rec('a', 1)], new Set());
    expect(out.map((r) => r.id)).toEqual(['a', 'new']);
  });

  it('never brings back a row deleted while the load ran', () => {
    const w = beginDeleteWindow();
    noteRecordDeleted('gone');
    w.end();
    noteRecordDeleted('after'); // outside the window: not collected
    expect(w.deleted.has('gone')).toBe(true);
    expect(w.deleted.has('after')).toBe(false);
    const out = mergeLoadedRows([], [rec('gone', 1), rec('kept', 1)], w.deleted);
    expect(out.map((r) => r.id)).toEqual(['kept']);
  });
});

const field = (f: Record<string, unknown>) => ({ id: f.name, label_ar: '', label_en: '', order: 0, section_id: 's', required: false, ...f });
const model = (id: string, name: string, fields: Record<string, unknown>[]): AppModel =>
  ({ id, name, schema: { sections: [{ id: 's', fields: fields.map(field) }] } }) as unknown as AppModel;

describe('fallbackReadModelIds (what a save reads besides its own model)', () => {
  it('lists the targets of lookups used as fallback sources, and nothing else', () => {
    const visits = model('m-visits', 'visits', [
      { name: 'client_id', type: 'lookup', lookup_model_id: 'm-clients' },
      { name: 'office', type: 'lookup', lookup_model_id: 'm-offices' },
      { name: 'office_name', type: 'text', fallback_source_field_id: 'office' },
    ]);
    expect(fallbackReadModelIds(visits)).toEqual(['m-offices']);
    expect(fallbackReadModelIds(model('m', 'plain', [{ name: 'x', type: 'text' }]))).toEqual([]);
  });
});
