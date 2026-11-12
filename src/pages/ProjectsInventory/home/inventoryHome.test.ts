import { afterEach, describe, expect, it } from 'vitest';
import { installInventoryPreviewRpc, inventoryAction, isRefusal, refreshInventory, useInventoryState } from '@/lib/inventory/client';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { buildInventoryFixture, INVENTORY_UNITS } from '@/dev/screens/inventory/inventoryFixture';
import { inventoryText, timeLeft } from './inventoryText';

const reset = () => {
  useInventoryState.setState({ ready: false, loading: false, error: null, refused: false, events: [], documents: [], discountLimit: 0, serverTime: null });
  useAccessStore.setState({ me: null, status: 'idle', error: '' });
};
const refusal = () => Object.assign(new Error('Approved administrator access required'), { code: '42501' });

describe('inventory home words', () => {
  it('has every Arabic word in English too, and keeps the old English strings', () => {
    const ar = inventoryText('ar');
    const en = inventoryText('en');
    expect(Object.keys(en).sort()).toEqual(Object.keys(ar).sort());
    expect(en.title).toBe('Projects & Inventory');
    // W5 (UI-INV-01, BW-INV-3): the failure words carry no system terms.
    for (const text of [ar.backendDown, ar.failed, en.backendDown, en.failed]) {
      expect(text).not.toMatch(/قاعدة البيانات|الترحيل|backend|migration|database/i);
    }
    expect(en.expiring).toBe('Reservations expiring within 3 days');
    expect(ar.expiring).not.toMatch(/[٠-٩]/);
  });

  it('makes unit counts agree with their number', () => {
    const ar = inventoryText('ar');
    expect(ar.unitsCount(1)).toBe('وحدة واحدة');
    expect(ar.unitsCount(2)).toBe('وحدتان');
    expect(ar.unitsCount(6)).toBe('6 وحدات');
    expect(ar.unitsCount(12)).toBe('12 وحدة');
    expect(ar.missingPrices(1)).toBe('وحدة واحدة دون سعر قائمة.');
    expect(ar.unknownStatus(2)).toBe('وحدتان تحتاجان مراجعة الحالة.');
    expect(inventoryText('en').missingPrices(1)).toBe('1 unit has no list price.');
  });

  it('says how long a reservation has left', () => {
    expect(timeLeft(5 * 3_600_000, 'ar')).toBe('بعد 5 ساعات');
    expect(timeLeft(2 * 3_600_000, 'ar')).toBe('بعد ساعتين');
    expect(timeLeft(30 * 3_600_000, 'ar')).toBe('بعد 30 ساعة');
    expect(timeLeft(60 * 3_600_000, 'ar')).toBe('بعد يومين');
    expect(timeLeft(10 * 60_000, 'en')).toBe('in 1 hour');
  });
});

describe('inventory client preview answers', () => {
  afterEach(reset);

  it('fills the store from the snapshot and saves the discount through the action', async () => {
    const fixture = buildInventoryFixture();
    useAppStore.setState({ models: fixture.models, records: fixture.records });
    const calls: string[] = [];
    installInventoryPreviewRpc(async (name, args) => {
      calls.push(`${name}:${String(args.p_action ?? '')}`);
      if (name === 'app_inventory_snapshot_lean') return { records: fixture.snapshotRecords(), events: [], documents: [], discount_limit: 5, server_time: '2026-11-12T08:00:00Z' };
      return null;
    });
    await refreshInventory();
    const state = useInventoryState.getState();
    expect(state.ready).toBe(true);
    expect(state.error).toBeNull();
    expect(state.discountLimit).toBe(5);
    const units = fixture.models.find((m) => m.name === 'units')!;
    expect(useAppStore.getState().records[units.id]).toHaveLength(INVENTORY_UNITS);
    await inventoryAction('settings', undefined, undefined, { discount_limit: 7 });
    expect(calls).toContain('app_inventory_action:settings');
  });

  it('records a backend failure without throwing from refresh, and throws from an action', async () => {
    installInventoryPreviewRpc(async () => { throw new Error('backend down'); });
    await refreshInventory();
    expect(useInventoryState.getState()).toMatchObject({ ready: false, error: 'backend down', loading: false });
    await expect(inventoryAction('settings')).rejects.toThrow('backend down');
  });

  // RV-SI-2: a viewer's refresh never asks for the managers' hold expiry, and a refusal is not an outage.
  it('reads the snapshot for a viewer without running the hold expiry', async () => {
    const fixture = buildInventoryFixture({ role: 'viewer' });
    useAppStore.setState({ models: fixture.models, records: fixture.records });
    useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
    const calls: string[] = [];
    installInventoryPreviewRpc(async (name, args) => {
      calls.push(`${name}:${String(args.p_action ?? '')}`);
      if (name === 'app_inventory_action') throw refusal();
      return { records: fixture.snapshotRecords(), events: [], documents: [], discount_limit: 5, server_time: '2026-11-12T08:00:00Z' };
    });
    await refreshInventory();
    expect(calls).toEqual(['app_inventory_snapshot_lean:']);
    expect(useInventoryState.getState()).toMatchObject({ ready: true, error: null, refused: false });
  });

  it('passes over a refused hold expiry while access is unknown, and still reads the snapshot', async () => {
    const fixture = buildInventoryFixture();
    useAppStore.setState({ models: fixture.models, records: fixture.records });
    installInventoryPreviewRpc(async (name) => {
      if (name === 'app_inventory_action') throw refusal();
      return { records: fixture.snapshotRecords(), events: [], documents: [], discount_limit: 5, server_time: '2026-11-12T08:00:00Z' };
    });
    await refreshInventory();
    expect(useInventoryState.getState()).toMatchObject({ ready: true, error: null, refused: false });
  });

  it('keeps a refused snapshot as a refusal, never as "cannot be reached"', async () => {
    installInventoryPreviewRpc(async () => { throw refusal(); });
    await refreshInventory();
    expect(useInventoryState.getState()).toMatchObject({ ready: false, error: null, refused: true, loading: false });
    expect(isRefusal({ code: '42501' })).toBe(true);
    expect(isRefusal({ status: 403 })).toBe(true);
    expect(isRefusal(new Error('Failed to fetch'))).toBe(false);
  });

  it('words a refusal as view-only, with no retry', () => {
    for (const language of ['ar', 'en'] as const) {
      const t = inventoryText(language);
      for (const text of [t.refused, t.refusedNote]) {
        expect(text).not.toMatch(/تعذّر الوصول|أعد المحاولة|cannot be reached|try again/i);
      }
    }
  });
});
