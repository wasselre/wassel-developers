import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PmApiContext, type UnitDetail } from '@/lib/propertyManagement/api';
import PropertiesPage, { HistoryList, StatePills } from '@/pages/PropertyManagement/PropertiesPage';
import { buyerChoice, buyerPayload, stateTone } from '@/pages/PropertyManagement/properties/pieces';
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
  it('asks for someone in charge first, then an owner, then ready, then marketing forward', async () => {
    expect(unitPlan(await detail('u3'), true).next).toMatchObject({ kind: 'assign', label: 'تعيين المسؤول' });
    expect(unitPlan(await detail('u2'), true).next).toMatchObject({ kind: 'owner', label: 'إضافة حصة ملكية' });
    const u1 = unitPlan(await detail('u1'), true).next;
    expect(u1).toMatchObject({ kind: 'step', key: 'readiness:ready', label: 'تسجيلها جاهزة' });
    expect(u1?.why).toBe('ما يمنع الجاهزية: الوحدة ليست شاغرة، المفاتيح لم تُسلّم للمكتب، خروج المستأجر لم يُسجّل');
    expect(unitPlan(await detail('u5'), false).next).toMatchObject({ key: 'marketing:published', label: 'Publish' });
    expect(unitPlan(await detail('u4'), true).next).toBeNull();
  });

  it('offers the old panel’s steps, each hidden when the unit is already there, and none without permission', async () => {
    const u4 = unitPlan(await detail('u4'), true).steps.map((s) => s.key);
    // Vacant, keys with the office, ready and published already: those steps are not offered.
    expect(u4).toEqual(['occupancy:occupied', 'readiness:repair', 'readiness:blocked', 'marketing:paused', 'marketing:withdrawn']);
    const reasons = unitPlan(await detail('u1'), true).steps.filter((s) => !s.reason).map((s) => s.key);
    expect(reasons).toEqual(['marketing:approved']);
    expect(unitPlan(await detail('u1', 'view'), true)).toEqual({ steps: [], next: null, ready: undefined, forward: undefined });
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
