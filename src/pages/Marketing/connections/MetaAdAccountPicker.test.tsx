import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MetaAdAccountList, MetaAdAccountOption } from './client';

const state = vi.hoisted(() => ({ list: null as MetaAdAccountList | null, fail: false, choose: vi.fn() }));
vi.mock('./client', () => ({
  listMetaAdAccounts: vi.fn(async () => { if (state.fail) throw new Error('down'); return state.list; }),
  chooseMetaAdAccount: state.choose,
}));
vi.mock('@/stores/appStore', () => ({ useAppStore: <T,>(select: (value: { language: string }) => T) => select({ language: 'ar' }) }));
import MetaAdAccountPicker from './MetaAdAccountPicker';

const account = (id: string, extra: Partial<MetaAdAccountOption> = {}): MetaAdAccountOption => ({
  id, businessName: 'Client Developer Co', relation: 'owned', accountName: `Account ${id}`, accountNumber: id,
  currency: 'SAR', status: 'active', hasFundingSource: true, chosen: false, chosenHealth: null, ...extra,
});

type Node = { children: Array<Node | string> | null };
const textOf = (node: Node | string | null): string => node === null ? '' : typeof node === 'string' ? node : (node.children ?? []).map(textOf).join('');

async function render(canManage = true) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<MetaAdAccountPicker ar canManage={canManage} />); });
  return renderer;
}
const buttons = (renderer: ReactTestRenderer, label: string) => renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes(label));

describe('Meta ad account picker', () => {
  beforeEach(() => { vi.stubGlobal('window', globalThis); state.fail = false; state.choose.mockReset(); state.choose.mockResolvedValue(undefined); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('lists the accounts with status, payment method and one choose button each, no select box', async () => {
    state.list = { managedPresent: false, accounts: [account('101'), account('102', { status: 'disabled', hasFundingSource: false, relation: 'client' })] };
    const renderer = await render();
    const text = textOf(renderer.toJSON() as unknown as Node);
    expect(text).toContain('Account 101');
    expect(text).toContain('موقوف من Meta');
    expect(text).toContain('لا توجد طريقة دفع في Meta بعد');
    expect(text).toContain('مشارك مع محفظة الأعمال');
    expect(renderer.root.findAll(node => node.type === 'select')).toHaveLength(0);
    const choose = buttons(renderer, 'تشغيل الحملات على هذا الحساب');
    expect(choose).toHaveLength(2);
    expect(choose[1]!.props.disabled).toBe(true);
    expect(text).toContain('Meta لا تسمح بتشغيل إعلانات على هذا الحساب الآن.');
    expect(text).not.toMatch(/[٠-٩]/);
    await act(async () => { await choose[0]!.props.onClick(); });
    expect(state.choose).toHaveBeenCalledWith('101');
    await act(async () => { renderer.unmount(); });
  });

  it('marks the chosen account and offers to switch to another', async () => {
    state.list = { managedPresent: false, accounts: [account('101', { chosen: true, chosenHealth: 'connected' }), account('102')] };
    const renderer = await render();
    const text = textOf(renderer.toJSON() as unknown as Node);
    expect(text).toContain('حملاتك تعمل على: Account 101');
    expect(text).toContain('الحساب المستخدم لحملاتك');
    expect(buttons(renderer, 'بدلاً منه')).toHaveLength(1);
    await act(async () => { renderer.unmount(); });
  });

  it('says why choosing is closed without the permission or with a Wassel-managed account', async () => {
    state.list = { managedPresent: false, accounts: [account('101')] };
    let renderer = await render(false);
    expect(buttons(renderer, 'تشغيل الحملات')[0]!.props.disabled).toBe(true);
    expect(textOf(renderer.toJSON() as unknown as Node)).toContain('إدارة الحسابات المتصلة');
    await act(async () => { renderer.unmount(); });
    state.list = { managedPresent: true, accounts: [account('101')] };
    renderer = await render();
    expect(textOf(renderer.toJSON() as unknown as Node)).toContain('تديره وصل');
    expect(buttons(renderer, 'تشغيل الحملات')[0]!.props.disabled).toBe(true);
    await act(async () => { renderer.unmount(); });
  });

  it('shows a plain failure when the choice is refused and keeps the list', async () => {
    state.list = { managedPresent: false, accounts: [account('101')] };
    state.choose.mockRejectedValue(new Error('business_not_connected'));
    const renderer = await render();
    await act(async () => { await buttons(renderer, 'تشغيل الحملات')[0]!.props.onClick(); });
    const text = textOf(renderer.toJSON() as unknown as Node);
    expect(text).toContain('أعد ربط Meta ثم اختر الحساب');
    expect(text).toContain('Account 101');
    await act(async () => { renderer.unmount(); });
  });

  it('draws the empty and failed states', async () => {
    state.list = { managedPresent: false, accounts: [] };
    let renderer = await render();
    expect(textOf(renderer.toJSON() as unknown as Node)).toContain('بعد ربط Meta');
    await act(async () => { renderer.unmount(); });
    state.fail = true;
    renderer = await render();
    expect(textOf(renderer.toJSON() as unknown as Node)).toContain('تعذر تحميل حسابات الإعلانات');
    await act(async () => { renderer.unmount(); });
  });

  it('adds a search box from eight accounts', async () => {
    state.list = { managedPresent: false, accounts: Array.from({ length: 8 }, (_, i) => account(String(100 + i))) };
    const renderer = await render();
    const input = renderer.root.findByType('input');
    await act(async () => { input.props.onChange({ target: { value: '107' } }); });
    expect(buttons(renderer, 'تشغيل الحملات')).toHaveLength(1);
    await act(async () => { renderer.unmount(); });
  });
});
