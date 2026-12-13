import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoogleAdsAccountOption } from './client';

const state = vi.hoisted(() => ({
  accounts: [] as GoogleAdsAccountOption[],
  fail: null as null | { status: number; code: string },
  choose: vi.fn(),
}));
vi.mock('./client', () => {
  class PickerRequestError extends Error {
    constructor(public readonly status: number, public readonly code: string) { super(code); }
  }
  return {
    PickerRequestError,
    listGoogleAdsAccounts: vi.fn(async () => { if (state.fail) throw new PickerRequestError(state.fail.status, state.fail.code); return state.accounts; }),
    chooseGoogleAdsAccount: state.choose,
  };
});
import GoogleAdsAccountChoice from './GoogleAdsAccountChoice';
import { PickerRequestError } from './client';

const account = (id: string, extra: Partial<GoogleAdsAccountOption> = {}): GoogleAdsAccountOption => ({
  id, displayName: `Account ${id} (123-456-${id})`, customerId: `123456${id}`, manager: false, currency: 'SAR', readable: true, connected: true, chosen: false, ...extra,
});

type Node = { children: Array<Node | string> | null };
const textOf = (node: Node | string | null): string => node === null ? '' : typeof node === 'string' ? node : (node.children ?? []).map(textOf).join('');
const reconnect = vi.fn();
const signInOffered = vi.fn();
async function render(canManage = true) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<GoogleAdsAccountChoice ar canManage={canManage} onReconnect={reconnect} onSignInOffered={signInOffered} />); });
  return renderer;
}
const buttons = (renderer: ReactTestRenderer, label: string) => renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes(label));
const all = (renderer: ReactTestRenderer) => textOf(renderer.toJSON() as unknown as Node);

