import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PmApiContext, type PmApi } from '@/lib/propertyManagement/api';
import type { QuickAddConfig, QuickAddContext } from '@/components/ui/standard/QuickAdd';
import { typedOwner, usePmBuildingQuickAdd, usePmPartyQuickAdd, usePmRequestOwnerQuickAdd, usePmUnitQuickAdd, type PmPartyRole } from './pmQuickAdd';

const access = vi.hoisted(() => ({ allowed: new Set<string>(['pm.parties.manage', 'pm.properties.manage']) }));
vi.mock('@/stores/appStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/appStore')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAppStore.getState>) => unknown) => {
    const state = { ...actual.useAppStore.getState(), language: 'ar' };
    return selector ? selector(state as never) : state;
  }, actual.useAppStore);
  return { ...actual, useAppStore: hook };
});
vi.mock('@/lib/access/useAccess', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/access/useAccess')>()), useHas: (_kind: string, key: string) => access.allowed.has(key) }));

let renderer: ReactTestRenderer | null = null;
beforeEach(() => {
  access.allowed = new Set(['pm.parties.manage', 'pm.properties.manage']);
  vi.stubGlobal('window', { ...globalThis, matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }), setTimeout, clearTimeout });
});
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = null; vi.unstubAllGlobals(); });

const nodes = () => ({ focus: vi.fn(), scrollIntoView: vi.fn() });
const textOf = () => JSON.stringify(renderer!.toJSON());
const button = (text: string) => renderer!.root.findAll((node) => node.type === 'button' && node.findAll((child) => typeof child.children?.[0] === 'string' && String(child.children[0]).includes(text)).length > 0)[0]!;
const press = (text: string) => act(async () => { button(text).props.onClick(); for (let i = 0; i < 5; i++) await Promise.resolve(); });
const inputs = () => renderer!.root.findAll((node) => node.type === 'input');
const typeInto = (index: number, value: string) => act(async () => { inputs()[index]!.props.onChange({ target: { value }, currentTarget: { value } }); });

function fakeApi(overrides: Partial<PmApi> = {}): PmApi {
  return new Proxy({ parties: vi.fn(async () => ({ total: 0, parties: [], can: { manage: true } })), ...overrides } as Record<string, unknown>, {
    get: (target, key) => (key in target ? target[key as string] : vi.fn(async () => { throw new Error(`unexpected ${String(key)}`); })),
  }) as unknown as PmApi;
}

/** Draws the hook's short form for a typed query, as SearchPicker would. */
function draw(useConfig: () => QuickAddConfig, api: PmApi, query: string) {
  const context: QuickAddContext = { query, done: vi.fn(), back: vi.fn() };
  let config: QuickAddConfig | null = null;
  function Host() { config = useConfig(); return config.allowed ? <>{config.form(context)}</> : <p>{config.deniedReason}</p>; }
  act(() => { renderer = create(<PmApiContext.Provider value={api}><Host /></PmApiContext.Provider>, { createNodeMock: nodes }); });
  return { context, config: () => config! };
}

