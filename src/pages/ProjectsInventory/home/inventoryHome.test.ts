import { afterEach, describe, expect, it } from 'vitest';
import { installInventoryPreviewRpc, inventoryAction, refreshInventory, useInventoryState } from '@/lib/inventory/client';
import { useAppStore } from '@/stores/appStore';
import { buildInventoryFixture, INVENTORY_UNITS } from '@/dev/screens/inventory/inventoryFixture';
import { inventoryText, timeLeft } from './inventoryText';

const reset = () => useInventoryState.setState({ ready: false, loading: false, error: null, events: [], documents: [], discountLimit: 0, serverTime: null });

describe('inventory home words', () => {
  it('has every Arabic word in English too, and keeps the old English strings', () => {
    const ar = inventoryText('ar');
    const en = inventoryText('en');
    expect(Object.keys(en).sort()).toEqual(Object.keys(ar).sort());
    expect(en.title).toBe('Projects & Inventory');
    expect(en.backendDown).toBe('The commercial inventory backend is unavailable. Existing records are read-only here until its migration is applied and verified.');
    expect(en.expiring).toBe('Reservations expiring within 3 days');
    expect(ar.expiring).not.toMatch(/[٠-٩]/);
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
});
