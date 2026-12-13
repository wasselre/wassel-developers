import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SnapchatAdsApi, SnapchatAdsView, SnapchatCreativeChoices } from '@/lib/adRoutes/client';

const flags = vi.hoisted(() => ({ enabled: true, ar: true, can: true, campaigns: true }));
vi.mock('@/components/ui/standard/HelpButton', async () => (await import('./listTestKit')).helpMock);
vi.mock('@/components/ui/standard/ActionsMenu', async () => (await import('./listTestKit')).menuMock);
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/snapchat-ads' ? flags.enabled : true }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => flags.can }));
vi.mock('../StudioWorkspace', () => ({
  useStudio: () => ({
    ar: flags.ar, text: (arabic: string, english: string) => flags.ar ? arabic : english, project: '', href: (path: string) => path,
    data: { campaigns: flags.campaigns ? [{ id: '00000000-0000-4000-8000-000000000001', name: 'حملة وصل التجريبية', project_id: null }] : [] },
  }),
  ErrorNotice: ({ error }: { error: string | null }) => error ? <div role="alert">{error}</div> : null,
  Status: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  StudioEmpty: ({ title }: { title: string }) => <div>{title}</div>,
}));
vi.mock('../StudioForms', () => ({
  Modal: ({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) => <section role="dialog" aria-label={title}><h3>{title}</h3>{children}{footer}</section>,
  Field: ({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) => <label>{label}{children}<small>{hint}</small>{error && <small role="alert">{error}</small>}</label>,
}));
vi.mock('@/components/ui/standard/SearchPicker', () => ({
  SearchPicker: ({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) => <input aria-label={label} value={value} onChange={event => onChange(event.target.value)} />,
}));
vi.mock('@/components/ui/standard/ChoiceButtons', () => ({
  ChoiceButtons: ({ label, options, value, onChange }: { label: string; options: { value: string; label: string }[]; value: string; onChange: (value: string) => void }) => <div role="radiogroup" aria-label={label}>{options.map(option => <button type="button" role="radio" aria-checked={value === option.value} key={option.value} onClick={() => onChange(option.value)}>{option.label}</button>)}</div>,
}));
vi.mock('@/components/ui/standard/DateTimePicker', () => ({
  DateTimePicker: ({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) => <input aria-label={label} value={value} onChange={event => onChange(event.target.value)} />,
}));

import SnapchatCampaigns from './SnapchatCampaigns';

const ACCOUNT = '497979f0-ea17-4971-8288-054883f1caca';
const view = (patch: Partial<SnapchatAdsView> = {}): SnapchatAdsView => ({
  campaigns_enabled: true, login_connected: true,
  accounts: [{ id: ACCOUNT, name: 'Pied piper Test Account', currency: 'USD', timezone: 'America/Los_Angeles', status: 'ACTIVE', test_account: true, organization_name: 'Hooli Inc', connected: true }],
  campaigns: [{
    campaign_id: '00000000-0000-4000-8000-000000000001', external_id: '7c074b60-3ae7-4975-bc1d-5785cc0be2c8', name: 'حملة المشروع', account_id: ACCOUNT,
    state: 'needs_checking', lifetime_budget: 100, currency: 'USD', created_at: '2026-11-17T09:00:00Z', spend: 0, impressions: 0, clicks: 0, days_read: 0,
  }],
  turn_on: { available: false, reason: 'payment_answer_pending' },
  ...patch,
});
const oneEach: SnapchatCreativeChoices = {
  media: [{ id: 'a7bee653-1865-41cf-8cee-8ab85a205837', name: 'Media A - Video' }],
  profiles: [{ id: 'c0ea278b-0449-4369-88d6-636e5d925f70', display_name: 'ARBIZ Test' }],
  profiles_readable: true,
};
function api(data = view(), choices: SnapchatCreativeChoices = oneEach): SnapchatAdsApi {
  return {
    billing:vi.fn(async()=>({accounts:[],protection:[]})),billingAction:vi.fn(async()=>({accounts:[],protection:[]})),lifecycle:vi.fn(async()=>({state:'confirmed'})),
    view: vi.fn(async () => data), creative: vi.fn(async () => choices),
    available: vi.fn(async () => ({ accounts: [
      { id: 'acct_live', name: 'Live account', currency: 'SAR', timezone: 'Asia/Riyadh', status: 'ACTIVE', organization_name: 'Client Org', roles: ['admin'], added: false },
      { id: ACCOUNT, name: 'Pied piper Test Account', currency: 'USD', timezone: null, status: 'ACTIVE', organization_name: 'Hooli Inc', roles: ['admin'], added: true },
    ] })),
    addAccount: vi.fn(async () => ({ id: 'acct_live', name: 'Live account', currency: 'SAR', test_account: false })),
    create: vi.fn(async () => ({ state: 'confirmed' as const, external_id: '7c074b60-3ae7-4975-bc1d-5785cc0be2c8' })),
    sync: vi.fn(async () => ({ days: 0 })),
  };
}
type Node = { children: Array<Node | string> | null };
const textOf = (node: Node | string | null): string => node === null ? '' : typeof node === 'string' ? node : (node.children ?? []).map(textOf).join('');
const all = (renderer: ReactTestRenderer) => textOf(renderer.toJSON() as unknown as Node);
const button = (renderer: ReactTestRenderer, label: string) => renderer.root.find(node => node.type === 'button' && textOf(node as unknown as Node).includes(label));
async function render(client: SnapchatAdsApi) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<MemoryRouter><SnapchatCampaigns api={client} /></MemoryRouter>); });
  return renderer;
}
const input = (renderer: ReactTestRenderer, label: string) => renderer.root.find(node => (node.type === 'input' || node.type === 'textarea') && node.props['aria-label'] === label);
async function type(renderer: ReactTestRenderer, label: string, value: string) {
  await act(async () => { input(renderer, label).props.onChange({ target: { value } }); });
}

