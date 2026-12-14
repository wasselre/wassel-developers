import type { PmApi, Person, Portfolio, PropertyMatch, Row, SoldBuyer, Unit, UnitDetail, UnitViewers } from '@/lib/propertyManagement/api';

/**
 * Synthetic data for the Properties screen («الأملاك») preview and its rendered check. Labelled sample buildings,
 * units and people only: no real contacts, no credentials. The stand-in keeps its changes in memory, so a state step
 * or a new unit shows on the screen the way the database would answer it.
 */
export type PropertyStatus = 'ready' | 'loading' | 'empty' | 'failed' | 'no-access';
export type PropertyAccess = 'manage' | 'view';

export const ME: Person = { id: 'sample-manager', name: 'مدير أملاك تجريبي', name_en: 'Sample property manager' };
const COLLEAGUE: Person = { id: 'sample-colleague', name: 'زميل تجريبي', name_en: 'Sample colleague' };
const BUILDINGS: Row[] = [
  { id: 'b1', name: 'برج تجريبي', name_en: 'Sample Tower', number: 'B1', district: 'حي تجريبي', city: 'الرياض', manager: ME, units: 3 },
  { id: 'b2', name: 'مبنى تجريبي ب', name_en: 'Sample Building B', number: 'B2', district: 'حي تجريبي', city: 'الرياض', manager: null, units: 1 },
];
const B1 = { id: 'b1', name: 'برج تجريبي', name_en: 'Sample Tower', number: 'B1' };
const B2 = { id: 'b2', name: 'مبنى تجريبي ب', name_en: 'Sample Building B', number: 'B2' };

function unit(id: string, label: string, s: Partial<Unit>): Unit {
  return {
    id, label, unit_number: id.replace('u', '1'), floor: '2', area: 120, bedrooms: 3, unit_type: 'شقة',
    building: B1, project: { id: 'p1', name: 'مشروع تجريبي' }, inventory: null,
    occupancy: 'vacant', lease_state: 'none', readiness: 'ready', marketing: 'published', keys_with: 'office',
    manager: ME, owners: [{ ownership_id: `o-${id}`, party_id: 'pa', name: 'مالك تجريبي', share: 100, since: '2026-01-01', until: null }],
    agreement: { id: 'a1', number: 'MA-001', terms: null }, alerts: [], version: 1, ...s,
  };
}

function seedUnits(): Unit[] {
  return [
    unit('u1', 'شقة تجريبية 12', { occupancy: 'occupied', lease_state: 'ended', readiness: 'inspection_required', marketing: 'withdrawn', keys_with: 'tenant', alerts: ['move_out_open'] }),
    unit('u2', 'NT-101', { inventory: { id: 'inv2', code: 'NT-101', sales_status: 'sold' }, occupancy: 'occupied', lease_state: 'active', readiness: 'ready', marketing: 'withdrawn', keys_with: 'tenant', owners: [], alerts: ['no_owner'] }),
    unit('u3', 'فيلا تجريبية 7', { building: null, project: null, occupancy: 'unknown', readiness: 'inspection_required', marketing: 'not_authorised', keys_with: 'unknown', owners: [], agreement: null, manager: null,
      alerts: ['no_manager', 'no_owner', 'no_agreement', 'occupancy_unknown'] }),
    unit('u4', 'وحدة تجريبية 5', {}),
    unit('u5', 'وحدة تجريبية 9', { building: B2, marketing: 'approved', manager: COLLEAGUE }),
  ];
}

