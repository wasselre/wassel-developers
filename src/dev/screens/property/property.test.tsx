import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PmApiContext, type UnitDetail } from '@/lib/propertyManagement/api';
import PropertiesPage, { HistoryList, StatePills } from '@/pages/PropertyManagement/PropertiesPage';
import { buyerChoice, buyerPayload, cleanShare, roundShare, shareIsValid, stateTone } from '@/pages/PropertyManagement/properties/pieces';
import { unitPlan } from '@/pages/PropertyManagement/properties/UnitRecord';
import { useAppStore } from '@/stores/appStore';
import { buildPropertyApi } from './fixture';

// Zustand's server snapshot is the initial (empty) store: read the current state instead, keeping the real setters.
vi.mock('@/stores/appStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/appStore')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAppStore.getState>) => unknown) => {
    const state = actual.useAppStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAppStore);
  return { ...actual, useAppStore: hook };
});

const originalApp = useAppStore.getState();
afterEach(() => useAppStore.setState(originalApp, true));

async function detail(id: string, access: 'manage' | 'view' = 'manage') {
  return buildPropertyApi({ access }).api.unit(id);
}

describe('the unit record’s steps (L2.2)', () => {
  const blockers = (b: Partial<UnitDetail['blockers']>) => ({ ready: [], approve: [], publish: [], ...b });

  it('asks for someone in charge first, then the Sales buyer, then an owner', async () => {
    expect(unitPlan(await detail('u3'), true).next).toMatchObject({ kind: 'assign', label: 'تعيين المسؤول' });
    expect(unitPlan(await detail('u2'), true, true).next).toMatchObject({ kind: 'buyer', label: 'إضافة المشتري مالكاً' });
    expect(unitPlan(await detail('u2'), true).next).toMatchObject({ kind: 'owner', label: 'إضافة حصة ملكية' });
  });

  it('never offers a step the database would refuse: a blocked unit says why and where, with no main step', async () => {
    // u1: occupied, keys with the tenant, the move-out open, and an agreement that does not allow marketing.
    const u1 = unitPlan(await detail('u1'), true).next;
    expect(u1).toMatchObject({ kind: 'blocked', go: 'leasing' });
    expect(u1?.step).toBeUndefined();
    expect(u1?.why).toBe('ما يمنع الجاهزية: الوحدة ليست شاغرة، المفاتيح لم تُسلّم للمكتب، خروج المستأجر لم يُسجّل، فحص التسليم لم يكتمل');
    const repair = { ...await detail('u4'), readiness: 'repair' as const, blockers: blockers({ ready: ['repair_open'], publish: ['not_ready', 'repair_open'] }) };
    expect(unitPlan(repair, false).next).toMatchObject({ kind: 'blocked', go: 'maintenance', why: 'What stops "ready": An open repair blocks letting' });
    const noAgreement = { ...await detail('u4'), marketing: 'not_authorised' as const, blockers: blockers({ approve: ['no_agreement'] }) };
    expect(unitPlan(noAgreement, true).next).toMatchObject({ kind: 'blocked', go: 'agreements' });
  });

  it('asks a new unit its occupancy first, then its keys when they are all that stops ready', async () => {
    // A new unit after its manager and owner: occupancy and keys unknown (foundations defaults).
    const fresh = { ...await detail('u4'), occupancy: 'unknown' as const, keys_with: 'unknown' as const, readiness: 'inspection_required' as const, marketing: 'not_authorised' as const,
      alerts: ['occupancy_unknown'], blockers: blockers({ ready: ['not_vacant', 'keys_not_returned'], publish: ['not_approved_for_marketing', 'not_vacant', 'not_ready'] }) };
    expect(unitPlan(fresh, true).next).toMatchObject({ kind: 'occupancy', label: 'تسجيل الإشغال' });
    const vacant = { ...fresh, occupancy: 'vacant' as const, alerts: [], blockers: blockers({ ready: ['keys_not_returned'] }) };
    expect(unitPlan(vacant, true).next).toMatchObject({ kind: 'step', key: 'keys_with:office', label: 'تسجيل المفاتيح لدى المكتب' });
    const keysBack = { ...vacant, keys_with: 'office' as const, blockers: blockers({}) };
    expect(unitPlan(keysBack, true).next).toMatchObject({ kind: 'step', key: 'readiness:ready', label: 'تسجيلها جاهزة' });
  });

  it('asks nothing of a unit let as usual, and points an open move-out to Leasing (BW-PROP-1)', async () => {
    const let_ = { ...await detail('u2'), owners: [{ ownership_id: 'o', party_id: 'p', name: 'x', share: 100, since: '2026-01-01', until: null }], alerts: [],
      readiness: 'inspection_required' as const, blockers: blockers({ ready: ['not_vacant', 'keys_not_returned'], publish: ['not_approved_for_marketing', 'not_vacant', 'not_ready'] }) };
    expect(unitPlan(let_, true).next).toBeNull();
    const movingOut = { ...let_, blockers: blockers({ ready: ['not_vacant', 'keys_not_returned', 'move_out_open', 'move_out_inspection_missing'] }) };
    expect(unitPlan(movingOut, true).next).toMatchObject({ kind: 'blocked', go: 'leasing' });
    expect(unitPlan(await detail('u5'), false).next).toMatchObject({ key: 'marketing:published', label: 'Publish' });
    expect(unitPlan(await detail('u4'), true).next).toBeNull();
  });

  it('offers the keys on a vacant unit whenever they are not back, linking what else stops ready (BW-PROP-1b)', async () => {
    const vacant = { ...await detail('u4'), keys_with: 'tenant' as const, readiness: 'inspection_required' as const, marketing: 'not_authorised' as const,
      blockers: blockers({ ready: ['keys_not_returned', 'repair_open'] }) };
    expect(unitPlan(vacant, true).next).toMatchObject({ kind: 'step', key: 'keys_with:office', go: 'maintenance' });
    const onlyKeys = { ...vacant, blockers: blockers({ ready: ['keys_not_returned'] }) };
    const next = unitPlan(onlyKeys, true).next;
    expect(next).toMatchObject({ kind: 'step', key: 'keys_with:office' });
    expect(next?.go).toBeUndefined();
  });

  it('offers the old panel’s steps, each hidden when the unit is already there, and none without permission', async () => {
    const u4 = unitPlan(await detail('u4'), true).steps.map((s) => s.key);
    // Vacant, keys with the office, ready and published already: those steps are not offered.
    expect(u4).toEqual(['occupancy:occupied', 'readiness:repair', 'readiness:blocked', 'marketing:paused', 'marketing:withdrawn']);
    const atOnce = unitPlan(await detail('u1'), true).steps.filter((s) => !s.reason).map((s) => s.key);
    expect(atOnce).toEqual(['marketing:approved']);
    expect(unitPlan(await detail('u1', 'view'), true)).toEqual({ steps: [], next: null });
  });
});

