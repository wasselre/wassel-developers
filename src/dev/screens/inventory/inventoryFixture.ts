import { SEED_MODELS } from '@/data/seedModels';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import type { AppModel, AppRecord, ModelField, Profile, User } from '@/types';

/**
 * Synthetic data for the Projects & Inventory home on the design standard: labelled sample projects, units, offers
 * and reservations, no real company, contact or credential. Shared by the dev preview
 * (design-standard-inventory-preview.html) and the screen's tests.
 */
export type InventoryRole = 'manager' | 'viewer';
export type InventoryFixtureStatus = 'ready' | 'loading' | 'empty' | 'failed' | 'no-access';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const INVENTORY_USER_ID = id(1);
export const INVENTORY_PROJECT_IDS = [id(100), id(101), id(102), id(103)];
/** The reservation that ends first (in 5 hours), on unit A-101 of the first project. */
export const INVENTORY_FIRST_UNIT_ID = id(1_001);
/** How many units the sample holds, and how many are open for sale (available, under offer, requested). */
export const INVENTORY_UNITS = 24;

function access(role: InventoryRole, status: InventoryFixtureStatus): MyAccess {
  const permissions: Record<string, GrantScope> = status === 'no-access'
    ? {}
    : role === 'manager'
      ? { 'projects.view': 'all', 'projects.edit': 'all', 'prices.edit': 'all', 'partner_inventory.view': 'all', 'project_files.view': 'all' }
      : { 'projects.view': 'all' };
  const grant = (model: string) => ({ model, kind: 'inventory', view: 'projects.view', edit: 'projects.edit', delete: 'projects.delete', hidden: false, guarded: {} });
  return {
    user_id: INVENTORY_USER_ID,
    is_owner: false,
    kinds: [],
    model_grants: ['all_projects', 'units', 'offer_prices', 'reservations'].map(grant),
    workspaces: [{ id: id(30), kind: 'inventory', name_en: 'Projects & Inventory', name_ar: 'المشاريع والمخزون', member: true, can_configure: false, permissions }],
  };
}

function simpleModel(name: string, label: string, stamp: string, n: number): AppModel {
  return {
    id: id(n),
    name,
    label_ar: label,
    label_en: name,
    icon: 'file',
    color: '#6B4226',
    is_system: true,
    created_at: stamp,
    updated_at: stamp,
    card_config: { title_field_id: null, subtitle_field_id: null, badge_field_id: null, shown_field_ids: [] },
    maps_config: { enabled: false },
    schema: { sections: [] },
  } as unknown as AppModel;
}