/** What stops ready, approve and publish, as pm_state_blockers names it (maintenance migration). u1's move-out is open. */
function blockersOf(u: Unit): UnitDetail['blockers'] {
  const moveOut = u.id === 'u1';
  const canMarket = u.agreement !== null && u.id !== 'u1';
  return {
    ready: [...(u.occupancy !== 'vacant' ? ['not_vacant'] : []), ...(['office', 'owner'].includes(u.keys_with) ? [] : ['keys_not_returned']),
      ...(moveOut ? ['move_out_open', 'move_out_inspection_missing'] : [])],
    approve: u.agreement === null ? ['no_agreement'] : canMarket ? [] : ['no_marketing_authority'],
    publish: [...(['approved', 'paused'].includes(u.marketing) ? [] : ['not_approved_for_marketing']), ...(u.occupancy !== 'vacant' ? ['not_vacant'] : []),
      ...(u.readiness !== 'ready' ? ['not_ready'] : []), ...(moveOut ? ['move_out_open'] : []), ...(canMarket ? [] : ['no_marketing_authority'])],
  };
}

const ALL_CAN = { manage: true, states: true, marketing: true, ownership: true, history: true };
const NO_CAN = { manage: false, states: false, marketing: false, ownership: false, history: false };

/** Everything the screen asked the stand-in to save, for the rendered check. */
export interface Asked { property: Array<{ action: string; payload: Row }>; portfolio: Row[] }

