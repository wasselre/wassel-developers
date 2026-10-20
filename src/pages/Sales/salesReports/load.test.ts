import { expect, it } from 'vitest';
import { salesDataFromRecords } from './load';
import { REPORT_MODELS } from './metrics';
import type { AppModel, AppRecord } from '@/types';

const models = REPORT_MODELS.map(name => ({ id: `m-${name}`, name })) as AppModel[];
const row = (id: string, modelId: string, data: Record<string, unknown>): AppRecord =>
  ({ id, model_id: modelId, data, created_at: '2026-10-20T00:00:00Z', updated_at: '2026-10-20T00:00:00Z', version: 3 }) as AppRecord;

it('projects the records in memory to the report fields, in id order, with null for an absent field', () => {
  const clients = Array.from({ length: 1105 }, (_, i) => row(`00000000-0000-0000-0000-${String(1104 - i).padStart(12, '0')}`, 'm-clients', {
    client_name: `Client ${1104 - i}`, client_stage: 'جديد', notes: [{ id: 'n', text: 'not part of the report' }], source_import: { big: true },
  }));
  const data = salesDataFromRecords(models, { 'm-clients': clients });
  expect(data.clients).toHaveLength(1105);
  expect(data.clients[0]!.id).toBe('00000000-0000-0000-0000-000000000000');
  expect(data.clients[1104]!.data.client_name).toBe('Client 1104');
  expect(data.clients[1104]!.data).not.toHaveProperty('notes');
  expect(data.clients[1104]!.data).not.toHaveProperty('source_import');
  expect(data.clients[1104]!.data.client_owner).toBeNull();
  expect(data.clients[1104]).toMatchObject({ model_id: 'm-clients', created_at: '', updated_at: '' });
  expect(data.followups).toEqual([]);
  // The store's own rows are left untouched.
  expect(clients[0]!.data).toHaveProperty('notes');
});

it('refuses rather than counting when a report model is missing', () => {
  expect(() => salesDataFromRecords(models.filter(m => m.name !== 'visits'), {})).toThrow('Sales model unavailable: visits');
});