describe('person quick add', () => {
  it.each<[PmPartyRole, string]>([['owner', 'إضافة مالك جديد'], ['tenant', 'إضافة مستأجر جديد'], ['contractor', 'إضافة مقاول جديد'], ['supplier', 'إضافة مورد جديد']])(
    '%s has its own add line', (role, label) => {
      const { config } = draw(() => usePmPartyQuickAdd(role), fakeApi(), 'x');
      expect(config().addLabel).toBe(label);
    });

  it('follows pm.parties.manage and names the permission when it is missing', () => {
    access.allowed = new Set();
    const { config } = draw(() => usePmPartyQuickAdd('owner'), fakeApi(), 'سالم');
    expect(config().allowed).toBe(false);
    expect(config().deniedReason).toContain('إضافة الأشخاص وتعديلهم');
  });

  it('a contractor is saved with its specialty and as a contractor, then selected', async () => {
    const partyAction = vi.fn(async () => ({ ok: true, id: 'p-1', version: 1 }));
    const onCreated = vi.fn(async () => undefined);
    const { context } = draw(() => usePmPartyQuickAdd('contractor', { onCreated }), fakeApi({ partyAction }), 'مؤسسة الإتقان');
    expect(inputs()[0]!.props.value).toBe('مؤسسة الإتقان');
    await typeInto(1, '0551234567');
    await typeInto(2, 'سباكة');
    await press('إضافة المقاول واختياره');
    expect(partyAction).toHaveBeenCalledWith('save', expect.objectContaining({ kind: 'person', name_ar: 'مؤسسة الإتقان', name_en: '', phone: '0551234567', is_contractor: true, trade: 'سباكة' }));
    expect(onCreated).toHaveBeenCalledWith('p-1');
    expect(context.done).toHaveBeenCalledWith(expect.objectContaining({ value: 'p-1', label: 'مؤسسة الإتقان' }));
  });

  it('a typed mobile fills the mobile box; a person with that mobile is offered instead of a copy', async () => {
    const partyAction = vi.fn();
    const parties = vi.fn(async () => ({ total: 1, parties: [{ id: 'p-9', name: 'سالم العتيبي', phone: '966551234567', is_contractor: true }], can: { manage: true } }));
    const { context } = draw(() => usePmPartyQuickAdd('supplier'), fakeApi({ partyAction, parties }), '0551234567');
    expect(inputs()[0]!.props.value).toBe('');
    expect(inputs()[1]!.props.value).toBe('0551234567');
    await typeInto(0, 'مورد');
    await press('إضافة المورد واختياره');
    expect(parties).toHaveBeenCalledWith({ q: '551234567' });
    expect(partyAction).not.toHaveBeenCalled();
    expect(textOf()).toContain('نفس رقم الجوال');
    await press('اختيار سالم العتيبي');
    expect(context.done).toHaveBeenCalledWith(expect.objectContaining({ value: 'p-9' }));
  });

  it('a contractor field does not offer a same-mobile person who is not a contractor', async () => {
    const parties = vi.fn(async () => ({ total: 1, parties: [{ id: 'p-7', name: 'مالك', phone: '966551234567', is_contractor: false }], can: { manage: true } }));
    const partyAction = vi.fn();
    draw(() => usePmPartyQuickAdd('contractor'), fakeApi({ parties, partyAction }), '0551234567');
    await typeInto(0, 'مؤسسة');
    await typeInto(2, 'كهرباء');
    await press('إضافة المقاول واختياره');
    expect(partyAction).not.toHaveBeenCalled();
    expect(textOf()).toContain('غير معلَّم مقاولاً');
    expect(textOf()).not.toContain('اختيار مالك');
  });

  it('a commercial registration owner is saved as an organisation', async () => {
    const partyAction = vi.fn(async () => ({ ok: true, id: 'p-3', version: 1 }));
    draw(() => usePmPartyQuickAdd('owner'), fakeApi({ partyAction }), 'شركة الأفق');
    await typeInto(1, '0551234567');
    await typeInto(2, '7001234567');
    await press('سجل تجاري');
    await press('إضافة المالك واختياره');
    expect(partyAction).toHaveBeenCalledWith('save', expect.objectContaining({ kind: 'organisation', id_type: 'commercial_registration' }));
  });

  it('an owner needs the identity type, and a same-identity refusal is said in plain words', async () => {
    const partyAction = vi.fn(async () => { throw new Error('party_duplicate: Another person has this phone or identity number'); });
    draw(() => usePmPartyQuickAdd('owner'), fakeApi({ partyAction }), 'Salem');
    expect(inputs()[0]!.props.value).toBe('Salem');
    await typeInto(1, '0551234567');
    await typeInto(2, '1012345678');
    await press('إضافة المالك واختياره');
    expect(partyAction).not.toHaveBeenCalled();
    expect(textOf()).toContain('اختر نوع الهوية.');
    await act(async () => { renderer!.root.findAll((node) => node.props.role === 'radio' || node.props.role === 'radiogroup').length; });
    await press('هوية وطنية');
    await press('إضافة المالك واختياره');
    expect(partyAction).toHaveBeenCalledWith('save', expect.objectContaining({ name_en: 'Salem', id_type: 'national_id', id_number: '1012345678' }));
    expect(textOf()).toContain('بنفس رقم الجوال أو الهوية لا يمكنك رؤيته');
    expect(textOf()).not.toContain('party_duplicate');
  });
});

