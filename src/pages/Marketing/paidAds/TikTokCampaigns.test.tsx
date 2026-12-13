import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdRouteRequestError, type TikTokAdsApi, type TikTokAdsView, type TikTokCreativeChoices } from '@/lib/adRoutes/client';

const flags = vi.hoisted(() => ({ enabled: true, ar: true, can: true, campaigns: true }));
vi.mock('@/components/ui/standard/HelpButton', async () => (await import('./listTestKit')).helpMock);
vi.mock('@/components/ui/standard/ActionsMenu', async () => (await import('./listTestKit')).menuMock);
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/tiktok-ads' ? flags.enabled : true }));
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

import TikTokCampaigns from './TikTokCampaigns';

const view = (patch: Partial<TikTokAdsView> = {}): TikTokAdsView => ({
  advertiser_auth_enabled: true, campaigns_enabled: true,
  advertisers: [{ id: '123456789', name: 'حساب العميل', currency: 'SAR', timezone: 'Asia/Riyadh', status: 'STATUS_ENABLE', test_account: false, organization_name: null, connected: true }],
  campaigns: [{
    campaign_id: '00000000-0000-4000-8000-000000000001', external_id: '1800000000000001', name: 'حملة المشروع', account_id: '123456789',
    state: 'paused', lifetime_budget: 1250.5, currency: 'SAR', created_at: '2026-11-17T09:00:00Z', spend: 14.68, impressions: 1079, clicks: 42, days_read: 1,
  }],
  turn_on: { available: false, reason: 'payment_answer_pending' },
  ...patch,
});
const oneEach: TikTokCreativeChoices = {
  identities: [{ id: 'identity_synthetic', display_name: 'Riyadh Homes', username: 'riyadhhomes' }],
  videos: [{ id: 'video_synthetic', name: 'project-tour.mp4', duration: 31 }],
};
function api(data = view(), choices: TikTokCreativeChoices = oneEach): TikTokAdsApi {
  return {
    billing:vi.fn(async()=>({accounts:[],protection:[]})),billingAction:vi.fn(async()=>({accounts:[],protection:[]})),lifecycle:vi.fn(async()=>({state:'confirmed'})),
    view: vi.fn(async () => data), creative: vi.fn(async () => choices), connectStart: vi.fn(async () => ({ url: 'https://business-api.tiktok.com/portal/auth?state=s' })),
    create: vi.fn(async () => ({ state: 'confirmed' as const, external_id: '1800000000000001' })), sync: vi.fn(async () => ({ days: 1 })),
  };
}
type Node = { children: Array<Node | string> | null };
const textOf = (node: Node | string | null): string => node === null ? '' : typeof node === 'string' ? node : (node.children ?? []).map(textOf).join('');
const all = (renderer: ReactTestRenderer) => textOf(renderer.toJSON() as unknown as Node);
const button = (renderer: ReactTestRenderer, label: string) => renderer.root.find(node => node.type === 'button' && textOf(node as unknown as Node).includes(label));
const where = { search: '' };
function Where() { where.search = useLocation().search; return null; }
async function render(client: TikTokAdsApi, path = '/m/campaigns', open: (url: string) => void = () => undefined) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<MemoryRouter initialEntries={[path]}><TikTokCampaigns api={client} open={open} /><Where /></MemoryRouter>); });
  return renderer;
}
const input = (renderer: ReactTestRenderer, label: string) => renderer.root.find(node => (node.type === 'input' || node.type === 'textarea') && node.props['aria-label'] === label);
async function type(renderer: ReactTestRenderer, label: string, value: string) {
  await act(async () => { input(renderer, label).props.onChange({ target: { value } }); });
}

beforeEach(() => { flags.enabled = true; flags.ar = true; flags.can = true; flags.campaigns = true; });

