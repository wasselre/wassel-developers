import { describe, expect, it } from 'vitest';
import { countRelatedByModelName, fieldBySlug, resolveClientView } from './clientView';
import { clientPaginationFixture } from '@/dev/clientPaginationFixture';

describe('client resolver indexes', () => {
  it('reads related records once per snapshot instead of once per client', () => {
    const fixture = clientPaginationFixture();
    const ctx = { ...fixture, language: 'ar' as const };
    let reads = 0;
    for (const row of fixture.records[fixture.model('followups').id]!) {
      const data = row.data;
      Object.defineProperty(row, 'data', { get() { reads++; return data; } });
    }
    const start = performance.now();
    const views = fixture.records[fixture.model('clients').id]!.map(row => resolveClientView(row, ctx));
    expect(views).toHaveLength(11_257);
    expect(views.every(view => view.counts.followups === 1)).toBe(true);
    expect(reads).toBeLessThan(25_000);
    console.log(`Resolved ${views.length} clients / 12115 options in ${Math.round(performance.now() - start)} ms; related data reads: ${reads}`);
  });
  it('counts scalar and array references once, and invalidates on saves and schema changes', () => {
    const fixture = clientPaginationFixture(2);
    const ctx = { ...fixture, language: 'ar' as const };
    const rows = fixture.records[fixture.model('followups').id]!;
    const clientId = fixture.id(1000);
    expect(countRelatedByModelName(ctx, clientId, 'followups')).toBe(1);
    const model = fixture.model('followups');
    const schemaModel = { ...model, schema: { sections: [{ ...model.schema.sections[0]!, fields: [
      { id: 'l1', name: 'client_id', type: 'lookup' as const, lookup_model_id: fixture.model('clients').id },
      { id: 'l2', name: 'other_client', type: 'lookup' as const, lookup_model_id: fixture.model('clients').id },
    ] }] } } as typeof model;
    const changedRows = [{ ...rows[0]!, data: { client_id: [clientId, clientId], other_client: clientId } },
      { ...rows[1]!, data: { client_id: clientId } }];
    const changed = { ...ctx, models: ctx.models.map(m => m.id === model.id ? schemaModel : m), records: { ...ctx.records, [model.id]: changedRows } };
    expect(countRelatedByModelName(changed, clientId, 'followups')).toBe(2);
    expect(countRelatedByModelName({ ...changed, records: { ...changed.records, [model.id]: [] } }, clientId, 'followups')).toBe(0);
    expect(countRelatedByModelName({ ...ctx, models: ctx.models.map(m => m.id === model.id ? { ...m, schema: { sections: [] } } : m) }, clientId, 'followups')).toBeNull();
    expect(countRelatedByModelName(ctx, clientId, 'missing')).toBeNull();
    expect(fieldBySlug(schemaModel, 'other_client')?.id).toBe('l2');
    expect(fieldBySlug(model, 'other_client')).toBeNull();
  });
  it('reads a status the process wrote in Arabic in the person’s language', () => {
    const fixture = clientPaginationFixture(1), row = fixture.records[fixture.model('clients').id]![0]!;
    const client = { ...row, data: { ...row.data, client_status: 'جديد' } };
    expect(resolveClientView(client, { ...fixture, language: 'en' }).statusLabel).toBe('New');
    expect(resolveClientView(client, { ...fixture, language: 'ar' }).statusLabel).toBe('جديد');
  });
  it('refreshes target names after records change and uses the option snapshot only when missing', () => {
    const fixture = clientPaginationFixture(1);
    const ctx = { ...fixture, language: 'ar' as const };
    const client = fixture.records[fixture.model('clients').id]![0]!;
    const projectModel = fixture.model('all_projects');
    const projects = fixture.records[projectModel.id]!;
    expect(resolveClientView(client, ctx).preferredProjects[0]?.name).toBe('مشروع تجريبي 1');
    expect(resolveClientView(client, { ...ctx, records: { ...ctx.records, [projectModel.id]: projects.map(p => ({ ...p, data: { ...p.data, project_name: 'Updated' } })) } }).preferredProjects[0]?.name).toBe('Updated');
    expect(resolveClientView(client, { ...ctx, records: { ...ctx.records, [projectModel.id]: [] } }).preferredProjects[0]?.name).toBe('مشروع تجريبي 1');
  });
});
