import type { Person, Row, Unit } from '@/lib/propertyManagement/api';
import type { BuildingPage, BuildingRow, BuildingsApi, BuildingsOverview, Late, LeaseBrief, MoneyHidden, UnitPage } from '@/pages/PropertyManagement/properties/buildingsApi';

/**
 * Synthetic stand-in for «الأملاك» buildings first (app_pm_buildings_overview, app_pm_building, app_pm_unit_page and the
 * two edits), over the same live sample units and buildings as fixture.ts, so an edit shows everywhere the way the
 * database would answer it. Labelled sample data only: no real contacts, no credentials, no network.
 *   money: 'all' | 'permission' | 'rent_off'   amounts shown, or hidden with that reason
 *   access: 'manage' | 'view'                   whether the edits are offered
 *   stale: true                                 the first save of each edit meets someone else's change
 *   saveFails: true                             every edit is refused
 *   full: true                                  every building row carries TEST-length facts: long late days and
 *                                               amount, all three alert tags and a long place line, and the first
 *                                               a name longer than its cell (RV-SP-D1)
 */
export interface BuildingsCall { name: string; payload?: unknown }

export function buildingsFixture({ status, units, buildings, edits, access, money, stale, saveFails, agreements = true, full = false, tenancy = true }: {
  status: string; units: Unit[]; buildings: Row[]; edits: Row[]; access: 'manage' | 'view'; money: 'all' | MoneyHidden; stale: boolean; saveFails: boolean;
  /** Places (2026-12-06): the reader holds pm.agreements.view, so app_pm_building lists the agreements on its units;
   *  'missing': the key is held but no owner here has an agreement yet. */
  agreements?: boolean | 'missing';
  full?: boolean;
  /** Off (?tenancy=off): the reader holds no lease keys (pm_bf_tenancy false), so the lease card is not drawn. */
  tenancy?: boolean;
}): { api: BuildingsApi; calls: BuildingsCall[] } {
  const calls: BuildingsCall[] = [];
  const never = new Promise<never>(() => undefined);
  const refuse = (message: string) => Promise.reject(new Error(message));
  const gate = (): Promise<never> | null => (status === 'loading' ? never : status === 'failed' ? refuse('The preview could not load the buildings.')
    : status === 'no-access' ? refuse('permission_required: no access') : null);
  const moneyOn = money === 'all';
  const hidden: MoneyHidden = moneyOn ? null : (money as MoneyHidden);
  const manage = access === 'manage';
  // Leases, rent and repairs of the sample units (u2 is late; u1 has an urgent repair).
  const tenant = (id: string, name: string) => ({ id, name });
  const leases: Record<string, LeaseBrief> = {
    u1: { id: 'lease-1', number: 'L-2026-0101', status: 'active', starts_on: '2025-11-01', ends_on: '2026-12-31', ejar_number: null, annual_rent: 48000, payment_cycle: 'monthly', tenant: tenant('pa-t1', 'مستأجر تجريبي') },
    u2: { id: 'lease-2', number: 'L-2026-0142', status: 'active', starts_on: '2026-11-01', ends_on: '2027-10-31', ejar_number: '20261102', annual_rent: 54000, payment_cycle: 'monthly', tenant: tenant('pa-t2', 'مستأجرة تجريبية') },
  };
  const late: Record<string, Late> = { u2: { amount: 4500, leases: 1, days: 12 } };
  const repairs: Record<string, Array<{ id: string; title: string; urgency: string; status: string; created_at: string }>> = {
    u1: [{ id: 'maintenance-request-1', title: 'مكيف الصالة لا يبرد (تجريبي)', urgency: 'high', status: 'new', created_at: '2026-12-01T09:00:00+03:00' }],
  };
  const versions: Record<string, number> = {};
  const version = (id: string) => versions[id] ?? 1;
  const staleOnce = new Set<string>(stale ? ['building', 'unit', 'asking'] : []);
  // The units' asking rents (app_pm_units.asking_rent): u4 (vacant), u1 and u2 have one; the rest are not set.
  const asking: Record<string, { rent: number | null; at: string | null }> = {
    u4: { rent: 62000, at: '2026-11-20T10:00:00+03:00' },
    // Set before u1's lease was approved (2025-10-15): the next lease starts from that lease's rent, and the page says so.
    u1: { rent: 45000, at: '2025-06-01T10:00:00+03:00' },
    // Set after u2's lease was approved (2026-10-10) but before it started (2026-11-01): still current (RV-ASK-1).
    u2: { rent: 58000, at: '2026-10-20T10:00:00+03:00' },
  };
  // When each sample lease's current version was approved (app_pm_lease_versions.decided_at).
  const approvedAt: Record<string, string> = { u1: '2025-10-15T09:00:00+03:00', u2: '2026-10-10T09:00:00+03:00' };
  const ownUnits = units.filter((u) => u.occupancy);
  const noLate: Late = { amount: 0, leases: 0, days: 0 };
  const sumLate = (list: Unit[]): Late => list.reduce<Late>((acc, u) => {
    const l = late[u.id];
    return l ? { amount: acc.amount + l.amount, leases: acc.leases + l.leases, days: Math.max(acc.days, l.days) } : acc;
  }, { ...noLate });
  const preparing = (u: Unit) => u.occupancy !== 'occupied' && ['inspection_required', 'repair', 'cleaning'].includes(u.readiness);
  const counts = (list: Unit[]) => ({ units: list.length, occupied: list.filter((u) => u.occupancy === 'occupied').length,
    vacant: list.filter((u) => u.occupancy === 'vacant').length, unknown: list.filter((u) => u.occupancy === 'unknown').length, preparing: list.filter(preparing).length });
  const inBuilding = (id: string | null) => ownUnits.filter((u) => (u.building?.id ?? null) === id);

  const overview = async (): Promise<BuildingsOverview> => {
    calls.push({ name: 'overview' });
    const stop = gate(); if (stop) return stop;
    const rows: BuildingRow[] = buildings.map((b) => {
      const list = inBuilding(String(b.id));
      return { id: String(b.id), name: (b.name as string) ?? null, name_en: (b.name_en as string) ?? null, number: (b.number as string) ?? null,
        city: (b.city as string) ?? null, district: (b.district as string) ?? null, manager: (b.manager as Person | null) ?? null,
        late: moneyOn ? sumLate(list) : null, urgent: list.reduce((n, u) => n + (repairs[u.id] ?? []).filter((r) => ['emergency', 'high'].includes(r.urgency)).length, 0),
        ejar_missing: list.filter((u) => leases[u.id] && !leases[u.id]!.ejar_number).length, ...counts(list) };
    }).map((r, i) => (full ? { ...r, ...(i === 0 ? { name: 'مجمع الندى السكني التجريبي الكبير', name_en: 'Al Nada Residential Compound Sample' } : {}), district: 'حي الصحافة الشمالي التجريبي', city: 'الرياض', late: moneyOn ? { amount: 186050.75, leases: 13, days: 314 } : null,
      urgent: 12, ejar_missing: 11, preparing: 10, units: 110, occupied: 96, vacant: 14 } : r));
    const loose = inBuilding(null);
    if (loose.length) rows.push({ id: null, name: null, name_en: null, number: null, city: null, district: null, manager: null, late: moneyOn ? sumLate(loose) : null, urgent: 0, ejar_missing: 0, ...counts(loose) });
    return structuredClone({ totals: { ...counts(ownUnits), late: moneyOn ? sumLate(ownUnits) : null }, buildings: status === 'empty' ? [] : rows,
      can: { manage, money: moneyOn, tenancy: true, repairs: true, money_hidden_reason: hidden } });
  };

  const building = async (id: string | null): Promise<BuildingPage> => {
    calls.push({ name: 'building', payload: id });
    const stop = gate(); if (stop) return stop;
    const b = id === null ? null : buildings.find((x) => x.id === id);
    if (id !== null && !b) return refuse('building_not_found: This building is not available');
    const list = inBuilding(id);
    const owners = new Map<string, { party_id: string; name: string | null; units: number; labels: Array<{ id: string; label: string; share: number }> }>();
    for (const u of list) for (const o of u.owners) {
      const row = owners.get(o.party_id) ?? { party_id: o.party_id, name: o.name, units: 0, labels: [] };
      row.units += 1; row.labels.push({ id: u.id, label: u.label, share: o.share }); owners.set(o.party_id, row);
    }
    const lateAll = sumLate(list);
    return structuredClone({
      id: (b?.id as string) ?? null, name_ar: (b?.name as string) ?? null, name_en: (b?.name_en as string) ?? null, name: (b?.name as string) ?? null,
      number: (b?.number as string) ?? null, city: (b?.city as string) ?? null, district: (b?.district as string) ?? null, address: (b?.address as string) ?? null,
      common_areas: (b?.common_areas as BuildingPage['common_areas']) ?? (b ? [{ key: 'area_1', label_ar: 'المواقف', label_en: 'Parking' }, { key: 'area_2', label_ar: 'السطح', label_en: 'Roof' }] : null),
      manager: (b?.manager as Person | null) ?? null, manager_id: (b?.manager as Person | null)?.id ?? null, version: version(String(id)), updated_at: '2026-12-01T09:00:00+03:00',
      units: list.map((u) => ({ id: u.id, label: u.label, unit_number: u.unit_number, floor: u.floor, occupancy: u.occupancy, lease_state: u.lease_state, readiness: u.readiness,
        marketing: u.marketing, alerts: u.alerts, lease: leases[u.id] ?? null, late: moneyOn ? late[u.id] ?? noLate : null })),
      collection: moneyOn ? { month: '2026-12-01', due: list.filter((u) => leases[u.id]).length * 4500, collected: list.filter((u) => leases[u.id] && !late[u.id]).length * 4000, late: lateAll } : null,
      repairs: list.flatMap((u) => (repairs[u.id] ?? []).map((r) => ({ ...r, pm_unit_id: u.id, unit: u.label }))),
      owners: [...owners.values()], files: b ? [{ id: 'f1', file_id: 'file-1', kind: 'deed', name: 'صك تجريبي.pdf', added_at: '2026-10-01T09:00:00+03:00' }] : null,
      ejar: { leases: list.filter((u) => leases[u.id]).length, with_number: list.filter((u) => leases[u.id]?.ejar_number).length },
      // One active agreement per owner here (app_pm_building's `agreements`, null without pm.agreements.view).
      agreements: agreements === 'missing' && b ? [] : agreements && b ? [...owners.values()].map((o, i) => ({ id: `agr-${o.party_id}`, number: `MA-2026-00${i + 1}`, status: 'active', starts_on: '2026-01-01', ends_on: '2026-12-31',
        owner: { id: o.party_id, name: o.name }, units: o.units, fee: { basis: 'percent_collected', percent: 5, fixed: null }, pending_terms: 0 })) : null,
      can: { edit: manage && b !== null, add_unit: manage, history: b !== null, money: moneyOn, tenancy: true, repairs: true, files: b !== null, money_hidden_reason: hidden,
        agreements: agreements && b !== null, agreements_manage: agreements && manage && b !== null, attach: manage && b !== null },
    } as BuildingPage);
  };

  const unitPage = async (id: string): Promise<UnitPage> => {
    calls.push({ name: 'unitPage', payload: id });
    const stop = gate(); if (stop) return stop;
    const u = units.find((x) => x.id === id);
    if (!u) return refuse('unit_not_found: This unit is not available');
    const l = leases[u.id] ?? null;
    return structuredClone({
      id: u.id, version: u.version, label: u.label,
      building: (() => { const b = buildings.find((x) => x.id === u.building?.id); return b ? { id: String(b.id), name: (b.name_ar ?? b.name ?? null) as string | null, name_en: (b.name_en ?? null) as string | null } : null; })(),
      own: { label: u.inventory ? null : u.label, unit_number: u.unit_number, floor: u.floor, area: u.area, bedrooms: u.bedrooms, unit_type: u.unit_type, inventory: Boolean(u.inventory), building_id: u.building?.id ?? null },
      asking_rent: asking[u.id]?.rent ?? null, asking_rent_set_at: asking[u.id]?.at ?? null, last_starts_on: l?.starts_on ?? null, last_approved_at: l ? approvedAt[u.id] ?? null : null,
      lease: l, pending_lease: null, payments: moneyOn && l ? { ...(late[u.id] ?? noLate), lease_id: l.id, next_due: { due_on: '2027-01-01', amount: 4500 } } : null,
      repairs: { open: repairs[u.id] ?? [], last: repairs[u.id]?.length ? null : { id: 'maintenance-request-60', title: 'تسرب في الحمام (تجريبي)', status: 'completed', at: '2026-11-03T12:00:00+03:00' } },
      can: { edit: manage, building_page: true, tenancy, money: moneyOn, repairs: true, money_hidden_reason: hidden, lease_free: u.occupancy === 'vacant' && !l, asking_rent: manage },
    } as UnitPage);
  };

  const refuseFirstStale = (kind: 'building' | 'unit' | 'asking', apply: () => void) => {
    if (!staleOnce.has(kind)) return false;
    staleOnce.delete(kind);
    apply();
    return true;
  };

  const buildingEdit = async (payload: Row) => {
    calls.push({ name: 'buildingEdit', payload: structuredClone(payload) });
    if (saveFails) return refuse('preview_refused: The preview refused this save.');
    const id = String(payload.id);
    const b = buildings.find((x) => x.id === id);
    if (!b) return refuse('building_not_found: This building is not available');
    // Someone else changes the district first, once, when ?stale=1.
    if (refuseFirstStale('building', () => { b.district = 'حي تجريبي آخر'; versions[id] = version(id) + 1; })) return refuse('stale: Someone else changed this building');
    if (Number(payload.expected_version) !== version(id)) return refuse('stale: Someone else changed this building');
    const twin = buildings.find((x) => x.id !== id && String(payload.building_number ?? '') && x.number === payload.building_number);
    if (twin && String(payload.duplicate_reason ?? '').trim().length < 3) return refuse('possible_duplicate: 1 likely match(es); say why this one is new');
    const fields = ['name_ar', 'name_en', 'building_number', 'city', 'district', 'address'].filter((k) => String(payload[k] ?? '') !== String((k === 'name_ar' ? b.name : k === 'building_number' ? b.number : b[k]) ?? ''));
    Object.assign(b, { name: payload.name_ar || payload.name_en, name_en: payload.name_en || payload.name_ar, number: payload.building_number, city: payload.city, district: payload.district,
      address: payload.address, common_areas: payload.common_areas });
    for (const u of units) if (u.building?.id === id) Object.assign(u.building, { name: b.name, name_en: b.name_en, number: b.number });
    versions[id] = version(id) + 1;
    edits.unshift({ id: `edit-${Date.now()}`, at: new Date().toISOString(), action: 'building_updated', actor: { id: 'sample-manager', name: 'مدير أملاك تجريبي', name_en: 'Sample property manager' },
      entity: 'building', entity_id: id, details: { fields: [...fields, 'common_areas'] }, reason: null, source: 'app' });
    return { ok: true, id, version: version(id), fields };
  };

  const unitEdit = async (payload: Row) => {
    calls.push({ name: 'unitEdit', payload: structuredClone(payload) });
    if (saveFails) return refuse('preview_refused: The preview refused this save.');
    const u = units.find((x) => x.id === payload.id);
    if (!u) return refuse('unit_not_found: This unit is not available');
    if (refuseFirstStale('unit', () => { u.floor = '7'; u.version += 1; })) return refuse('stale: Someone else changed this unit');
    if (Number(payload.expected_version) !== u.version) return refuse('stale: Someone else changed this unit');
    const twin = units.find((x) => x.id !== u.id && x.building?.id === u.building?.id && payload.unit_number && x.unit_number === payload.unit_number);
    if (twin && String(payload.duplicate_reason ?? '').trim().length < 3) return refuse('possible_duplicate: 1 likely match(es); say why this one is new');
    const fields = ['label', 'unit_number', 'floor', 'area', 'bedrooms', 'unit_type'].filter((k) => String(payload[k] ?? '') !== String((u as unknown as Row)[k] ?? ''));
    Object.assign(u, { label: payload.label || u.label, unit_number: payload.unit_number || null, floor: payload.floor || null, area: payload.area ? Number(payload.area) : null,
      bedrooms: payload.bedrooms ? Number(payload.bedrooms) : null, unit_type: payload.unit_type || null, version: u.version + 1 });
    edits.unshift({ id: `edit-${Date.now()}`, at: new Date().toISOString(), action: 'unit_updated', actor: { id: 'sample-manager', name: 'مدير أملاك تجريبي', name_en: 'Sample property manager' },
      entity: 'unit', entity_id: u.id, details: { fields }, reason: null, source: 'app' });
    return { ok: true, id: u.id, version: u.version, fields };
  };

  // app_pm_unit_asking_rent_set: the same refusals (stale, asking_rent_invalid), version and history row as the database.
  const askingRentSet = async (payload: Row) => {
    calls.push({ name: 'askingRentSet', payload: structuredClone(payload) });
    if (saveFails) return refuse('preview_refused: The preview refused this save.');
    const u = units.find((x) => x.id === payload.id);
    if (!u) return refuse('unit_not_found: This unit is not available');
    if (refuseFirstStale('asking', () => { asking[u.id] = { rent: 70000, at: new Date().toISOString() }; u.version += 1; })) return refuse('stale: Someone else changed this; reload it first');
    if (Number(payload.expected_version) !== u.version) return refuse('stale: Someone else changed this; reload it first');
    if (!('asking_rent' in payload)) return refuse('asking_rent_invalid: Send the asking rent, or an empty value to clear it');
    const raw = String(payload.asking_rent ?? '').trim();
    const rent = raw === '' ? null : Number(raw);
    if (rent !== null && (!/^\d+(\.\d{1,2})?$/.test(raw) || !(rent > 0) || rent >= 1e12)) return refuse('asking_rent_invalid: Write a positive yearly rent with halala precision');
    const before = asking[u.id]?.rent ?? null;
    if (rent !== before) {
      asking[u.id] = { rent, at: rent === null ? null : new Date().toISOString() };
      u.version += 1;
      edits.unshift({ id: `edit-${Date.now()}`, at: new Date().toISOString(), action: 'asking_rent_changed', actor: { id: 'sample-manager', name: 'مدير أملاك تجريبي', name_en: 'Sample property manager' },
        entity: 'unit', entity_id: u.id, details: { from: before, to: rent }, reason: null, source: 'app' });
    }
    return { ok: true, id: u.id, version: u.version, asking_rent: asking[u.id]?.rent ?? null, asking_rent_set_at: asking[u.id]?.at ?? null };
  };

  // app_pm_building_setup: records what was sent and answers as the database does; the new building opens as the first
  // preview building (the preview keeps no new rows).
  const buildingSetup = async (payload: Row) => {
    calls.push({ name: 'buildingSetup', payload: structuredClone(payload) });
    if (saveFails) return refuse('preview_refused: The preview refused this save.');
    const list = Array.isArray(payload.units) ? payload.units as Row[] : [];
    const agreement = payload.agreement as Row | undefined;
    return { ok: true, building_id: buildings[0]?.id ?? 'b1', owner_party_id: (payload.owner as Row | undefined)?.party_id ?? (payload.owner ? 'new-owner' : undefined),
      units: list.map((u, i) => ({ id: `new-unit-${i + 1}`, label: u.label })), ...(agreement ? { agreement_id: 'new-agreement', agreement_status: agreement.approve ? 'active' : 'draft' } : {}) };
  };

  return { api: { overview, building: (id) => building(id ?? null), unitPage, buildingEdit, unitEdit, askingRentSet, buildingSetup }, calls };
}
