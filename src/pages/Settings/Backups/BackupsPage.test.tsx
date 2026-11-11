// Component checks for the OFF gate, bilingual destructive warning, wallet-only subscription
// requests, missing-price state, restore boundaries, and the design standard's forbidden UI patterns.

import { readFileSync } from 'node:fs';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const capability = vi.hoisted(() => ({ enabled: false }));
const permissions = vi.hoisted(() => ({ backups: true, subscriptions: true }));
vi.mock('@/lib/isolation/backupsAddon', () => ({ backupsAddonCapability: capability }));
vi.mock('@/lib/access/useAccess', () => ({
  useCan: (_kind: string, key: string) => (key === 'backups.manage' ? permissions.backups : permissions.subscriptions) ? 'all' : 'none',
}));
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));
const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));

import BackupsPage from './BackupsPage';
import { clampRestoreTime, restoreBounds } from './RestoreTimePicker';
import { backupsApi, type BackupsApi, type BackupsStatus } from './client';

const NOW = new Date('2026-11-12T09:00:00.000Z');
const baseStatus: BackupsStatus = {
  addon: 'off', dailyBackupsDays: 7, monthlyPriceSar: null, addonRequestAvailable: true, requests: [],
};
const fakeApi = (status: BackupsStatus = baseStatus): BackupsApi => ({
  status: vi.fn(async () => status),
  requestAddon: vi.fn(async () => ({})),
  requestRestore: vi.fn(async () => ({})),
});
const page = (api: BackupsApi, status: BackupsStatus = baseStatus) =>
  <MemoryRouter><BackupsPage api={api} initialStatus={status} now={NOW} /></MemoryRouter>;
const textOf = (node: ReactTestInstance): string => node.children.map((child) =>
  typeof child === 'string' ? child : textOf(child)).join('');
const buttonNamed = (renderer: ReactTestRenderer, name: string) => {
  const button = renderer.root.findAllByType('button').find((candidate) => textOf(candidate).includes(name));
  if (!button) throw new Error(`Missing button: ${name}`);
  return button;
};