beforeEach(() => { flags.enabled = true; flags.ar = true; flags.can = true; flags.campaigns = true; });

describe('Your Snapchat campaigns', () => {
  it('shows nothing and calls nothing while the route is off', async () => {
    flags.enabled = false;
    const client = api();
    expect((await render(client)).toJSON()).toBeNull();
    expect(client.view).not.toHaveBeenCalled();
  });

  it('marks the test account, says what needs checking, and keeps turn-on disabled with its reason', async () => {
    const renderer = await render(api());
    const text = all(renderer);
    expect(text).toContain('حملاتك على سناب شات');
    expect(text).toContain('حساب تجريبي لا يعرض إعلانات أبداً');
    expect(text).toContain('تحتاج تحققاً');
    expect(text).toContain('لن ترسل وصل طلباً مكرراً');
    expect(text).not.toMatch(/[٠-٩]/);
    const turnOn = button(renderer, 'تشغيل');
    expect(turnOn.props.disabled).toBe(true);
    expect(turnOn.props['aria-describedby']).toBe('snapchat-turn-on-reason');
    flags.ar = false;
    const english = all(await render(api()));
    expect(english).toContain('Your Snapchat campaigns');
    expect(english).toContain("waits for Snap's answer");
  });

  it('points to Connections when no Snapchat login is connected', async () => {
    const renderer = await render(api(view({ login_connected: false, accounts: [], campaigns: [] })));
    expect(all(renderer)).toContain('اربط سناب شات أولاً من الحسابات المتصلة');
    expect(renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('إضافة حساب إعلانات'))).toHaveLength(0);
  });

  it('adds an ad account the login reaches', async () => {
    const client = api();
    const renderer = await render(client);
    await act(async () => { button(renderer, 'إضافة حساب إعلانات').props.onClick(); });
    expect(all(renderer)).toContain('مضاف');
    const add = renderer.root.find(node => node.type === 'button' && textOf(node as unknown as Node) === 'إضافة');
    await act(async () => { add.props.onClick(); });
    expect(client.addAccount).toHaveBeenCalledWith('acct_live');
    expect(all(renderer)).toContain('أُضيف حساب الإعلانات «Live account».');
  });

  it('creates paused with the account currency shown and the form’s values', async () => {
    const client = api();
    const renderer = await render(client);
    await act(async () => { button(renderer, 'حملة سناب شات جديدة').props.onClick(); });
    expect(all(renderer)).toContain('حساب تجريبي: لا يعرض إعلانات أبداً، والمبالغ بعملته (USD).');
    await type(renderer, 'حملة وصل', '00000000-0000-4000-8000-000000000001');
    await type(renderer, 'الميزانية الكاملة', '100');
    await type(renderer, 'أعلى مزايدة', '0.5');
    await type(renderer, 'البداية (بتوقيت الرياض)', '2099-11-20T09:00');
    await type(renderer, 'النهاية (بتوقيت الرياض)', '2099-11-30T18:00');
    expect(input(renderer, 'الفيديو').props.value).toBe('a7bee653-1865-41cf-8cee-8ab85a205837');
    expect(input(renderer, 'الملف العام الذي يظهر الإعلان باسمه').props.value).toBe('c0ea278b-0449-4369-88d6-636e5d925f70');
    await type(renderer, 'العنوان', 'Homes in Riyadh');
    await type(renderer, 'رابط صفحة الهبوط (HTTPS)', 'https://example.com/p');
    await act(async () => { renderer.root.findByProps({ id: 'snapchat-campaign-form' }).props.onSubmit({ preventDefault() {} }); });
    expect(client.create).toHaveBeenCalledWith({
      campaign_id: '00000000-0000-4000-8000-000000000001', ad_account_id: ACCOUNT, lifetime_budget: 100,
      start_date_time: '2099-11-20 09:00:00', end_date_time: '2099-11-30 18:00:00', bid: 0.5,
      top_snap_media_id: 'a7bee653-1865-41cf-8cee-8ab85a205837', headline: 'Homes in Riyadh', profile_id: 'c0ea278b-0449-4369-88d6-636e5d925f70',
      call_to_action: 'VIEW', url: 'https://example.com/p',
    });
    expect(all(renderer)).toContain('أُنشئت حملة سناب شات متوقفة. لم يبدأ أي إنفاق.');
  });

  it('tags test-account drafts in the table and puts the waiting line under Turn on', async () => {
    const renderer = await render(api());
    const row = renderer.root.find(node => node.type === 'tr' && textOf(node as unknown as Node).includes('حملة المشروع'));
    expect(textOf(row as unknown as Node)).toContain('حساب تجريبي');
    expect(textOf(row as unknown as Node)).toContain('ينتظر رد سناب شات');
    expect(all(renderer)).not.toContain(ACCOUNT);
  });

  it('says what to do when Snap lists no ready video or no Public Profile, with reload', async () => {
    const renderer = await render(api(view(), { media: [], profiles: [], profiles_readable: false }));
    await act(async () => { button(renderer, 'حملة سناب شات جديدة').props.onClick(); });
    const text = all(renderer);
    expect(text).toContain('ارفع فيديو عمودياً في Snap Ads Manager أولاً');
    expect(text).toContain('لم تسمح سناب شات بقراءة الملفات العامة بعد');
    const empty = await render(api(view(), { media: oneEach.media, profiles: [], profiles_readable: true }));
    await act(async () => { button(empty, 'حملة سناب شات جديدة').props.onClick(); });
    expect(all(empty)).toContain('أنشئ ملفاً عاماً في Snap Business Manager أولاً');
  });

  it('says why Create paused is off when there is no Wassel campaign', async () => {
    flags.campaigns = false;
    const renderer = await render(api());
    await act(async () => { button(renderer, 'حملة سناب شات جديدة').props.onClick(); });
    expect(button(renderer, 'أنشئها متوقفة').props.disabled).toBe(true);
    expect(all(renderer)).toContain('لا توجد حملة في وصل بعد.');
  });
});