describe('Your TikTok campaigns', () => {
  it('shows nothing and calls nothing while the route is off', async () => {
    flags.enabled = false;
    const client = api();
    const renderer = await render(client);
    expect(renderer.toJSON()).toBeNull();
    expect(client.view).not.toHaveBeenCalled();
  });

  it('reads in Arabic with Latin digits, and turn-on is disabled with its reason', async () => {
    const renderer = await render(api());
    const text = all(renderer);
    expect(text).toContain('حملاتك على تيك توك');
    expect(text).toContain('ينتظر رد تيك توك');
    expect(text).toContain('متوقفة');
    expect(text).not.toMatch(/[٠-٩]/);
    expect(text).toMatch(/1,250\.50/);
    const turnOn = button(renderer, 'تشغيل');
    expect(turnOn.props.disabled).toBe(true);
    expect(turnOn.props['aria-describedby']).toBe('tiktok-turn-on-reason');
    expect(renderer.root.findAll(node => typeof node.type === 'string' && node.props.id === 'tiktok-turn-on-reason')).toHaveLength(1);
  });

  it('reads in English', async () => {
    flags.ar = false;
    const renderer = await render(api());
    const text = all(renderer);
    expect(text).toContain('Your TikTok campaigns');
    expect(text).toContain("waits for TikTok's answer");
    expect(text).toContain('Paused');
    expect(text).toContain('Connect a TikTok ad account');
  });

  it('opens TikTok’s authorization page from Connect', async () => {
    const client = api();
    const assign = vi.fn();
    const renderer = await render(client, '/m/campaigns', assign);
    await act(async () => { button(renderer, 'ربط حساب إعلانات تيك توك').props.onClick(); });
    expect(client.connectStart).toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith('https://business-api.tiktok.com/portal/auth?state=s');
  });

  it('says what the authorization returned', async () => {
    expect(all(await render(api(), '/m/campaigns?tiktok_ads=connected&tiktok_ads_count=2'))).toContain('رُبطت حسابات إعلانات تيك توك: 2.');
    expect(all(await render(api(), '/m/campaigns?tiktok_ads_error=no_advertisers'))).toContain('لم تُعد تيك توك أي حساب إعلانات مخوّل');
  });

  it('hides Connect and New campaign without their switches or permissions, and explains', async () => {
    flags.can = false;
    const renderer = await render(api(view({ advertisers: [] })));
    expect(renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('ربط'))).toHaveLength(0);
    expect(all(renderer)).toContain('يربطه من يملك صلاحية إدارة الحسابات المتصلة');
    flags.can = true;
    const off = await render(api(view({ advertiser_auth_enabled: false, campaigns_enabled: false })));
    expect(off.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('حملة تيك توك جديدة'))).toHaveLength(0);
    expect(all(off)).toContain('إنشاء حملات تيك توك غير مفعّل لهذه الشركة بعد.');
  });

  it('creates paused with the form’s values and says no spending started', async () => {
    const client = api();
    const renderer = await render(client);
    await act(async () => { button(renderer, 'حملة تيك توك جديدة').props.onClick(); });
    await type(renderer, 'حملة وصل', '00000000-0000-4000-8000-000000000001');
    await type(renderer, 'الميزانية الكاملة (ر.س)', '150');
    await type(renderer, 'البداية (بتوقيت الرياض)', '2099-11-20T09:00');
    await type(renderer, 'النهاية (بتوقيت الرياض)', '2099-11-30T18:00');
    // One linked account and one video: both chosen for the person, nothing typed.
    expect(client.creative).toHaveBeenCalledWith('123456789');
    expect(input(renderer, 'حساب تيك توك الذي يظهر الإعلان باسمه').props.value).toBe('identity_synthetic');
    expect(input(renderer, 'الفيديو').props.value).toBe('video_synthetic');
    await type(renderer, 'نص الإعلان', 'شقق جاهزة في الرياض');
    await type(renderer, 'رابط صفحة الهبوط (HTTPS)', 'https://example.com/p');
    await act(async () => { renderer.root.findByProps({ id: 'tiktok-campaign-form' }).props.onSubmit({ preventDefault() {} }); });
    expect(client.create).toHaveBeenCalledWith({
      campaign_id: '00000000-0000-4000-8000-000000000001', advertiser_id: '123456789', lifetime_budget: 150,
      start_date_time: '2099-11-20 09:00:00', end_date_time: '2099-11-30 18:00:00', location_id: '102358', identity_id: 'identity_synthetic',
      video_id: 'video_synthetic', ad_text: 'شقق جاهزة في الرياض', call_to_action: 'LEARN_MORE', landing_page_url: 'https://example.com/p',
    });
    expect(all(renderer)).toContain('أُنشئت حملة تيك توك متوقفة. لم يبدأ أي إنفاق.');
  });

  it('refuses a budget that is not a positive amount and sends nothing; TikTok decides its own minimum', async () => {
    const client = api();
    const renderer = await render(client);
    await act(async () => { button(renderer, 'حملة تيك توك جديدة').props.onClick(); });
    await type(renderer, 'الميزانية الكاملة (ر.س)', '0');
    await act(async () => { renderer.root.findByProps({ id: 'tiktok-campaign-form' }).props.onSubmit({ preventDefault() {} }); });
    expect(all(renderer)).toContain('أدخل ميزانية موجبة');
    expect(all(renderer)).not.toContain('50 ر.س أو أكثر');
    expect(client.create).not.toHaveBeenCalled();
  });

  it('says to link a TikTok account or upload a video first, with reload, instead of a typed field', async () => {
    const client = api(view(), { identities: [], videos: [] });
    const renderer = await render(client);
    await act(async () => { button(renderer, 'حملة تيك توك جديدة').props.onClick(); });
    const text = all(renderer);
    expect(text).toContain('لا يوجد حساب تيك توك مرتبط بحساب الإعلانات هذا');
    expect(text).toContain('ارفع فيديو في TikTok Ads Manager أولاً');
    expect(renderer.root.findAll(node => node.type === 'input' && /معرّف/.test(String(node.props['aria-label'])))).toHaveLength(0);
    await act(async () => { renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node) === 'إعادة التحميل')[0]!.props.onClick(); });
    expect(client.creative).toHaveBeenCalledTimes(2);
  });

  it('lets the person choose when TikTok lists several accounts or videos', async () => {
    const client = api(view(), { identities: [...oneEach.identities, { id: 'identity_two', display_name: 'Second', username: null }], videos: [...oneEach.videos, { id: 'video_two', name: 'b.mp4', duration: null }] });
    const renderer = await render(client);
    await act(async () => { button(renderer, 'حملة تيك توك جديدة').props.onClick(); });
    expect(input(renderer, 'حساب تيك توك الذي يظهر الإعلان باسمه').props.value).toBe('');
    expect(input(renderer, 'الفيديو').props.value).toBe('');
  });

  it('says why Create paused is off when there is no Wassel campaign', async () => {
    flags.campaigns = false;
    const renderer = await render(api());
    await act(async () => { button(renderer, 'حملة تيك توك جديدة').props.onClick(); });
    expect(button(renderer, 'أنشئها متوقفة').props.disabled).toBe(true);
    expect(all(renderer)).toContain('لا توجد حملة في وصل بعد. أنشئ حملة أولاً');
  });

  it('shows ad accounts by name and currency, never their raw id, and tells twins apart', async () => {
    const twin = { ...view().advertisers[0]!, id: '987653456' };
    const renderer = await render(api(view({ advertisers: [view().advertisers[0]!, twin] })));
    const text = all(renderer);
    expect(text).not.toContain('123456789 ');
    expect(text).toContain('حساب العميل · SAR · …6789');
    expect(text).toContain('حساب العميل · SAR · …3456');
    const single = all(await render(api()));
    expect(single).toContain('حساب العميل · SAR');
    expect(single).not.toContain('123456789');
  });

  it('puts a quiet reason under each disabled Turn on', async () => {
    const renderer = await render(api());
    expect(all(renderer)).toContain('ينتظر رد تيك توك');
    flags.ar = false;
    expect(all(await render(api()))).toContain('Waiting for TikTok');
  });

  it('takes the authorization result out of the address after saying it', async () => {
    const renderer = await render(api(), '/m/campaigns?tiktok_ads=connected&tiktok_ads_count=1&tab=x');
    expect(all(renderer)).toContain('رُبط حساب إعلانات تيك توك واحد.');
    expect(where.search).toBe('?tab=x');
  });

  it('shows the refusal in words and offers retry', async () => {
    const client = api();
    client.view = vi.fn(async () => { throw new AdRouteRequestError(503, 'tiktok_unavailable'); });
    const renderer = await render(client);
    expect(all(renderer)).toContain('تعذر الوصول إلى تيك توك الآن');
    expect(button(renderer, 'إعادة المحاولة')).toBeTruthy();
  });
});
