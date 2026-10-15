import { describe, expect, it, vi } from 'vitest';
import type { AppModel, AppRecord, ModelField } from '@/types';
import { buildRecordSearchText } from '@/lib/recordSearch';
import { createRecordsMemo, recordsReadsCurrent, trackRecordsReads, type RecordsMap } from './trackedRecords';

const field = (props: Partial<ModelField> & Pick<ModelField, 'id' | 'name' | 'type'>): ModelField =>
  ({ label_ar: props.name, label_en: props.name, required: false, order: 0, section_id: 's', width: 'full', show_in_table: true, ...props }) as ModelField;
const model = (id: string, name: string, fields: ModelField[]): AppModel =>
  ({ id, name, schema: { sections: [{ id: 's', label_ar: '', label_en: '', order: 0, is_base: true, fields }] } }) as unknown as AppModel;
const record = (id: string, model_id: string, data: Record<string, unknown>): AppRecord =>
  ({ id, model_id, data, created_at: '', updated_at: '' });

const projects = model('m-projects', 'projects', [field({ id: 'f-name', name: 'name', type: 'text' })]);
const clients = model('m-clients', 'clients', [
  field({ id: 'f-client', name: 'client_name', type: 'text' }),
  field({ id: 'f-project', name: 'project', type: 'lookup', lookup_model_id: 'm-projects', lookup_display_field: 'name' }),
]);
const chats = model('m-chats', 'chats', [field({ id: 'f-preview', name: 'preview', type: 'text' })]);
const models = [projects, clients, chats];

/** The search-index build RecordListPage runs, reduced to its records reads. */
const indexClients = (records: RecordsMap) =>
  new Map((records['m-clients'] ?? []).map((r) => [r.id, buildRecordSearchText(r, clients, { models, records })]));

describe('records read tracking', () => {
  it('notes the buckets read, and treats enumeration as reading everything', () => {
    const records: RecordsMap = { a: [], b: [] };
    const { view, reads } = trackRecordsReads(records);
    void view.a; void view.missing;
    expect([...reads.buckets.keys()]).toEqual(['a', 'missing']);
    expect(reads.whole).toBe(false);
    expect(recordsReadsCurrent(reads, records, { ...records, b: [] })).toBe(true);
    expect(recordsReadsCurrent(reads, records, { ...records, a: [] })).toBe(false);
    expect(recordsReadsCurrent(reads, records, { ...records, missing: [] })).toBe(false);
    void Object.keys(view);
    expect(reads.whole).toBe(true);
    expect(recordsReadsCurrent(reads, records, { ...records })).toBe(false);
    expect(recordsReadsCurrent(reads, records, records)).toBe(true);
  });

  it('reuses a search index across unrelated changes and rebuilds it, identically to a fresh build, when a lookup target changes', () => {
    const memo = createRecordsMemo<Map<string, string>>();
    const build = vi.fn(indexClients);
    let records: RecordsMap = {
      'm-clients': [record('c1', 'm-clients', { client_name: 'Ali', project: 'p1' })],
      'm-projects': [record('p1', 'm-projects', { name: 'Sunrise' })],
      'm-chats': [record('x1', 'm-chats', { preview: 'hello' })],
    };
    const first = memo(build, records, [clients, models]);
    expect(first.get('c1')).toContain('Sunrise');

    records = { ...records, 'm-chats': [...records['m-chats']!, record('x2', 'm-chats', { preview: 'new message' })] };
    expect(memo(build, records, [clients, models])).toBe(first);
    expect(build).toHaveBeenCalledTimes(1);
    expect(memo(build, records, [clients, models])).toEqual(indexClients(records));

    records = { ...records, 'm-projects': [record('p1', 'm-projects', { name: 'Moonrise' })] };
    const renamed = memo(build, records, [clients, models]);
    expect(build).toHaveBeenCalledTimes(2);
    expect(renamed.get('c1')).toContain('Moonrise');
    expect(renamed).toEqual(indexClients(records));

    expect(memo(build, records, [chats, models])).toEqual(renamed);
    expect(build).toHaveBeenCalledTimes(3);
  });
});