describe('Google Ads account choice (B13)', () => {
  beforeEach(() => {
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    state.fail = null;
    state.choose.mockReset(); state.choose.mockResolvedValue(undefined);
    reconnect.mockReset();
    signInOffered.mockReset();
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('lists the accounts with currency, marks a manager account as not usable, and keeps its button closed with the reason', async () => {
    state.accounts = [account('7890'), account('3210', { manager: true, displayName: 'Agency MCC (987-654-3210)' })];
    const renderer = await render();
    const text = all(renderer);
    expect(text).toContain('Account 7890 (123-456-7890)');
    expect(text).toContain('حساب مدير، لا تعمل عليه الحملات');
    expect(text).toContain('SAR');
    const choices = buttons(renderer, 'استخدم هذا الحساب لحملاتك');
    expect(choices.map(button => button.props.disabled)).toEqual([false, true]);
    expect(text).toContain('حساب مدير: لا تعمل عليه الحملات.');
  });

  it('records the choice and says which account campaigns now use', async () => {
    state.accounts = [account('7890')];
    const renderer = await render();
    state.accounts = [account('7890', { chosen: true })];
    await act(async () => { buttons(renderer, 'استخدم هذا الحساب لحملاتك')[0]!.props.onClick(); });
    expect(state.choose).toHaveBeenCalledWith('7890');
    const text = all(renderer);
    expect(text).toContain('حملات Google تعمل الآن على Account 7890');
    expect(text).toContain('الحساب المستخدم لحملات Google');
  });

  it('folds the list once a working account is chosen, still naming it, and opens it when the account needs a look', async () => {
    const opened = async (accounts: GoogleAdsAccountOption[]) => {
      state.accounts = accounts;
      const renderer = await render();
      const toggle = () => buttons(renderer, 'التفاصيل')[0]!;
      const first = { open: toggle().props['aria-expanded'], text: all(renderer) };
      await act(async () => { toggle().props.onClick(); });
      const then = { open: toggle().props['aria-expanded'], text: all(renderer) };
      await act(async () => { renderer.unmount(); });
      return { first, then };
    };
    const fine = await opened([account('7890', { chosen: true }), account('3210')]);
    expect(fine.first.open).toBe(false);
    expect(fine.first.text).toContain('حملات Google تعمل على: Account 7890');
    expect(fine.first.text).not.toContain('Account 3210');
    expect(fine.then.open).toBe(true);
    expect(fine.then.text).toContain('Account 3210');
    expect((await opened([account('7890')])).first.open).toBe(true);
    expect((await opened([account('7890', { chosen: true, connected: false })])).first.open).toBe(true);
    expect((await opened([account('7890', { chosen: true, readable: false })])).first.open).toBe(true);
  });

  it('explains a refused switch in plain words', async () => {
    state.accounts = [account('7890')];
    state.choose.mockRejectedValue(new PickerRequestError(409, 'campaigns_active'));
    const renderer = await render();
    await act(async () => { buttons(renderer, 'استخدم هذا الحساب لحملاتك')[0]!.props.onClick(); });
    expect(all(renderer)).toContain('حملات Google ما زالت تعمل');
    expect(all(renderer)).not.toContain('campaigns_active');
  });

  it('shows the first five accounts and the rest on request', async () => {
    state.accounts = Array.from({ length: 7 }, (_, index) => account(String(1000 + index)));
    const renderer = await render();
    expect(buttons(renderer, 'استخدم هذا الحساب لحملاتك')).toHaveLength(5);
    await act(async () => { buttons(renderer, 'عرض كل الحسابات')[0]!.props.onClick(); });
    expect(buttons(renderer, 'استخدم هذا الحساب لحملاتك')).toHaveLength(7);
  });

  it('keeps every choice closed without the manage permission and says who can choose', async () => {
    state.accounts = [account('7890')];
    const renderer = await render(false);
    expect(buttons(renderer, 'استخدم هذا الحساب لحملاتك')[0]!.props.disabled).toBe(true);
    expect(all(renderer)).toContain('«إدارة الحسابات المتصلة»');
  });

  it('offers Reconnect Google when an account needs its Google connection reconnected (UI-4)', async () => {
    state.accounts = [account('7890', { connected: false })];
    const renderer = await render();
    expect(buttons(renderer, 'استخدم هذا الحساب لحملاتك')[0]!.props.disabled).toBe(true);
    const reconnectButtons = buttons(renderer, 'إعادة ربط Google');
    expect(reconnectButtons).toHaveLength(1);
    await act(async () => { reconnectButtons[0]!.props.onClick(); });
    expect(reconnect).toHaveBeenCalledOnce();
    state.accounts = [account('7890')];
    expect(buttons(await render(), 'إعادة ربط Google')).toHaveLength(0);
  });

  describe('tells the page while it offers a Google sign-in, so Google’s data notice stands in the card', () => {
    const offered = () => signInOffered.mock.calls.at(-1)?.[0] ?? false;

    it.each(['account_unreadable', 'not_connected'])('a choice refused with %s, though every account shows connected, until the banner is closed', async code => {
      state.accounts = [account('7890')];
      state.choose.mockRejectedValue(new PickerRequestError(409, code));
      const renderer = await render();
      expect(offered()).toBe(false);
      await act(async () => { buttons(renderer, 'استخدم هذا الحساب لحملاتك')[0]!.props.onClick(); });
      expect(buttons(renderer, 'إعادة ربط Google')).toHaveLength(1);
      expect(offered()).toBe(true);
      await act(async () => { renderer.root.find(node => node.type === 'button' && node.props['aria-label'] === 'إغلاق').props.onClick(); });
      expect(buttons(renderer, 'إعادة ربط Google')).toHaveLength(0);
      expect(offered()).toBe(false);
    });

    it.each(['manager_account', 'choice_not_found', 'campaigns_active', 'network'])('not for a choice refused with %s, which offers no sign-in', async code => {
      state.accounts = [account('7890')];
      state.choose.mockRejectedValue(new PickerRequestError(409, code));
      const renderer = await render();
      await act(async () => { buttons(renderer, 'استخدم هذا الحساب لحملاتك')[0]!.props.onClick(); });
      expect(buttons(renderer, 'إعادة ربط Google')).toHaveLength(0);
      expect(offered()).toBe(false);
    });

    it('no accounts, or one that needs reconnecting, only for a person who sees the button, and never once it is gone', async () => {
      for (const accounts of [[], [account('7890'), account('3210', { connected: false })]]) {
        state.accounts = accounts;
        for (const canManage of [true, false]) {
          signInOffered.mockReset();
          const renderer = await render(canManage);
          expect(buttons(renderer, 'إعادة ربط Google')).toHaveLength(canManage ? 1 : 0);
          expect(offered()).toBe(canManage);
          await act(async () => { renderer.unmount(); });
          expect(offered()).toBe(false);
        }
      }
    });
  });
});
