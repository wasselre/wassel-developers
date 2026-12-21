import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MetaAdAccountList, MetaAdAccountOption, MetaIdentityOption } from './client';

const state = vi.hoisted(() => ({
  list: null as MetaAdAccountList | null,
  fail: null as null | { status: number; code: string },
  choose: vi.fn(), chooseIdentity: vi.fn(), undo: null as null | { show: ReturnType<typeof vi.fn> },
}));
vi.mock('./client', () => {
  class PickerRequestError extends Error {
    constructor(public readonly status: number, public readonly code: string, public readonly campaigns: unknown[] = []) { super(code); }
  }
  return {
    PickerRequestError,
    listMetaAdAccounts: vi.fn(async () => { if (state.fail) throw new PickerRequestError(state.fail.status, state.fail.code); return state.list; }),
    chooseMetaAdAccount: state.choose,
    chooseMetaIdentity: state.chooseIdentity,
  };
});
vi.mock('@/components/ui/standard/UndoProvider', () => ({ useOptionalUndo: () => state.undo }));
vi.mock('@/stores/appStore', () => ({ useAppStore: <T,>(select: (value: { language: string }) => T) => select({ language: 'ar' }) }));
import MetaAdAccountPicker from './MetaAdAccountPicker';
import { PickerRequestError } from './client';

const account = (id: string, extra: Partial<MetaAdAccountOption> = {}): MetaAdAccountOption => ({
  id, businessName: 'Client Developer Co', relation: 'owned', accountName: `Account ${id}`, accountNumber: id,
  currency: 'SAR', status: 'active', hasFundingSource: true, chosen: false, chosenHealth: null, loginHealth: 'connected', ...extra,
});
const page: MetaIdentityOption = { id: 'page-1', kind: 'page', name: 'Documented Page', pageKey: '134', health: 'connected', chosen: false };
const ig: MetaIdentityOption = { id: 'ig-1', kind: 'ig_account', name: 'Instagram one', pageKey: '134', health: 'connected', chosen: false };
const listOf = (accounts: MetaAdAccountOption[], extra: Partial<MetaAdAccountList> = {}): MetaAdAccountList => ({ accounts, identities: [page, ig], blockers: [], managedPresent: false, ...extra });

type Node = { children: Array<Node | string> | null };
const textOf = (node: Node | string | null): string => node === null ? '' : typeof node === 'string' ? node : (node.children ?? []).map(textOf).join('');

const reconnect = vi.fn();
const changed = vi.fn();
async function render(canManage = true, keepListsOpen?: boolean) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<MetaAdAccountPicker ar canManage={canManage} onReconnect={reconnect} onChanged={changed} keepListsOpen={keepListsOpen} />); });
  return renderer;
}
const buttons = (renderer: ReactTestRenderer, label: string) => renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes(label));
const all = (renderer: ReactTestRenderer) => textOf(renderer.toJSON() as unknown as Node);

