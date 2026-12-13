import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpendingProtectionApi, SpendingProtectionView } from '@/lib/adRoutes/client';
const flags = vi.hoisted(() => ({ can: true, ar: false }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => flags.can }));
vi.mock('../StudioWorkspace', () => ({ useStudio: () => ({ ar: flags.ar, text: (ar: string, en: string) => flags.ar ? ar : en }), ErrorNotice: ({ error }: { error: string | null }) => error ? <p role="alert">{error}</p> : null }));
vi.mock('@/components/ui/standard/ConfirmAction', () => ({ ConfirmAction: ({ title, consequence, onConfirm }: { title: string; consequence: string; onConfirm: () => Promise<void> }) => <section role="dialog"><h3>{title}</h3><p>{consequence}</p><button onClick={onConfirm}>Confirm</button></section> }));
import { SpendingProtection } from './SpendingProtection';
const view = (): SpendingProtectionView => ({ enabled: true, accounts: [{ id: '1234567890', stopped: false, removed: false, healthy: false, last_success_at: null, last_error: 'account_check_failed' }] });
const fixture = () => ({ view: vi.fn(async () => view()), action: vi.fn(async () => ({ ...view(), accounts: [{ ...view().accounts[0]!, stopped: true }] })) } satisfies SpendingProtectionApi);
let ui: ReactTestRenderer;
beforeEach(() => { flags.can = true; flags.ar = false; });
const render = async (api: SpendingProtectionApi) => { await act(async () => { ui = create(<SpendingProtection platform="google_ads" api={api} />); }); };
const button = (label: string) => ui.root.findAllByType('button').find(row => row.children.join('') === label)!;
describe('financial protection controls', () => {
  it('is unavailable without its billing permission and performs no read', async () => {
    flags.can = false; const api = fixture(); await render(api); expect(ui.toJSON()).toBe(null); expect(api.view).not.toHaveBeenCalled(); await act(async () => ui.unmount());
  });
  it('offers targeted stop without needing a connected client identity, confirms liability, and keeps follow-up visible', async () => {
    const api = fixture(); await render(api);
    expect(JSON.stringify(ui.toJSON())).toContain('new activation is blocked');
    await act(async () => button('Request a stop to Wassel billing').props.onClick());
    expect(api.action).not.toHaveBeenCalled(); expect(JSON.stringify(ui.toJSON())).toContain('does not establish that Wassel has been removed');
    await act(async () => button('Confirm').props.onClick());
    expect(api.action).toHaveBeenCalledWith('stop', '1234567890');
    expect(JSON.stringify(ui.toJSON())).toContain('billing removal needs follow-up');
    expect(button('Check with platform')).toBeTruthy(); await act(async () => ui.unmount());
  });
  it('writes the last successful check as every date in the app, in Latin digits in both languages', async () => {
    for (const ar of [true, false]) {
      flags.ar = ar;
      const api = fixture(); api.view.mockResolvedValue({ ...view(), accounts: [{ ...view().accounts[0]!, last_success_at: '2026-12-12T09:05:00Z' }] } as never);
      await render(api);
      const text = JSON.stringify(ui.toJSON());
      expect(text).toContain(ar ? '12 ديسمبر' : '12 December');
      expect(text).not.toMatch(/[٠-٩]|12\/12/);
      await act(async () => ui.unmount());
    }
  });
  it('shows retry in Arabic after a failed read and reopens the durable financial record', async () => {
    flags.ar = true; const api = fixture(); api.view.mockRejectedValueOnce(new Error('secret provider body'));
    await render(api); expect(JSON.stringify(ui.toJSON())).not.toContain('secret provider body');
    await act(async () => button('إعادة المحاولة').props.onClick()); expect(api.view).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(ui.toJSON())).toContain('1234567890'); await act(async () => ui.unmount());
  });
});