export function buildInventoryFixture({ role = 'manager', status = 'ready', now = Date.now(), pmBuilding = false }: {
  role?: InventoryRole;
  status?: InventoryFixtureStatus;
  now?: number;
  /** Adds a private owner's building added from Property management: its own project, its units managed, not for sale. */
  pmBuilding?: boolean;
} = {}) {
  const stamp = new Date(now - 120 * 86_400_000).toISOString();
  const models = structuredClone(SEED_MODELS) as AppModel[];
  models.push(
    simpleModel('offer_prices', 'عروض الأسعار', stamp, 501),
    simpleModel('reservations', 'الحجوزات', stamp, 502),
    simpleModel('cities', 'المدن', stamp, 503),
    simpleModel('districts', 'الأحياء', stamp, 504),
  );
  const model = (name: string) => models.find((m) => m.name === name)!;
  // The construction stage the screen shows and filters by (the seed project model has no such field).
  const projects = model('all_projects');
  const stageField: ModelField = {
    id: id(600), name: 'construction_status', label_ar: 'حالة الإنشاء', label_en: 'Construction status', type: 'dropdown',
    required: false, order: 99, section_id: projects.schema.sections[0]!.id, width: 'half', show_in_table: false,
    options: [
      { id: id(601), value: 'off_plan', label_ar: 'على الخارطة', label_en: 'Off plan', color: null },
      { id: id(602), value: 'under_construction', label_ar: 'تحت الإنشاء', label_en: 'Under construction', color: null },
      { id: id(603), value: 'ready', label_ar: 'جاهز', label_en: 'Ready', color: null },
    ],
  } as unknown as ModelField;
  projects.schema.sections[0]!.fields.push(stageField);

  const records: Record<string, AppRecord[]> = Object.fromEntries(models.map((m) => [m.id, []]));
  const row = (name: string, n: number, data: Record<string, unknown>) => {
    const record = { id: id(n), model_id: model(name).id, data, created_at: stamp, updated_at: stamp, version: 1 } as AppRecord;
    records[record.model_id]!.push(record);
    return record;
  };
  const iso = (ms: number) => new Date(ms).toISOString();

  row('cities', 700, { name_ar: 'الرياض', name_en: 'Riyadh' });
  row('cities', 701, { name_ar: 'جدة', name_en: 'Jeddah' });
  row('districts', 710, { name_ar: 'حي تجريبي 1', name_en: 'Sample District 1' });
  row('districts', 711, { name_ar: 'حي تجريبي 2', name_en: 'Sample District 2' });
  row('districts', 712, { name_ar: 'حي تجريبي 3', name_en: 'Sample District 3' });

  if (status !== 'empty' && status !== 'failed') {
    const sample = [
      { name: 'مشروع تجريبي 1', city: id(700), district: id(710), stage: 'under_construction', handover: '2027-06-30', progress: 45 },
      { name: 'مشروع تجريبي 2', city: id(700), district: id(711), stage: 'ready', handover: '2026-03-15', progress: 100 },
      { name: 'مشروع تجريبي 3', city: id(701), district: id(712), stage: 'off_plan', handover: '2028-01-31', progress: null },
      { name: 'مشروع تجريبي 4', city: id(701), district: null, stage: 'under_construction', handover: null, progress: 20 },
    ];
    sample.forEach((p, index) => row('all_projects', 100 + index, {
      project_name: p.name,
      location: { city: p.city, ...(p.district ? { district: p.district } : {}) },
      construction_status: p.stage,
      ...(p.handover ? { handover_date: p.handover } : {}),
      ...(p.progress !== null ? { construction_progress: p.progress } : {}),
      description: `وصف تجريبي لـ${p.name}: شقق وفلل للبيع. بيانات للمعاينة فقط.`,
      project_location: index === 0 ? 'https://example.invalid/location' : undefined,
    }));
    // Units: the first project holds most of them, in every status, one without a price and one with an unknown status.
    const statuses = ['available', 'available', 'available', 'under_offer', 'requested_reservation', 'reserved', 'reserved', 'sold', 'sold', 'sold', 'blocked', 'available'];
    let unit = 1_001;
    const addUnit = (project: number, number: string, unitStatus: string, price: number | null) => row('units', unit++, {
      unit_number: number,
      project_id: INVENTORY_PROJECT_IDS[project],
      unit_status: unitStatus,
      ...(price !== null ? { total_price: price } : {}),
    });
    statuses.forEach((s, i) => addUnit(0, `A-${101 + i}`, s, i === 2 ? null : 950_000 + i * 25_000));
    ['available', 'reserved', 'sold', 'sold', 'available', 'under_offer'].forEach((s, i) => addUnit(1, `B-${201 + i}`, s, 1_400_000 + i * 50_000));
    ['available', 'available', 'blocked', 'mystery'].forEach((s, i) => addUnit(2, `C-${301 + i}`, s, 2_100_000));
    ['available', 'sold'].forEach((s, i) => addUnit(3, `D-${401 + i}`, s, 780_000));

    // Reservations: two ending within 3 days (in 5 hours and in 30 hours), one ending later, one already expired.
    row('reservations', 2_001, { unit_id: id(1_006), reservation_status: 'confirmed', expires_at: iso(now + 30 * 3_600_000) });
    row('reservations', 2_002, { unit_id: id(1_007), reservation_status: 'confirmed', expires_at: iso(now + 5 * 3_600_000) });
    row('reservations', 2_003, { unit_id: id(1_014), reservation_status: 'confirmed', expires_at: iso(now + 6 * 86_400_000) });
    row('reservations', 2_004, { unit_id: id(1_005), reservation_status: 'confirmed', expires_at: iso(now - 3_600_000) });
    // Offers: two sent and waiting, one accepted (not waiting), one on a sold unit (not open for sale).
    row('offer_prices', 3_001, { unit_id: id(1_004), offer_status: 'sent', valid_until: iso(now + 4 * 86_400_000) });
    row('offer_prices', 3_002, { unit_id: id(1_018), offer_status: 'sent', valid_until: iso(now + 2 * 86_400_000) });
    row('offer_prices', 3_003, { unit_id: id(1_001), offer_status: 'accepted', valid_until: iso(now + 4 * 86_400_000) });
    row('offer_prices', 3_004, { unit_id: id(1_008), offer_status: 'sent', valid_until: iso(now + 4 * 86_400_000) });
  }
  if (pmBuilding && status !== 'empty' && status !== 'failed') {
    // As app_private.pm_building_save and pm_unit_save write them (migration *_pm_buildings_in_inventory.sql).
    row('all_projects', 110, { project_name: 'عمارة تجريبية من إدارة الأملاك', project_id: 'م ش120', is_public: false, pm_managed: true, pm_building_id: id(4_000),
      location: { city: id(700) } });
    [['شقة 1', 1, '1', 140], ['شقة 2', 2, '1', 120], ['شقة 3', 3, '2', 150]].forEach(([name, number, floor, area], i) => row('units', 1_100 + i, {
      unit_name: name, unit_number: number, unit_code: `U-${String(43 + i).padStart(4, '0')}`, project_id: id(110), building_number: 'Y1', floor, unit_area: area,
      unit_status: 'managed', pm_managed: true, pm_unit_id: id(4_100 + i),
    }));
  }

  const users = [{ id: INVENTORY_USER_ID, name_ar: 'مستخدم تجريبي', name_en: 'Sample user' }]
    .map((user) => ({ ...user, email: 'sample@example.invalid', profile_id: id(10), role_assignments: [], is_active: true, created_at: stamp, updated_at: stamp })) as User[];
  const profile = { id: id(10), label_ar: 'عضو فريق', label_en: 'Team member', is_admin: false, is_system: false, model_permissions: [], created_at: stamp, updated_at: stamp } as Profile;
  const snapshotModels = ['units', 'all_projects', 'our_projects', 'offer_prices', 'reservations'];
  const snapshotRecords = () => models.filter((m) => snapshotModels.includes(m.name)).flatMap((m) => records[m.id] ?? []);

  return {
    models,
    records,
    users,
    profiles: [profile],
    currentUserId: INVENTORY_USER_ID,
    initialized: status !== 'loading',
    access: access(role, status),
    snapshotRecords,
    discountLimit: 5,
  };
}
