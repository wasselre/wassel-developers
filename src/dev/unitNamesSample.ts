import type { AppModel, AppRecord } from '@/types';

/**
 * ?names=buildings in a preview: the first project's units stand in two buildings and share numbers, one has only the
 * developer's code and one only ours, so every screen's unit name can be looked at (src/lib/projects/unitTitle.ts).
 */
const SAMPLE: Array<Record<string, unknown>> = [
  { unit_number: 105, building_number: 'A', developer_unit_code: 'JAW2-A05', unit_code: 'U-0200' },
  { unit_number: 105, building_number: 'B', developer_unit_code: 'JAW2-B05', unit_code: 'U-0201' },
  { unit_number: null, building_number: 'B', developer_unit_code: 'JAW2-B06', unit_code: 'U-0202' },
  { unit_number: null, building_number: null, developer_unit_code: null, unit_code: 'U-0203' },
  { unit_number: '12-A', building_number: 'A', developer_unit_code: null, unit_code: 'U-0204' },
];

export function sampleUnitNames(fixture: { models: AppModel[]; records: Record<string, AppRecord[]> }): void {
  if (new URLSearchParams(window.location.search).get('names') !== 'buildings') return;
  const id = fixture.models.find((model) => model.name === 'units')?.id;
  // A preview without units: the first saved options become units, with the name an old save gave them.
  if (id && !fixture.records[id]?.length) {
    const options = fixture.records[fixture.models.find((model) => model.name === 'client_property_options')?.id ?? ''] ?? [];
    const projects = fixture.records[fixture.models.find((model) => model.name === 'all_projects')?.id ?? ''] ?? [];
    fixture.records[id] = options.slice(0, SAMPLE.length).map((option, index) => {
      option.data = { ...option.data, source_type: 'unit', source_id: `55555555-0000-4000-8000-00000000000${index}`, source_name: `${String(projects[0]?.data.project_name)} — U-020${index}` };
      return { ...option, id: String(option.data.source_id), model_id: id, data: { project_id: projects[0]?.id, unit_status: 'available', bedrooms: 3, unit_area: 160, total_price: 1_200_000 } };
    });
  }
  const units = id ? fixture.records[id] ?? [] : [], project = units[0]?.data.project_id;
  units.filter((unit) => unit.data.project_id === project).forEach((unit, index) => { unit.data = { ...unit.data, ...SAMPLE[index % SAMPLE.length] }; });
}