describe('Meta ad account picker', () => {
  beforeEach(() => {
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    state.fail = null; state.undo = null;
    state.choose.mockReset(); state.choose.mockResolvedValue(undefined);
    state.chooseIdentity.mockReset(); state.chooseIdentity.mockResolvedValue(undefined);
    reconnect.mockReset(); changed.mockReset();
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('lists the accounts with status, next step, payment method and currency in Arabic, no select box', async () => {
    state.list = listOf([account('101'), account('102', { status: 'disabled', hasFundingSource: false, relation: 'client' }), account('103', { status: 'review', currency: 'USD' })]);
    const renderer = await render();
    const text = all(renderer);
    expect(text).toContain('ريال سعودي');
    expect(text).toContain('دولار أمريكي');
    expect(text).not.toContain('SAR');
    expect(text).toContain('موقوف من Meta');
    expect(text).toContain('راجع سبب الإيقاف');
    expect(text).toContain('لن تعمل الإعلانات حتى تُضاف');
    expect(renderer.root.findAll(node => node.type === 'select')).toHaveLength(0);
    const choose = buttons(renderer, 'استخدم هذا الحساب لحملاتك');
    expect(choose).toHaveLength(3);
    expect(choose[1]!.props.disabled).toBe(true);
    const chips = renderer.root.findAll(node => node.type === 'span' && typeof node.props['data-tone'] === 'string');
    expect(chips.find(chip => textOf(chip as unknown as Node) === 'قيد مراجعة Meta')!.props['data-tone']).toBe('sand');
    expect(chips.find(chip => textOf(chip as unknown as Node) === 'موقوف من Meta')!.props['data-tone']).toBe('danger');
    expect(text).not.toMatch(/[٠-٩]/);
    await act(async () => { await choose[0]!.props.onClick(); });
    expect(state.choose).toHaveBeenCalledWith('101');
    expect(changed).toHaveBeenCalled();
    await act(async () => { renderer.unmount(); });
  });

  it('switching shows the undo bar, and undo chooses the earlier account again', async () => {
    state.undo = { show: vi.fn() };
    state.list = listOf([account('101', { chosen: true, chosenHealth: 'connected' }), account('102')]);
    const renderer = await render();
    expect(all(renderer)).toContain('حملاتك تعمل على: Account 101');
    await act(async () => { await buttons(renderer, 'استخدم هذا الحساب لحملاتك')[0]!.props.onClick(); });
    expect(state.choose).toHaveBeenCalledWith('102');
    expect(state.undo.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'حملاتك تعمل الآن على Account 102' }));
    await act(async () => { await state.undo!.show.mock.calls[0]![0].undo(); });
    expect(state.choose).toHaveBeenLastCalledWith('101');
    await act(async () => { renderer.unmount(); });
  });

  it('closes switching while campaigns would be stranded, with the reason under each button', async () => {
    const blockers = [{ name: 'Launch campaign', state: 'active' as const }];
    state.list = listOf([account('101', { chosen: true, chosenHealth: 'connected' }), account('102')], { blockers });
    const renderer = await render();
    const text = all(renderer);
    expect(text).toContain('أوقف هذه الحملات على الحساب الحالي أولاً');
    expect(text).toContain('Launch campaign');
    expect(text).toContain('أوقف الحملات المذكورة أعلاه أولاً ثم غيّر الحساب.');
    expect(buttons(renderer, 'استخدم هذا الحساب لحملاتك')[0]!.props.disabled).toBe(true);
    await act(async () => { renderer.unmount(); });
  });

  it('names the campaigns once when the server refuses a switch the list did not foresee', async () => {
    const blockers = [{ name: 'Launch campaign', state: 'active' as const }];
    state.list = listOf([account('101', { chosen: true, chosenHealth: 'connected' }), account('102')]);
    state.choose.mockRejectedValue(new PickerRequestError(409, 'campaigns_active', blockers));
    const renderer = await render();
    await act(async () => { await buttons(renderer, 'استخدم هذا الحساب لحملاتك')[0]!.props.onClick(); });
    const text = all(renderer);
    expect(text).toContain('أوقفها أولاً ثم غيّر الحساب');
    expect(text.match(/Launch campaign/g)).toHaveLength(1);
    await act(async () => { renderer.unmount(); });
  });

  it('warns on the green line when the chosen account has no payment method', async () => {
    state.list = listOf([account('101', { chosen: true, chosenHealth: 'connected', hasFundingSource: false })]);
    const renderer = await render();
    expect(all(renderer)).toContain('لن تعمل الإعلانات حتى تُضاف طريقة دفع لدى Meta.');
    await act(async () => { renderer.unmount(); });
  });

  it('shows a reconnect pair, not green, when the chosen account or its login needs reconnecting', async () => {
    state.list = listOf([account('101', { chosen: true, chosenHealth: 'connected', loginHealth: 'needs_reconnect' })]);
    const renderer = await render();
    const text = all(renderer);
    expect(text).toContain('يحتاج إعادة ربط Meta قبل تشغيل أي حملة');
    expect(text).not.toContain('حملاتك تعمل على:');
    const chip = renderer.root.findAll(node => node.type === 'span' && typeof node.props['data-tone'] === 'string' && textOf(node as unknown as Node) === 'يحتاج إعادة ربط')[0]!;
    expect(chip.props['data-tone']).toBe('danger');
    const reconnectButtons = buttons(renderer, 'إعادة ربط Meta');
    expect(reconnectButtons.length).toBeGreaterThan(0);
    await act(async () => { reconnectButtons[0]!.props.onClick(); });
    expect(reconnect).toHaveBeenCalled();
    await act(async () => { renderer.unmount(); });
  });

  it('says list-wide reasons once, not on every card', async () => {
    state.list = listOf([account('101'), account('102')]);
    let renderer = await render(false);
    expect(all(renderer).match(/إدارة الحسابات المتصلة/g)).toHaveLength(1);
    expect(buttons(renderer, 'استخدم هذا الحساب')[0]!.props.disabled).toBe(true);
    await act(async () => { renderer.unmount(); });
    state.list = listOf([account('101', { chosen: true, chosenHealth: 'connected' })], { managedPresent: true });
    renderer = await render();
    const text = all(renderer);
    expect(text).toContain('تديره وصل');
    expect(text).not.toContain('حملاتك تعمل على:');
    await act(async () => { renderer.unmount(); });
  });

  it('chooses the Page and its Instagram account, and says when none is chosen', async () => {
    state.list = listOf([account('101', { chosen: true, chosenHealth: 'connected' })]);
    const renderer = await render();
    expect(all(renderer)).toContain('اختر الصفحة وحساب إنستغرام قبل تشغيل أي حملة');
    await act(async () => { await buttons(renderer, 'استخدم هذه الصفحة وهذا الحساب')[0]!.props.onClick(); });
    expect(state.chooseIdentity).toHaveBeenCalledWith('page-1', 'ig-1');
    await act(async () => { renderer.unmount(); });
    state.list = listOf([account('101', { chosen: true })], { identities: [{ ...page, chosen: true }, { ...ig, chosen: true }] });
    const chosenRenderer = await render(true, true);
    expect(all(chosenRenderer)).toContain('المستخدمان لحملاتك');
    await act(async () => { chosenRenderer.unmount(); });
  });

  it('shows both lists without a Details button while Meta reviews the page, also once both choices are made', async () => {
    state.list = listOf([account('101', { chosen: true, chosenHealth: 'connected' }), account('102')], { identities: [{ ...page, chosen: true }, { ...ig, chosen: true }] });
    const renderer = await render(true, true);
    expect(buttons(renderer, 'التفاصيل')).toHaveLength(0);
    expect(all(renderer)).toContain('Account 102');
    expect(all(renderer)).toContain('الحساب المستخدم لحملاتك');
    expect(all(renderer)).toContain('المستخدمان لحملاتك');
    await act(async () => { renderer.unmount(); });
  });

  it('folds both lists by default since Meta approved (19 December 2026), when both choices are made and fine', async () => {
    state.list = listOf([account('101', { chosen: true, chosenHealth: 'connected' }), account('102')], { identities: [{ ...page, chosen: true }, { ...ig, chosen: true }] });
    const renderer = await render();
    expect(buttons(renderer, 'التفاصيل')[0]!.props['aria-expanded']).toBe(false);
    expect(all(renderer)).not.toContain('Account 102');
    await act(async () => { renderer.unmount(); });
  });

  it('folds both lists once both choices are fine, says the account used, and opens them when something is to choose or mend', async () => {
    const both = { identities: [{ ...page, chosen: true }, { ...ig, chosen: true }] };
    const used = { chosen: true, chosenHealth: 'connected' };
    const opened = async (accounts: MetaAdAccountOption[], extra: Partial<MetaAdAccountList> = both) => {
      state.list = listOf(accounts, extra);
      const renderer = await render(true, false);
      const toggle = buttons(renderer, 'التفاصيل')[0]!;
      const out = { open: toggle.props['aria-expanded'], text: all(renderer), name: toggle.props['aria-label'] };
      await act(async () => { renderer.unmount(); });
      return out;
    };
    const folded = await opened([account('101', used), account('102')]);
    expect(folded).toMatchObject({ open: false, name: 'التفاصيل: حملاتك في Meta' });
    expect(folded.text).toContain('حملاتك تعمل على: Account 101');
    expect(folded.text).not.toContain('Account 102');
    expect((await opened([account('101')])).open).toBe(true);
    expect((await opened([account('101', used)], { identities: [page, ig] })).open).toBe(true);
    expect((await opened([account('101', { ...used, hasFundingSource: false })])).open).toBe(true);
    expect((await opened([account('101', { ...used, loginHealth: 'needs_reconnect' })])).open).toBe(true);
    expect((await opened([account('101', used)], { identities: [{ ...page, chosen: true, health: 'needs_reconnect' }, { ...ig, chosen: true }] })).open).toBe(true);
    const disabled = await opened([account('101', { ...used, status: 'disabled' })]);
    expect(disabled.open).toBe(true);
    expect(disabled.text).toContain('حملاتك تعمل على: Account 101موقوف من Meta');
  });

  it('stays open after a choice that settles everything, and folds only when the person folds it', async () => {
    state.list = listOf([account('101')], { identities: [{ ...page, chosen: true }, { ...ig, chosen: true }] });
    const renderer = await render(true, false);
    state.list = listOf([account('101', { chosen: true, chosenHealth: 'connected' })], { identities: [{ ...page, chosen: true }, { ...ig, chosen: true }] });
    await act(async () => { await buttons(renderer, 'استخدم هذا الحساب لحملاتك')[0]!.props.onClick(); });
    const toggle = () => buttons(renderer, 'التفاصيل')[0]!;
    expect(toggle().props['aria-expanded']).toBe(true);
    expect(all(renderer)).toContain('الحساب المستخدم لحملاتك');
    await act(async () => { toggle().props.onClick(); });
    expect(toggle().props['aria-expanded']).toBe(false);
    expect(all(renderer)).toContain('حملاتك تعمل على: Account 101');
    await act(async () => { renderer.unmount(); });
  });

  it('offers Refresh list when the list changed, and Reconnect when the login ended', async () => {
    state.list = listOf([account('101')]);
    state.choose.mockRejectedValue(new PickerRequestError(404, 'choice_not_found'));
    let renderer = await render();
    await act(async () => { await buttons(renderer, 'استخدم هذا الحساب لحملاتك')[0]!.props.onClick(); });
    expect(buttons(renderer, 'تحديث القائمة')).toHaveLength(1);
    await act(async () => { renderer.unmount(); });
    state.choose.mockRejectedValue(new PickerRequestError(409, 'business_not_connected'));
    renderer = await render();
    await act(async () => { await buttons(renderer, 'استخدم هذا الحساب لحملاتك')[0]!.props.onClick(); });
    expect(all(renderer)).toContain('أعد ربط Meta ثم اختر الحساب');
    expect(buttons(renderer, 'إعادة ربط Meta').length).toBeGreaterThan(0);
    await act(async () => { renderer.unmount(); });
  });

  it('draws the empty state with a real Reconnect action, the failed state, no access and no module', async () => {
    state.list = listOf([], { identities: [] });
    let renderer = await render();
    expect(all(renderer)).toContain('لم نجد حسابات إعلانات في محافظ الأعمال التي سمحت بها');
    await act(async () => { buttons(renderer, 'إعادة ربط Meta')[0]!.props.onClick(); });
    expect(reconnect).toHaveBeenCalled();
    await act(async () => { renderer.unmount(); });
    state.fail = { status: 503, code: 'request_failed' };
    renderer = await render();
    expect(all(renderer)).toContain('تعذر تحميل حسابات الإعلانات');
    await act(async () => { renderer.unmount(); });
    state.fail = { status: 403, code: 'request_failed' };
    renderer = await render();
    expect(all(renderer)).toContain('لا تملك صلاحية هنا');
    await act(async () => { renderer.unmount(); });
    state.fail = { status: 403, code: 'MODULE_NOT_IN_PLAN' };
    renderer = await render();
    expect(all(renderer)).toContain('الإعلانات المدفوعة ليست ضمن باقة شركتك');
    await act(async () => { renderer.unmount(); });
  });

  it('searches from eight accounts, says when nothing matches and clears', async () => {
    state.list = listOf(Array.from({ length: 8 }, (_, i) => account(String(100 + i))));
    const renderer = await render();
    const input = renderer.root.findByType('input');
    await act(async () => { input.props.onChange({ target: { value: '107' } }); });
    expect(buttons(renderer, 'استخدم هذا الحساب لحملاتك')).toHaveLength(1);
    await act(async () => { renderer.root.findByType('input').props.onChange({ target: { value: 'nothing' } }); });
    expect(all(renderer)).toContain('لا يوجد حساب بهذا الاسم أو الرقم');
    await act(async () => { buttons(renderer, 'مسح البحث')[0]!.props.onClick(); });
    expect(buttons(renderer, 'استخدم هذا الحساب لحملاتك')).toHaveLength(8);
    await act(async () => { renderer.unmount(); });
  });
});