describe('building and unit quick add', () => {
  it('a building with likely matches needs a reason, then saves with it', async () => {
    const propertyMatches = vi.fn(async () => [{ kind: 'building' as const, why: 'name_district' as const, visible: true, id: 'b-1', name: 'برج النخيل', city: 'الرياض' }]);
    const property = vi.fn(async () => ({ ok: true, id: 'b-2', version: 1 }));
    const { context } = draw(() => usePmBuildingQuickAdd(), fakeApi({ propertyMatches, property }), 'برج النخيل');
    await press('إضافة المبنى واختياره');
    expect(property).not.toHaveBeenCalled();
    expect(textOf()).toContain('الاسم نفسه');
    await typeInto(inputs().length - 1, 'مبنى ثانٍ بالاسم نفسه');
    await press('ليس أحدها: إضافة المبنى');
    expect(property).toHaveBeenCalledWith('building_save', expect.objectContaining({ name_ar: 'برج النخيل', duplicate_reason: 'مبنى ثانٍ بالاسم نفسه', request_key: expect.any(String) }));
    expect(context.done).toHaveBeenCalledWith(expect.objectContaining({ value: 'b-2' }));
  });

  it('a building with nobody in charge says so before typing and needs an in-place confirmation', async () => {
    const property = vi.fn(async () => ({ ok: true, id: 'u-1', version: 1 }));
    const propertyMatches = vi.fn(async () => []);
    const unit = vi.fn(async () => ({ id: 'u-1' }));
    const { context } = draw(() => usePmUnitQuickAdd({ buildings: [{ id: 'b-1', name: 'برج', name_en: 'Tower', manager_id: null }, { id: 'b-2', name: 'مجمع', manager_id: 'm-1', manager: { id: 'm-1', name: 'سارة', name_en: 'Sara' } }] }), fakeApi({ property, propertyMatches, unit } as never), 'A-12');
    await press('إضافة الوحدة واختيارها');
    expect(textOf()).toContain('اختر المبنى.');
    const picker = () => renderer!.root.findAll((node) => typeof node.props.onChange === 'function' && Array.isArray(node.props.options) && node.props.label === 'المبنى')[0]!;
    expect(picker().props.options.map((o: { description: string }) => o.description)).toEqual(['لا أحد مسؤول عن هذا المبنى', 'المسؤول: سارة']);
    await act(async () => { picker().props.onChange('b-1', { value: 'b-1', label: 'برج' }); });
    await press('إضافة الوحدة واختيارها');
    expect(property).not.toHaveBeenCalled();
    expect(textOf()).toContain('أكّد، أو اختر مبنى له مسؤول.');
    const tick = renderer!.root.findAll((node) => node.type === 'input' && node.props.type === 'checkbox')[0]!;
    await act(async () => { tick.props.onChange({ target: { checked: true }, currentTarget: { checked: true } }); });
    await press('إضافة الوحدة واختيارها');
    expect(property).toHaveBeenCalledWith('unit_save', expect.objectContaining({ building_id: 'b-1', label: 'A-12', confirm_no_manager: true }));
    expect(context.done).toHaveBeenCalledWith(expect.objectContaining({ value: 'u-1', label: 'A-12', description: 'برج' }));
  });

  it('a unit the role cannot see after saving is not offered as an empty choice', async () => {
    const property = vi.fn(async () => ({ ok: true, id: 'u-2', version: 1 }));
    const unit = vi.fn(async () => { throw new Error('unit_not_found: This unit is not available'); });
    const { context } = draw(() => usePmUnitQuickAdd({ buildings: [{ id: 'b-2', name: 'مجمع', manager_id: 'm-1', manager: { id: 'm-1', name: 'سارة', name_en: 'Sara' } }] }), fakeApi({ property, propertyMatches: vi.fn(async () => []), unit } as never), 'B-3');
    const picker = renderer!.root.findAll((node) => typeof node.props.onChange === 'function' && Array.isArray(node.props.options) && node.props.label === 'المبنى')[0]!;
    await act(async () => { picker.props.onChange('b-2', { value: 'b-2', label: 'مجمع' }); });
    await press('إضافة الوحدة واختيارها');
    expect(property.mock.calls[0]![1]).not.toHaveProperty('confirm_no_manager');
    expect(context.done).not.toHaveBeenCalled();
    expect(textOf()).toContain('فلا يمكنك اختيارها هنا');
  });

  it('follows pm.properties.manage', () => {
    access.allowed = new Set(['pm.parties.manage']);
    const { config } = draw(() => usePmBuildingQuickAdd(), fakeApi(), 'برج');
    expect(config().allowed).toBe(false);
    expect(config().deniedReason).toContain('إضافة المباني والوحدات');
  });
});

describe('contract request owner', () => {
  it('splits the typed text for the request’s own new-owner boxes', () => {
    expect(typedOwner('سالم')).toEqual({ name_ar: 'سالم', name_en: '', phone: '', id_number: '' });
    expect(typedOwner('Salem')).toEqual({ name_ar: '', name_en: 'Salem', phone: '', id_number: '' });
    expect(typedOwner('٠٥٥١٢٣٤٥٦٧')).toEqual({ name_ar: '', name_en: '', phone: '0551234567', id_number: '' });
    expect(typedOwner('1012345678')).toEqual({ name_ar: '', name_en: '', phone: '', id_number: '1012345678' });
  });

  it('creates no person: it hands the typed text to the request', async () => {
    const onUse = vi.fn();
    const api = fakeApi();
    draw(() => usePmRequestOwnerQuickAdd(onUse), api, 'سالم');
    expect(textOf()).toContain('إلا بعد اعتماد العقد');
    await press('كتابة «سالم» مالكاً جديداً');
    expect(onUse).toHaveBeenCalledWith({ name_ar: 'سالم', name_en: '', phone: '', id_number: '' });
  });
});