beforeEach(() => {
  capability.enabled = false;
  permissions.backups = true;
  permissions.subscriptions = true;
  rpc.mockReset();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => { vi.restoreAllMocks(); });

describe('backups database client', () => {
  it('maps subscription changes to the mocked wallet RPC with quantities 1 and 0', async () => {
    rpc.mockResolvedValue({ data: { ok: true }, error: null });
    await backupsApi.requestAddon(1);
    await backupsApi.requestAddon(0);
    expect(rpc).toHaveBeenNthCalledWith(1, 'app_addon_request', { p_item: 'pitr', p_quantity: 1 });
    expect(rpc).toHaveBeenNthCalledWith(2, 'app_addon_request', { p_item: 'pitr', p_quantity: 0 });
    await backupsApi.requestRestore('2026-11-12T08:00:00.000Z', 'synthetic');
    expect(rpc).toHaveBeenNthCalledWith(3, 'app_backups_request', {
      p_action: 'restore', p_restore_to: '2026-11-12T08:00:00.000Z', p_note: 'synthetic',
    });
  });
});

describe('Settings → Backups', () => {
  it('is hidden for everyone while the capability is off', () => {
    const api = fakeApi();
    expect(renderToStaticMarkup(page(api))).toBe('');
    expect(api.status).not.toHaveBeenCalled();
  });

  it('shows the destructive warning in both languages and disables an unpriced request', () => {
    capability.enabled = true;
    const api = fakeApi();
    const html = renderToStaticMarkup(page(api));
    expect(html).toContain('النسخ الاحتياطية');
    expect(html).toContain('تستبدل الاستعادة قاعدة البيانات كاملة بحالتها في تلك الدقيقة.');
    expect(html).toContain('A restore replaces the whole database with its state at that minute. Everything after it is lost. Wassel carries it out only after you confirm in writing.');
    expect(html).toContain('Price not set yet');
    expect(html).toContain('لم يُحدد السعر بعد');
    expect(html).toContain('dir="rtl"');
    expect(html).not.toMatch(/[٠-٩]/);
  });

  it('keeps the enable button visible but disabled with its missing-price reason', async () => {
    capability.enabled = true;
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(page(fakeApi())); });
    expect(buttonNamed(renderer!, 'طلب تفعيل الخدمة').props.disabled).toBe(true);
    expect(textOf(renderer!.root)).toContain('لم يُحدد السعر بعد');
    await act(async () => { renderer!.unmount(); });
  });

  it('files enable and disable through the wallet with quantities 1 and 0', async () => {
    capability.enabled = true;
    const activeStatus: BackupsStatus = { ...baseStatus, addon: 'on', monthlyPriceSar: 130 };
    const api = fakeApi(activeStatus);
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(page(api, activeStatus)); });
    await act(async () => { buttonNamed(renderer!, 'طلب إيقاف الخدمة').props.onClick(); });
    expect(api.requestAddon).toHaveBeenNthCalledWith(1, 0);

    const offApi = fakeApi({ ...baseStatus, monthlyPriceSar: 130 });
    await act(async () => { renderer!.unmount(); });
    await act(async () => { renderer = create(page(offApi, { ...baseStatus, monthlyPriceSar: 130 })); });
    await act(async () => { buttonNamed(renderer!, 'طلب تفعيل الخدمة').props.onClick(); });
    expect(offApi.requestAddon).toHaveBeenCalledWith(1);
    await act(async () => { renderer!.unmount(); });
  });

  it('submits only a restore request to the backups RPC and clamps it to the last seven days', async () => {
    capability.enabled = true;
    const activeStatus: BackupsStatus = { ...baseStatus, addon: 'on', monthlyPriceSar: 130 };
    const api = fakeApi(activeStatus);
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(page(api, activeStatus)); });
    await act(async () => { buttonNamed(renderer!, 'إرسال طلب الاستعادة').props.onClick(); });
    expect(api.requestRestore).toHaveBeenCalledWith('2026-11-12T08:00:00.000Z', '');
    expect(api.requestAddon).not.toHaveBeenCalled();
    const bounds = restoreBounds(NOW);
    expect(clampRestoreTime('2026-11-01T00:00:00.000Z', NOW)).toBe(new Date(bounds.earliest).toISOString());
    expect(clampRestoreTime('2026-11-13T00:00:00.000Z', NOW)).toBe(new Date(bounds.latest).toISOString());
    expect(renderer!.root.findAllByType('input')).toHaveLength(0);
    expect(renderer!.root.findAllByType('select')).toHaveLength(0);
    await act(async () => { renderer!.unmount(); });
  });

  it('shows Not available yet when the wallet RPC is absent', () => {
    capability.enabled = true;
    const html = renderToStaticMarkup(page(fakeApi(), { ...baseStatus, addonRequestAvailable: false, monthlyPriceSar: 130 }));
    expect(html).toContain('Not available yet');
    expect(html).toContain('غير متاح بعد');
  });
});

describe('backups design-standard source checks', () => {
  const files = [
    'BackupsPage.tsx', 'RestoreTimePicker.tsx', 'client.ts',
    '../../../lib/isolation/backupsAddon.ts',
  ];
  const allowedColors = new Set([
    '#F8F5E9', '#FFFFFF', '#302820', '#6B4226', '#E8D9C0', '#B8734F',
    '#8E2F22', '#F6DED8', '#2F5634', '#E2ECDF', '#8A7A6C',
  ]);
  for (const file of files) {
    it(`${file} uses no forbidden controls, overlays, colours, emoji or Arabic-Indic digits`, () => {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source).not.toMatch(/type\s*=\s*['"](?:date|datetime-local|time)['"]/);
      expect(source).not.toMatch(/<select\b/);
      expect(source).not.toMatch(/\b(?:window\.)?(?:confirm|alert|prompt)\s*\(/);
      expect(source).not.toContain('fixed inset-0');
      expect(source).not.toMatch(/[٠-٩]/);
      expect(source).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(source).not.toContain('linear-gradient');
      for (const [match] of source.matchAll(/#[0-9A-Fa-f]{6}\b/g)) expect(allowedColors.has(match.toUpperCase())).toBe(true);
    });
  }
});