describe('the ownership share', () => {
  it('reads every decimal mark as one (a share is at most 100), with at most 4 decimals', () => {
    expect(cleanShare('٣٣٫٥')).toBe('33.5');
    expect(cleanShare('2,5')).toBe('2.5');
    expect(cleanShare('0,5')).toBe('0.5');
    expect(cleanShare('٢،٥')).toBe('2.5');
    expect(cleanShare(' 50 ')).toBe('50');
    expect(cleanShare('1٬5')).toBe('15');
    for (const ok of ['٣٣٫٥', '2,5', '0,5', '٢،٥', '100', '29.8500', '.5']) expect(shareIsValid(ok), ok).toBe(true);
    for (const bad of ['1,2,3', '1.2.3', '33.12345', '0', '100.5', '', ',', 'abc']) expect(shareIsValid(bad), bad).toBe(false);
    expect(buyerPayload({ share: '٢٥٫٥', from: '2026-10-01', phoneMatch: '', endCurrent: false })).toEqual({ share: '25.5', effective_from: '2026-10-01' });
  });

  it('starts from what is still free, to 4 decimals (PROP-RV-3)', () => {
    expect(roundShare(100 - 70.15)).toBe(29.85);
    expect(roundShare(100 / 3)).toBe(33.3333);
    expect(buyerChoice({ found: true, free_share: 100 - 70.15, owners: [], from: '2026-10-01' }).share).toBe('29.85');
  });
});

describe('the sold unit’s buyer', () => {
  it('starts from the free share and ends the owners before only when nothing is free, as before', () => {
    expect(buyerChoice({ found: true, free_share: 40, owners: [{ ownership_id: 'o', name: 'x', share: 60, since: '2026-01-01', until: null }], from: '2026-10-01' }))
      .toEqual({ share: '40', from: '2026-10-01', phoneMatch: '', endCurrent: false });
    expect(buyerChoice({ found: true, free_share: 0, owners: [{ ownership_id: 'o', name: 'x', share: 100, since: '2026-01-01', until: null }], from: '2026-10-01' }))
      .toMatchObject({ share: '100', endCurrent: true });
    expect(buyerPayload({ share: '100', from: '2026-10-01', phoneMatch: 'different', endCurrent: true }))
      .toEqual({ share: '100', effective_from: '2026-10-01', phone_match: 'different', end_current: true });
    expect(buyerPayload({ share: '50', from: '2026-10-01', phoneMatch: '', endCurrent: false })).toEqual({ share: '50', effective_from: '2026-10-01' });
  });
});