export function buildPropertyApi({ status = 'ready', access = 'manage', saveFails = false, manyBuildings = false, twinUnits = false }: {
  status?: PropertyStatus; access?: PropertyAccess; saveFails?: boolean; manyBuildings?: boolean; twinUnits?: boolean;
} = {}): { api: PmApi; asked: Asked; units: Unit[]; buildings: Row[]; edits: Row[] } {
  // ?units=twins: 40 more units, each name in both buildings («شقة 201» twice), so the units table scrolls on a computer
  // and back has to find the opened unit by its id, not its name (RV-451-1).
  const twins = twinUnits ? Array.from({ length: 40 }, (_, i) => unit(`ut${i}`, `شقة ${200 + Math.floor(i / 2) + 1}`, { building: i % 2 ? B2 : B1 })) : [];
  const units = status === 'empty' ? [] : [...seedUnits(), ...twins];
  const buildings = manyBuildings
    ? [...BUILDINGS, ...Array.from({ length: 8 }, (_, i) => ({ id: `bx${i}`, name: `مبنى تجريبي ${i + 3}`, name_en: `Sample building ${i + 3}`, number: `B${i + 3}`, manager: null, units: 0 }))]
    : BUILDINGS;
  const can = access === 'view' ? NO_CAN : ALL_CAN;
  const asked: Asked = { property: [], portfolio: [] };
  // History entries the buildings-first stand-in adds after an edit (building_updated / unit_updated).
  const edits: Row[] = [];
  const ownership: Record<string, Row[]> = Object.fromEntries(units.map((u) => [u.id, u.owners.map((o) => ({ id: o.ownership_id, name: o.name, share: o.share, since: o.since, until: null }))]));
  const never = new Promise<never>(() => undefined);
  const refuse = (message: string) => Promise.reject(new Error(message));
  const find = (id: string) => units.find((u) => u.id === id);

  const portfolio = async (filters: Row): Promise<Portfolio> => {
    asked.portfolio.push(filters);
    if (status === 'loading') return never;
    if (status === 'failed') return refuse('The preview could not load the units.');
    if (status === 'no-access') return refuse('permission_required: no access');
    const q = String(filters.q ?? '').trim().toLowerCase();
    const picked = units.filter((u) => (!filters.occupancy || u.occupancy === filters.occupancy) && (!filters.readiness || u.readiness === filters.readiness)
      && (!filters.marketing || u.marketing === filters.marketing) && (!filters.lease_state || u.lease_state === filters.lease_state)
      && (!filters.building || u.building?.id === filters.building)
      && (!q || `${u.label} ${u.building?.name ?? ''} ${u.project?.name ?? ''} ${u.unit_number ?? ''}`.toLowerCase().includes(q)));
    const tally = (k: 'occupancy' | 'readiness' | 'marketing' | 'lease_state') => units.reduce<Record<string, number>>((acc, u) => ({ ...acc, [u[k]]: (acc[u[k]] ?? 0) + 1 }), {});
    return structuredClone({
      total: picked.length, units: picked, buildings,
      counts: { total: units.length, occupancy: tally('occupancy'), readiness: tally('readiness'), marketing: tally('marketing'), lease_state: tally('lease_state') },
      can,
    });
  };

  const detail = async (id: string): Promise<UnitDetail> => {
    const u = find(id);
    if (!u) return refuse('unit_not_found: This unit is not available');
    return structuredClone({
      ...u, building_id: u.building?.id ?? null, own_manager_id: u.manager?.id ?? null,
      ownership_history: ownership[id] ?? [], agreements: [], files: [],
      blockers: blockersOf(u),
      can,
    } as UnitDetail);
  };

  const property = async (action: string, payload: Row): Promise<Row> => {
    asked.property.push({ action, payload: structuredClone(payload) });
    // A coded refusal without words of its own, as a database rule nobody worded yet would answer.
    if (saveFails) return refuse('preview_refused: The preview refused this save.');
    const u = payload.pm_unit_id ? find(String(payload.pm_unit_id)) : undefined;
    // The database refuses a state its blockers stop (pm_state_change → pm_state_blockers).
    const gate = u && action === 'state_set' && payload.field === 'readiness' && payload.value === 'ready' ? blockersOf(u).ready
      : u && action === 'marketing_set' && payload.value === 'approved' ? blockersOf(u).approve
        : u && action === 'marketing_set' && payload.value === 'published' ? blockersOf(u).publish : [];
    if (gate.length) return refuse(`state_blocked: ${gate.join(',')}`);
    if (action === 'state_set' && u && payload.field === 'occupancy') u.alerts = u.alerts.filter((a) => a !== 'occupancy_unknown');
    if (action === 'state_set' && u && payload.field === 'keys_with') u.keys_with = payload.value as Unit['keys_with'];
    if (action === 'state_set' && u) Object.assign(u, { [String(payload.field)]: payload.value });
    if (action === 'marketing_set' && u) u.marketing = payload.value as Unit['marketing'];
    if (action === 'unit_assign' && u) {
      const b = BUILDINGS.find((x) => x.id === payload.building_id);
      u.building = b ? (b.id === 'b1' ? B1 : B2) : null;
      u.manager = payload.manager_user_id === ME.id ? ME : payload.manager_user_id === COLLEAGUE.id ? COLLEAGUE : ((b?.manager as Person | null) ?? null);
      u.alerts = u.alerts.filter((a) => a !== 'no_manager' || !u.manager);
    }
    if ((action === 'ownership_add' || action === 'buyer_owner_add') && u) {
      const name = action === 'buyer_owner_add' ? 'مشترية تجريبية' : 'مالك تجريبي';
      const row = { id: `o${Date.now()}`, name, share: Number(payload.share), since: String(payload.effective_from), until: null };
      ownership[u.id] = [row, ...(ownership[u.id] ?? [])];
      u.owners = [...u.owners, { ownership_id: String(row.id), party_id: 'pa', name, share: row.share, since: row.since, until: null }];
      u.alerts = u.alerts.filter((a) => a !== 'no_owner');
    }
    if (action === 'ownership_end' && u) {
      ownership[u.id] = (ownership[u.id] ?? []).map((o) => (o.id === payload.ownership_id ? { ...o, until: new Date().toISOString().slice(0, 10), end_reason: payload.reason } : o));
      u.owners = u.owners.filter((o) => o.ownership_id !== payload.ownership_id);
    }
    if (action === 'unit_save') {
      const label = payload.inventory_unit_id ? 'NT-109' : String(payload.label);
      const id = `u${units.length + 1}`;
      // A new unit starts as the database makes it: occupancy and keys unknown, needing inspection, not authorised.
      const manager = payload.manager_user_id === ME.id ? ME : null;
      units.push(unit(id, label, { building: payload.building_id === 'b2' ? B2 : payload.building_id === 'b1' ? B1 : null, manager, owners: [], agreement: null,
        occupancy: 'unknown', keys_with: 'unknown', readiness: 'inspection_required', marketing: 'not_authorised',
        alerts: [...(manager ? [] : ['no_manager']), 'no_owner', 'no_agreement', 'occupancy_unknown'] }));
      ownership[id] = [];
      return { id };
    }
    return { ok: true };
  };

  const matches = async (kind: 'building' | 'unit', fields: Row): Promise<PropertyMatch[]> => {
    const words = `${String(fields.name_ar ?? '')} ${String(fields.name_en ?? '')} ${String(fields.label ?? '')} ${String(fields.building_number ?? '')}`.toLowerCase();
    if (kind === 'building' && /تجريبي|sample|b1/.test(words)) return [
      { kind: 'building', id: 'b1', name: 'برج تجريبي', name_en: 'Sample Tower', number: 'B1', district: 'حي تجريبي', city: 'الرياض', why: 'name_district', visible: true },
      { kind: 'building', why: 'building_number', visible: false }];
    if (kind === 'unit' && /12/.test(words)) return [{ kind: 'unit', id: 'u1', label: 'شقة تجريبية 12', unit_number: '12', building: B1, why: 'unit_number', visible: true }];
    return [];
  };

  const viewers = async (): Promise<UnitViewers> => ({ manager: null, from_building: false, everyone: false, you_see: true, people: [
    { ...ME, system_owner: false }, { id: 'sample-owner', name: 'مالك النظام التجريبي', name_en: 'Sample system owner', system_owner: true }] });

  const soldBuyer = async (inv: string): Promise<SoldBuyer> => (inv === 'inv2' || inv === 'inv9'
    ? { found: true, visible: true, client: { id: 'c1', name: 'مشترية تجريبية', phone: '0550000102' }, sold_on: '2026-10-01', from: '2026-10-01', party: null, owner: units.some((u) => u.inventory?.id === inv && u.owners.length > 0),
      phone_match: inv === 'inv2' ? { id: 'pt', name: 'شخص تجريبي', linked_elsewhere: false } : null, owners: [], free_share: 100, can: { add: true } }
    : { found: false });

  const unused = (name: string) => () => refuse(`The properties preview has no ${name}.`);
  const api = new Proxy({
    portfolio, unit: detail, property, staff: async () => [ME, COLLEAGUE],
    inventorySearch: async () => [
      { id: 'inv9', code: 'NT-109', number: '109', project: 'مشروع تجريبي', sales_status: 'sold', managed: false },
      { id: 'inv2', code: 'NT-101', number: '101', project: 'مشروع تجريبي', sales_status: 'sold', managed: true }],
    propertyMatches: matches, unitViewers: viewers, soldBuyer,
    parties: async () => ({ total: 2, can: {}, parties: [{ id: 'pa', name: 'مالك تجريبي', phone: '0550000103' }, { id: 'pb', name: 'مالكة تجريبية', phone: '0550000104' }] }),
    history: async (entity: string, id: string) => [
      ...edits.filter((e) => e.entity === entity && e.entity_id === id),
      { id: 'h1', at: '2026-11-10T09:12:00+03:00', action: 'occupancy_changed', actor: ME, reason: entity === 'building' ? 'تحديث تجريبي للمبنى' : 'فحص تجريبي في الموقع', source: 'app' },
      { id: 'h2', at: '2026-10-02T16:30:00Z', action: 'unit_created', actor: null, reason: null, source: 'import' }],
  } as Partial<PmApi>, { get: (target, name) => (typeof name !== 'string' || name in target ? target[name as keyof PmApi] : unused(name)) }) as PmApi;
  // The live units and buildings, for the buildings-first stand-in (buildingsFixture.ts) to read and edit the same rows.
  return { api, asked, units, buildings, edits };
}