describe('state chips (B1.6, P11.1)', () => {
  it('use only the standard’s tones, red only for what blocks', () => {
    for (const code of ['vacant', 'occupied', 'unknown', 'ready', 'inspection_required', 'repair', 'cleaning', 'blocked', 'published', 'approved', 'paused', 'withdrawn', 'not_authorised', 'active', 'pending', 'draft', 'ended', 'none']) {
      expect(['danger', 'success', 'sand', 'quiet']).toContain(stateTone(code));
    }
    expect(['repair', 'blocked'].map(stateTone)).toEqual(['danger', 'danger']);
    useAppStore.setState({ language: 'ar' } as never);
    const html = renderToStaticMarkup(<StatePills u={{ occupancy: 'occupied', lease_state: 'active', readiness: 'repair', marketing: 'published' }} />);
    expect(html.match(/standard-status-chip /g)).toHaveLength(4);
    expect(html).toContain('تحتاج صيانة');
  });
});

describe('the Properties screen', () => {
  it('keeps HistoryList where «الأشخاص» imports it', () => {
    expect(typeof HistoryList).toBe('function');
  });

  it('draws the loading shapes with one title and no main button before the units answer', () => {
    useAppStore.setState({ language: 'ar' } as never);
    const { api } = buildPropertyApi({ status: 'loading' });
    const html = renderToStaticMarkup(<PmApiContext.Provider value={api}><MemoryRouter><PropertiesPage /></MemoryRouter></PmApiContext.Provider>);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('الأملاك');
    expect(html).toContain('data-status="loading"');
    expect(html).not.toContain('data-tone="main"');
    expect(html).not.toMatch(/<select|type="date"/);
  });

  it('asks the database with the same filters as before', async () => {
    const { api, asked } = buildPropertyApi();
    const answer = await api.portfolio({ q: '', occupancy: 'vacant', readiness: 'ready', marketing: '', lease_state: '', building: '' });
    expect(answer.units.map((u) => u.id)).toEqual(['u4', 'u5']);
    expect(answer.counts.total).toBe(5);
    expect(Object.keys(asked.portfolio[0]!).sort()).toEqual(['building', 'lease_state', 'marketing', 'occupancy', 'q', 'readiness']);
    const unit = await api.unit('u1') as UnitDetail;
    expect(unit.can).toEqual({ manage: true, states: true, marketing: true, ownership: true, history: true });
  });
});

describe('Today’s «الاتفاقيات والوحدات» (BW-SI1-6)', () => {
  it('shows the units with no manager only to whoever sees every unit', async () => {
    const { AgreementsAndUnits } = await import('@/pages/PropertyManagement/TodayPage');
    useAppStore.setState({ language: 'ar' } as never);
    const partial = renderToStaticMarkup(<AgreementsAndUnits agreementsEnding={2} unassigned={null} />);
    expect(partial).toContain('اتفاقيات تنتهي قريباً');
    expect(partial).not.toContain('وحدات بلا مسؤول');
    const all = renderToStaticMarkup(<AgreementsAndUnits agreementsEnding={2} unassigned={1} />);
    expect(all).toContain('وحدات بلا مسؤول');
  });

  it('decides it as the server counts it: pm.today.view = all, or the Administrator profile (RV-FS-2)', async () => {
    const { seesEveryUnit } = await import('@/pages/PropertyManagement/TodayPage');
    expect(seesEveryUnit('all', false)).toBe(true);
    expect(seesEveryUnit('own', true)).toBe(true);
    expect(seesEveryUnit('none', true)).toBe(true);
    expect(seesEveryUnit('team', false)).toBe(false);
    expect(seesEveryUnit('own', false)).toBe(false);
    const source = (await import('node:fs')).readFileSync('src/pages/PropertyManagement/TodayPage.tsx', 'utf8');
    expect(source).toMatch(/seesEveryUnit\(scope, administrator\)/);
    expect(source).toMatch(/useCan\('property', 'pm\.today\.view'\)/);
    expect(source).toMatch(/<PmTodayWorkspace\s+everyUnit=\{seesEveryUnit\(scope, administrator\)\}/);
  });
});
