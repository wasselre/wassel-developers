import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { standardMarketingFooter } from '../StandardControls';
import { GoogleRequestError, type GoogleAdsApi, type GoogleCampaignsView, type GoogleFeeNotice } from '@/lib/googleAds/client';
import type { WalletSummary } from '@/pages/Settings/Plan/planApi';
import { formatDate } from '@/components/ui/standard/dates';

const flags = vi.hoisted(() => ({ enabled: true, ar: true, can: true }));
vi.mock('@/components/ui/standard/HelpButton', async () => (await import('./listTestKit')).helpMock);
vi.mock('@/components/ui/standard/ActionsMenu', async () => (await import('./listTestKit')).menuMock);
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/google-ads' ? flags.enabled : true }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => flags.can }));
vi.mock('../StudioWorkspace', () => ({
  useStudio: () => ({
    ar: flags.ar, text: (arabic: string, english: string) => flags.ar ? arabic : english, project: '', href: (path: string) => path,
    data: { campaigns: [{ id: '00000000-0000-4000-8000-000000000001', name: 'حملة وصل التجريبية', project_id: null }] },
  }),
  ErrorNotice: ({ error }: { error: string | null }) => error ? <div role="alert">{error}</div> : null,
  PlusButton: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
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
vi.mock('./FeeNotice', () => ({ default: () => <div>إشعار الرسوم</div> }));

import GoogleCampaigns, { exactGoogleHoldAmount } from './GoogleCampaigns';

const fee: GoogleFeeNotice = { route: 'google_ads', version: '2026-11-17', fee_pct: 30, terms_url: 'https://wassel.re/terms', accepted: true, accepted_at: null, accepted_by_name: null };
const view = (): GoogleCampaignsView => ({
  customer: { id: '1234567890', customer_id_dashed: '123-456-7890', display_name: 'حساب العميل', currency: 'SAR', connected: true },
  fee_notice: fee, fee_notice_enabled: true, outside_spend_events: [],
  billing: {
    customer_id: '1234567890', manager_id: '1234567890', manager_link_id: '7788', link_status: 'active', billing_setup_id: '8899',
    billing_status: 'approved', billing_start_date_time: '2026-11-16 00:00:00', payments_account: 'customers/1234567890/paymentsAccounts/1234-5678-9012-3456', detail: null,
    checked_at: null, updated_by: null, updated_at: null, wassel_payer: true,
  },
  campaigns: [{
    external_id: '42', campaign_id: '00000000-0000-4000-8000-000000000001', name: 'حملة البحث', status: 'PAUSED', lifetime_budget: 100.2,
    ends_at: '2099-01-01T00:00:00Z', hold: { amount_held: 0, amount_settled: 0, status: 'open' }, google_cost: 14.68, impressions: 1079, clicks: 42,
  }],
});
function fixture() {
  const api: GoogleAdsApi = {
    campaigns: vi.fn(async () => view()), billing: vi.fn(async () => ({ enabled: false })),
    create: vi.fn(async () => ({ state: 'confirmed' as const, externalCampaignId: '42' })),
    activate: vi.fn(async () => ({ state: 'confirmed' as const })), pause: vi.fn(async () => ({ state: 'confirmed' as const })),
    end: vi.fn(async () => ({ state: 'confirmed' as const, status: 'ending' })),
    recheck: vi.fn(async () => ({ state: 'confirmed' as const, status: 'ENABLED' })), sync: vi.fn(async () => ({ rows: [] })),
    billingLink: vi.fn(), billingSetup: vi.fn(), billingStop: vi.fn(), billingRecheck: vi.fn(), feeNotice: vi.fn(async () => fee), acceptFeeNotice: vi.fn(async () => fee),
    editView: vi.fn(async () => { throw new GoogleRequestError(503, 'google_unavailable'); }), changeBudget: vi.fn(), addKeywords: vi.fn(), keywordStatus: vi.fn(), removeKeyword: vi.fn(), editAd: vi.fn(),
  };
  return { api };
}
const walletSummary = (available = 1000): WalletSummary => ({
  mode: 'wallet', shadow: false, state: 'active', balance_sar: available, included_sar: 0, included_month: null,
  held_sar: 0, floor_sar: 0, available_sar: available, owed_sar: 0, grace_since: null, read_only_on: null,
  runway_days: null, today_spend_sar: 0, alarm_sar: 0, low_balance_sar: 0, low: false,
});
type Node = { children: Array<Node | string> | null };
const textOf = (node: Node | string | null): string => node === null ? '' : typeof node === 'string' ? node : (node.children ?? []).map(textOf).join('');
const all = (renderer: ReactTestRenderer) => textOf(renderer.toJSON() as unknown as Node);
const button = (renderer: ReactTestRenderer, label: string) => renderer.root.find(node => node.type === 'button' && textOf(node as unknown as Node).includes(label));
async function render(api: GoogleAdsApi, wallet: { summary: () => Promise<WalletSummary> } = { summary: async () => walletSummary() }) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<MemoryRouter><GoogleCampaigns api={api} wallet={wallet} /></MemoryRouter>); });
  return renderer;
}

// The form refuses a start in the past, so the screen tests run on a fixed day (Riyadh 19 Nov 2026, 12:00).
beforeEach(() => {
  flags.enabled = true; flags.ar = true; flags.can = true;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T09:00:00Z'));
});
afterEach(() => { vi.useRealTimers(); });

describe('Google campaign screen', () => {
  it('renders nothing and makes no request while the service is off', async () => {
    flags.enabled = false;
    const f = fixture();
    expect((await render(f.api)).toJSON()).toBeNull();
    expect(f.api.campaigns).not.toHaveBeenCalled();
  });

  it('shows Arabic with Western digits, the exact hold and fee, wallet balance, and one primary dialog action', async () => {
    const summary = vi.fn(async () => walletSummary());
    const f = fixture();
    const renderer = await render(f.api, { summary });
    expect(all(renderer)).toContain('حملاتك على Google');
    expect(all(renderer)).toContain('123-456-7890');
    expect(all(renderer)).not.toMatch(/[٠-٩]/);
    expect(all(renderer)).not.toContain('SAR');
    expect(button(renderer, 'تشغيل').props.className).not.toContain('primary');
    expect(button(renderer, 'حملة Google Search جديدة').props.className).not.toContain('primary');
    await act(async () => { button(renderer, 'تشغيل').props.onClick(); });
    expect(exactGoogleHoldAmount(100.2, 30)).toBe('130.26');
    expect(textOf(renderer.root.findByProps({ 'data-testid': 'google-hold-amount' }) as unknown as Node)).toContain('130.26');
    expect(all(renderer)).toContain('رسوم وصل:');
    expect(all(renderer)).toContain('30.06');
    expect(all(renderer)).toContain('30%');
    expect(all(renderer)).toContain('الرصيد المتاح في المحفظة:');
    expect(summary).toHaveBeenCalledOnce();
    expect(button(renderer, 'احجز وشغّل').props.className).toContain('primary');
    await act(async () => { button(renderer, 'احجز وشغّل').props.onClick(); });
    expect(f.api.activate).toHaveBeenCalledWith('42');
    expect(f.api.campaigns).toHaveBeenCalledTimes(2);
  });

  it('disables turn-on and links to the existing wallet page when available balance is insufficient', async () => {
    const f = fixture();
    const renderer = await render(f.api, { summary: async () => walletSummary(50) });
    await act(async () => { button(renderer, 'تشغيل').props.onClick(); });
    expect(all(renderer)).toContain('الرصيد المتاح لا يكفي');
    expect(button(renderer, 'احجز وشغّل').props.disabled).toBe(true);
    expect(renderer.root.find(node => node.type === 'a' && node.props.href === '/settings/plan')).toBeTruthy();
    expect(f.api.activate).not.toHaveBeenCalled();
  });

  it('turns a refusal code into a plain Arabic sentence without showing the code', async () => {
    const f = fixture();
    f.api.activate = vi.fn(async () => { throw new GoogleRequestError(409, 'outside_spend'); });
    const renderer = await render(f.api);
    await act(async () => { button(renderer, 'تشغيل').props.onClick(); });
    await act(async () => { button(renderer, 'احجز وشغّل').props.onClick(); });
    expect(all(renderer)).toContain('هناك إنفاق على حملات أخرى');
    expect(all(renderer)).not.toContain('outside_spend');
  });

  it('retries a failed campaign load', async () => {
    const f = fixture();
    f.api.campaigns.mockRejectedValueOnce(new GoogleRequestError(0, 'network'));
    const renderer = await render(f.api);
    expect(all(renderer)).toContain('تعذر الوصول إلى الخادم');
    await act(async () => { button(renderer, 'إعادة المحاولة').props.onClick(); });
    expect(f.api.campaigns).toHaveBeenCalledTimes(2);
    expect(all(renderer)).toContain('حملة البحث');
  });

  it('shows outside-spend names, automatic pause and a formatted clear date inside bdi elements', async () => {
    const f = fixture();
    const data = view();
    data.outside_spend_events = [{
      customer_id: '1234567890', campaign_name: 'حملة مباشرة', cost_micros: '1000000', window_from: '2026-11-01', window_to: '2026-11-17',
      clears_on: '2026-12-01', paused: true, detail: null, created_at: '2026-11-17T00:00:00Z',
    }];
    f.api.campaigns = vi.fn(async () => data);
    const renderer = await render(f.api);
    const clearDate = formatDate('2026-12-01', new Date(), 'ar');
    expect(all(renderer)).toContain('لا يمكن التراجع عن الإنفاق السابق');
    expect(all(renderer)).toContain('أُوقفت تلقائياً');
    expect(all(renderer)).toContain(clearDate);
    expect(all(renderer)).not.toContain('2026-12-01');
    expect(renderer.root.findAll(node => node.type === 'bdi' && textOf(node as unknown as Node) === 'حملة مباشرة')).toHaveLength(1);
    expect(renderer.root.findAll(node => node.type === 'bdi' && textOf(node as unknown as Node) === clearDate)).toHaveLength(1);
  });

  it('describes a zero-cost outside campaign as recorded, not as an existing spend block', async () => {
    flags.ar = false;
    const f = fixture();
    const data = view();
    data.outside_spend_events = [{
      customer_id: '1234567890', campaign_name: 'Direct campaign', cost_micros: '0', window_from: '2026-11-01', window_to: '2026-11-17',
      clears_on: '2026-11-17', paused: true, detail: null, created_at: '2026-11-17T00:00:00Z',
    }];
    f.api.campaigns = vi.fn(async () => data);
    const renderer = await render(f.api);
    expect(all(renderer)).toContain(`recorded on ${formatDate('2026-11-17', new Date(), 'en')}`);
    expect(all(renderer)).not.toContain('block clears on');
  });

  it('disables new campaign with a Connections reason when no connected SAR customer exists', async () => {
    const f = fixture();
    const data = view();
    data.customer = null;
    f.api.campaigns = vi.fn(async () => data);
    const renderer = await render(f.api);
    expect(button(renderer, 'حملة Google Search جديدة').props.disabled).toBe(true);
    expect(all(renderer)).toContain('إنشاء حملة يحتاج حساب Google Ads متصلاً بالريال السعودي');
    expect(renderer.root.findAll(node => node.type === 'a' && node.props.href === '/m/connections').length).toBeGreaterThan(0);
  });

  it('blocks Turn on with the reviewed explanation when the fee notice is switched off', async () => {
    flags.ar = false;
    const f = fixture();
    const data = view();
    data.fee_notice_enabled = false;
    f.api.campaigns = vi.fn(async () => data);
    const renderer = await render(f.api);
    expect(all(renderer)).toContain("Turning on needs Wassel's fee notice, which is not switched on yet.");
    expect(renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('Turn on'))).toHaveLength(0);
    expect(f.api.feeNotice).not.toHaveBeenCalled();
  });

  it('blocks Turn on when Wassel billing is switched off', async () => {
    const f = fixture();
    const data = view();
    data.billing = null;
    f.api.campaigns = vi.fn(async () => data);
    const renderer = await render(f.api);
    expect(all(renderer)).toContain('لا يمكن لوصل الدفع لـ Google بعد.');
    expect(renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('تشغيل'))).toHaveLength(0);
  });

  it('blocks Turn on until Wassel is the payer', async () => {
    flags.ar = false;
    const f = fixture();
    const data = view();
    data.billing!.wassel_payer = false;
    f.api.campaigns = vi.fn(async () => data);
    const renderer = await render(f.api);
    expect(all(renderer)).toContain("Wassel isn't the payer yet — finish the link and billing setup in Connections.");
    expect(renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('Turn on'))).toHaveLength(0);
  });

  it('offers Check at Google for an unclear enable instead of another Turn on', async () => {
    const f = fixture();
    const data = view();
    data.campaigns[0]!.status = 'enable_unclear';
    f.api.campaigns = vi.fn(async () => data);
    const renderer = await render(f.api);
    expect(all(renderer)).toContain('تحتاج تحققاً');
    await act(async () => { button(renderer, 'تحقق في Google').props.onClick(); });
    expect(f.api.recheck).toHaveBeenCalledWith('42');
    expect(f.api.activate).not.toHaveBeenCalled();
    expect(all(renderer)).toContain('الحجز باقٍ');
  });

  it('says that an unclear enable kept the wallet hold', async () => {
    const f = fixture();
    f.api.activate = vi.fn(async () => { throw new GoogleRequestError(409, 'enable_unconfirmed'); });
    const renderer = await render(f.api);
    await act(async () => { button(renderer, 'تشغيل').props.onClick(); });
    await act(async () => { button(renderer, 'احجز وشغّل').props.onClick(); });
    expect(all(renderer)).toContain('الحجز ما زال قائماً');
    expect(all(renderer)).not.toContain('enable_unconfirmed');
  });

  it('shows the payer-ready next step and a short stop reason without manager jargon', async () => {
    const f = fixture();
    const renderer = await render(f.api);
    expect(all(renderer)).toContain('وصل هي الجهة الدافعة؛ يمكن تشغيل الحملات');
    expect(all(renderer)).not.toContain('مدير وصل');

    const stopped = fixture();
    const data = view();
    data.billing!.billing_status = 'stop_requested';
    data.billing!.wassel_payer = false;
    stopped.api.campaigns = vi.fn(async () => data);
    const stoppedRenderer = await render(stopped.api);
    expect(all(stoppedRenderer)).toContain('الدفع موقوف — راجع إعداد الدفع');
  });

  it('confirms delayed early ending with a bdi campaign name and does not claim immediate release', async () => {
    const f = fixture();
    const data = view();
    data.campaigns[0]!.status = 'ENABLED';
    f.api.campaigns = vi.fn(async () => data);
    const renderer = await render(f.api);
    await act(async () => { button(renderer, 'إيقاف').props.onClick(); });
    expect(all(renderer)).toContain('يعود المبلغ غير المستخدم بعد التسوية أو تاريخ الانتهاء');
    await act(async () => { button(renderer, 'إنهاء وإرجاع المبلغ غير المستخدم').props.onClick(); });
    expect(f.api.end).not.toHaveBeenCalled();
    expect(all(renderer)).toContain('يُعاد المبلغ غير المستخدم بعد 24 ساعة، بعد تسوية تكاليف Google المتأخرة.');
    const dialog = renderer.root.find(node => node.props.role === 'dialog');
    expect(dialog.findAll(node => node.type === 'bdi' && textOf(node as unknown as Node) === 'حملة البحث')).toHaveLength(1);
    await act(async () => { button(renderer, 'أوقف وابدأ الإنهاء').props.onClick(); });
    expect(f.api.end).toHaveBeenCalledWith('42');
    expect(all(renderer)).toContain('تنتهي الحملة. يُعاد المبلغ غير المستخدم بعد 24 ساعة، بعد تسوية تكاليف Google المتأخرة.');
    expect(all(renderer)).not.toContain('انتهت الحملة وسُوّي إنفاقها.');
  });

  it('shows the exact ending status and offers Try again instead of Turn on', async () => {
    const f = fixture();
    const data = view();
    data.campaigns[0]!.status = 'ending';
    f.api.campaigns = vi.fn(async () => data);
    const renderer = await render(f.api);
    expect(renderer.root.findAll(node => textOf(node as unknown as Node) === 'تنتهي').length).toBeGreaterThan(0);
    expect(all(renderer)).toContain('يُعاد المبلغ غير المستخدم بعد 24 ساعة، بعد تسوية تكاليف Google المتأخرة.');
    expect(all(renderer)).not.toContain('خلال 24 ساعة');
    expect(textOf(button(renderer, 'إعادة المحاولة') as unknown as Node)).toBe('إعادة المحاولة');
    expect(renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('تشغيل'))).toEqual([]);
  });

  it('uses noValidate, bilingual match labels and field-level errors, then sends a paused Search input', async () => {
    const f = fixture();
    const renderer = await render(f.api);
    await act(async () => { button(renderer, 'حملة Google Search جديدة').props.onClick(); });
    const form = () => renderer.root.findByProps({ id: 'google-search-campaign-form' });
    expect(form().props.noValidate).toBe(true);
    expect(all(renderer)).toContain('مطابقة تامة');
    expect(all(renderer)).toContain('مطابقة العبارة');
    expect(all(renderer)).toContain('مطابقة واسعة');
    expect(all(renderer)).toContain('التامة تطابق العبارة نفسها');
    await act(async () => { form().props.onSubmit({ preventDefault: vi.fn() }); });
    expect(f.api.create).not.toHaveBeenCalled();
    expect(all(renderer)).toContain('اختر حملة وصل.');
    expect(all(renderer)).toContain('أدخل ميزانية موجبة');
    expect(renderer.root.findAllByProps({ role: 'alert' }).length).toBeGreaterThan(3);

    const field = (label: string) => renderer.root.find(node => (node.type === 'input' || node.type === 'textarea') && node.props['aria-label'] === label);
    await act(async () => {
      field('حملة وصل').props.onChange({ target: { value: '00000000-0000-4000-8000-000000000001' } });
      field('الميزانية الكاملة (ر.س)').props.onChange({ target: { value: '100.20' } });
      field('البداية (بتوقيت الرياض)').props.onChange({ target: { value: '2026-11-20T09:00' } });
      field('النهاية (بتوقيت الرياض)').props.onChange({ target: { value: '2026-11-30T18:00' } });
      field('رابط صفحة الهبوط (HTTPS)').props.onChange({ target: { value: 'https://example.com/homes' } });
      field('الكلمات المفتاحية، واحدة في كل سطر').props.onChange({ target: { value: 'synthetic homes' } });
      field('العناوين، واحد في كل سطر').props.onChange({ target: { value: 'One\nTwo\nThree' } });
      field('الأوصاف، واحد في كل سطر').props.onChange({ target: { value: 'First\nSecond' } });
    });
    expect(all(renderer)).toContain('3/15');
    expect(all(renderer)).toContain('5/30');
    expect(all(renderer)).toContain('6/90');
    await act(async () => { form().props.onSubmit({ preventDefault: vi.fn() }); });
    expect(f.api.create).toHaveBeenCalledWith({
      campaign_id: '00000000-0000-4000-8000-000000000001', lifetime_budget: 100.2,
      start_date_time: '2026-11-20 09:00:00', end_date_time: '2026-11-30 18:00:00',
      keywords: [{ text: 'synthetic homes', match_type: 'EXACT' }], headlines: ['One', 'Two', 'Three'],
      descriptions: ['First', 'Second'], final_url: 'https://example.com/homes',
    });
    expect(all(renderer)).toContain('أُنشئت حملة Google متوقفة');
  });

  async function fillAndSubmit(renderer: ReactTestRenderer, dates = { start: '2026-12-10T00:00', end: '2026-12-19T00:00' }) {
    await act(async () => { button(renderer, flags.ar ? 'حملة Google Search جديدة' : 'New Google Search campaign').props.onClick(); });
    const field = (label: string) => renderer.root.find(node => (node.type === 'input' || node.type === 'textarea') && node.props['aria-label'] === label);
    const t = (arabic: string, english: string) => flags.ar ? arabic : english;
    await act(async () => {
      field(t('حملة وصل', 'Wassel campaign')).props.onChange({ target: { value: '00000000-0000-4000-8000-000000000001' } });
      field(t('الميزانية الكاملة (ر.س)', 'Lifetime budget (SAR)')).props.onChange({ target: { value: '500' } });
      field(t('البداية (بتوقيت الرياض)', 'Start (Riyadh time)')).props.onChange({ target: { value: dates.start } });
      field(t('النهاية (بتوقيت الرياض)', 'End (Riyadh time)')).props.onChange({ target: { value: dates.end } });
      field(t('رابط صفحة الهبوط (HTTPS)', 'Landing-page URL (HTTPS)')).props.onChange({ target: { value: 'https://example.com/homes' } });
      field(t('الكلمات المفتاحية، واحدة في كل سطر', 'Keywords, one per line')).props.onChange({ target: { value: 'synthetic homes' } });
      field(t('العناوين، واحد في كل سطر', 'Headlines, one per line')).props.onChange({ target: { value: 'One\nTwo\nThree' } });
      field(t('الأوصاف، واحد في كل سطر', 'Descriptions, one per line')).props.onChange({ target: { value: 'First\nSecond' } });
    });
    await act(async () => { renderer.root.findByProps({ id: 'google-search-campaign-form' }).props.onSubmit({ preventDefault: vi.fn() }); });
  }
  async function rerender(renderer: ReactTestRenderer, api: GoogleAdsApi) {
    await act(async () => { renderer.update(<MemoryRouter><GoogleCampaigns api={api} wallet={{ summary: async () => walletSummary() }} /></MemoryRouter>); });
  }

  it('keeps the created-paused message in the language shown after a switch (6 Dec)', async () => {
    flags.ar = false;
    const f = fixture();
    const renderer = await render(f.api);
    await fillAndSubmit(renderer);
    expect(all(renderer)).toContain('The Google campaign was created paused. No spending has started.');
    flags.ar = true;
    await rerender(renderer, f.api);
    expect(all(renderer)).toContain('أُنشئت حملة Google متوقفة. لم يبدأ أي إنفاق.');
    expect(all(renderer)).not.toContain('The Google campaign was created paused');
  });

  it('names the field Wassel refused, above the form and under the field, in the language shown (6 Dec)', async () => {
    flags.ar = false;
    const f = fixture();
    f.api.create = vi.fn(async () => { throw new GoogleRequestError(400, 'invalid_request', undefined, { error: 'invalid_request', code: 'invalid_request', field: 'campaign_id' }); });
    const renderer = await render(f.api);
    await fillAndSubmit(renderer);
    const alerts = () => renderer.root.findAllByProps({ role: 'alert' }).map(node => textOf(node as unknown as Node));
    expect(alerts()).toContain('Wassel didn’t accept this field: Wassel campaign. Check it and try again. Nothing was sent to Google.');
    expect(alerts()).toContain('Wassel didn’t accept this field. Check it and try again.');
    expect(all(renderer)).not.toContain('Some fields are incomplete or invalid');
    flags.ar = true;
    await rerender(renderer, f.api);
    expect(alerts()).toContain('لم تقبل وصل هذا الحقل: حملة وصل. راجعه ثم أعد المحاولة. لم يُرسل شيء إلى Google.');
    expect(alerts()).toContain('لم تقبل وصل هذا الحقل. راجعه ثم أعد المحاولة.');
  });

  it('says the route’s whole-day refusal in the form’s own words under End, in the language shown (7 Dec)', async () => {
    flags.ar = false;
    const f = fixture();
    // As the route answers a total budget of 3 whole days (api/_lib/googleAds/http.ts).
    f.api.create = vi.fn(async () => { throw new GoogleRequestError(400, 'invalid_request', undefined, { error: 'invalid_request', code: 'invalid_request',
      field: 'end_date_time', rule: 'total_budget_days', whole_days: 3, min_days: 4, max_days: 90 }); });
    const renderer = await render(f.api);
    await fillAndSubmit(renderer);
    const days = 'With a total budget, Google needs at least 4 whole days, from 12:00 am to 12:00 am Riyadh time. Whole days here: 3.';
    expect(alertsOf(renderer)).toEqual([`${days} Nothing was sent to Google.`, days]);
    flags.ar = true;
    await rerender(renderer, f.api);
    const ar = 'مع الميزانية الكاملة تحتاج Google 4 أيام كاملة على الأقل، من 12:00 ص إلى 12:00 ص بتوقيت الرياض. الأيام الكاملة هنا: 3.';
    expect(alertsOf(renderer)).toEqual([`${ar} لم يُرسل شيء إلى Google.`, ar]);
    // Past the maximum it says the maximum; a refusal without a usable count keeps the general note.
    flags.ar = false;
    for (const [details, note] of [
      [{ whole_days: 91 }, 'With a total budget, Google takes at most 90 days. Whole days here: 91.'],
      [{ whole_days: 'three' }, 'Wassel didn’t accept this field. Check it and try again.'],
    ] as const) {
      const g = fixture();
      g.api.create = vi.fn(async () => { throw new GoogleRequestError(400, 'invalid_request', undefined, { code: 'invalid_request', field: 'end_date_time', rule: 'total_budget_days', ...details }); });
      const second = await render(g.api);
      await fillAndSubmit(second);
      expect(alertsOf(second)).toContain(note);
    }
  });

  const alertsOf = (renderer: ReactTestRenderer) => renderer.root.findAllByProps({ role: 'alert' }).map(node => textOf(node as unknown as Node));

  it('shows Google’s reason for a refused create in plain words, in the language shown (7 Dec)', async () => {
    flags.ar = false;
    const f = fixture();
    f.api.create = vi.fn(async () => ({ state: 'failed' as const, google_reason: 'BUDGET_BELOW_PER_DAY_MINIMUM: The budget is too low. (minimum total: 450.00 SAR)' }));
    const renderer = await render(f.api);
    await fillAndSubmit(renderer);
    expect(alertsOf(renderer)).toContain('Google refused this campaign, and no money was spent. The budget is below what Google takes for these dates. The smallest total budget it takes: 450.00 SAR. This Wassel campaign can’t be sent to Google again; to try again, create a new Wassel campaign.');
    expect(all(renderer)).not.toContain('BUDGET_BELOW_PER_DAY_MINIMUM');
    flags.ar = true;
    await rerender(renderer, f.api);
    expect(alertsOf(renderer)).toContain('رفضت Google هذه الحملة، ولم يُصرف أي مبلغ. الميزانية أقل مما تقبله Google لهذه التواريخ. أقل ميزانية كاملة تقبلها: 450.00 SAR. لا يمكن إرسال حملة وصل هذه إلى Google مرة أخرى؛ للمحاولة من جديد أنشئ حملة وصل جديدة.');
  });

  it('shows Google’s own words for an error Wassel doesn’t know, and says when no reason was kept', async () => {
    flags.ar = false;
    const f = fixture();
    f.api.create = vi.fn(async () => ({ state: 'failed' as const, google_reason: 'SOMETHING_NEW: Google said something new.' }));
    const renderer = await render(f.api);
    await fillAndSubmit(renderer);
    expect(alertsOf(renderer).join(' ')).toContain('Google’s reason: SOMETHING_NEW: Google said something new.');
    const none = fixture();
    none.api.create = vi.fn(async () => ({ state: 'failed' as const }));
    const second = await render(none.api);
    await fillAndSubmit(second);
    // Without Google's words the refusal may be Wassel's own check, so Google isn't named.
    expect(alertsOf(second).join(' ')).toContain('The campaign was not created, and no money was spent. No reason was kept for it.');
    expect(alertsOf(second).join(' ')).not.toContain('Google refused');
  });

  it('marks a refused campaign in the list with Google’s reason, and offers no action on it', async () => {
    const f = fixture();
    const data = view();
    data.campaigns = [
      { ...data.campaigns[0]!, external_id: null as unknown as string, status: 'refused', ends_at: '2026-12-11T20:59:59Z', hold: null, google_reason: 'DURATION_TOO_LONG_FOR_TOTAL_BUDGET: Too long.' },
      { ...data.campaigns[0]!, external_id: null as unknown as string, campaign_id: '00000000-0000-4000-8000-000000000002', status: 'refused', ends_at: '2026-12-11T20:59:59Z', hold: null, google_reason: null },
    ];
    f.api.campaigns = vi.fn(async () => data);
    for (const ar of [false, true]) {
      flags.ar = ar;
      const renderer = await render(f.api);
      const notes = renderer.root.findAllByProps({ 'data-testid': 'google-refused-reason' }).map(node => textOf(node as unknown as Node));
      expect(all(renderer)).toContain(ar ? 'رفضتها Google' : 'Refused by Google');
      expect(all(renderer)).toContain(ar ? 'لم تُنشأ' : 'Not created');
      expect(notes).toEqual(ar
        ? ['مع الميزانية الكاملة تقبل Google حملة مدتها 90 يوماً على الأكثر. اختر مدة أقصر.', 'لم يُحفظ سبب لهذه الحملة.']
        : ['With a total budget, Google takes a campaign of at most 90 days. Choose a shorter schedule.', 'No reason was kept for this campaign.']);
      for (const label of ar ? ['تشغيل', 'تعديل', 'إنهاء الحملة', 'تحديث الأرقام'] : ['Turn on', 'Edit', 'End campaign', 'Update numbers']) {
        expect(renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node) === label)).toHaveLength(0);
      }
    }
  });

  it('says Google’s nameless date refusal in plain words, without the knock-on errors kept before the clean-up (7 Dec)', async () => {
    const missing = 'RESOURCE_NOT_FOUND: Resource was not found.';
    // As kept on TEST on 7 Dec 2026 before the server dropped knock-on errors: repeats, cut off at 240 characters.
    const kept = ['UNKNOWN: The error code is not in this version.', ...Array(6).fill(missing)].join(' · ').slice(0, 240);
    expect(kept.endsWith(missing)).toBe(false);
    const f = fixture();
    const data = view();
    data.campaigns = [
      { ...data.campaigns[0]!, external_id: null as unknown as string, status: 'refused', ends_at: '2026-12-12T20:59:59Z', hold: null, google_reason: kept },
      { ...data.campaigns[0]!, external_id: null as unknown as string, campaign_id: '00000000-0000-4000-8000-000000000002', status: 'refused', ends_at: '2026-12-12T20:59:59Z', hold: null,
        google_reason: 'UNKNOWN: The error code is not in this version. (field: end_date_time)' },
      { ...data.campaigns[0]!, external_id: null as unknown as string, campaign_id: '00000000-0000-4000-8000-000000000003', status: 'refused', ends_at: '2026-12-12T20:59:59Z', hold: null,
        google_reason: missing },
    ];
    f.api.campaigns = vi.fn(async () => data);
    flags.ar = false;
    const renderer = await render(f.api);
    const notes = renderer.root.findAllByProps({ 'data-testid': 'google-refused-reason' }).map(node => textOf(node as unknown as Node));
    expect(notes).toEqual([
      'Google refused with an error newer than the Google Ads version Wassel uses, so it has no name here. If the schedule is under 4 whole days, that is the likely cause.',
      'Google didn’t accept the campaign’s dates. With a total budget it needs at least 4 whole days and at most 90.',
      // Only a knock-on error: Google's words stay, since nothing else was said.
      `Google’s reason: ${missing}`,
    ]);
    expect(all(renderer)).not.toContain('RESOURCE_NOT_FOUND: Resource was not found. ·');
    flags.ar = true;
    await rerender(renderer, f.api);
    expect(renderer.root.findAllByProps({ 'data-testid': 'google-refused-reason' }).map(node => textOf(node as unknown as Node))[1])
      .toBe('لم تقبل Google تاريخي الحملة. مع الميزانية الكاملة تحتاج 4 أيام كاملة على الأقل و90 يوماً على الأكثر.');
  });

  it('checks Google’s total-budget dates before sending: no past start, 4 to 90 whole days (7 Dec)', async () => {
    // Today is 19 Nov 2026 in Riyadh (beforeEach).
    flags.ar = false;
    const cases: { start: string; end: string; alert: string }[] = [
      { start: '2026-11-18T00:00', end: '2026-11-25T00:00', alert: 'This start is in the past, and Google won’t take it. Choose today or a later day (Riyadh time).' },
      // 3 whole days: Google refused exactly this on TEST on 7 Dec 2026.
      { start: '2026-11-20T00:00', end: '2026-11-23T00:00', alert: 'With a total budget, Google needs at least 4 whole days, from 12:00 am to 12:00 am Riyadh time. Whole days here: 3.' },
      // 09:00 to 18:00 holds only the three whole days in between.
      { start: '2026-11-20T09:00', end: '2026-11-24T18:00', alert: 'Whole days here: 3.' },
      { start: '2026-11-20T00:00', end: '2027-02-19T00:00', alert: 'With a total budget, Google takes at most 90 days. Whole days here: 91.' },
    ];
    for (const dates of cases) {
      const f = fixture();
      const renderer = await render(f.api);
      await fillAndSubmit(renderer, dates);
      expect(f.api.create).not.toHaveBeenCalled();
      expect(alertsOf(renderer).join(' ')).toContain(dates.alert);
    }
    // Arabic, and the message follows a language switch.
    const f = fixture();
    const renderer = await render(f.api);
    await fillAndSubmit(renderer, { start: '2026-11-20T00:00', end: '2026-11-23T00:00' });
    flags.ar = true;
    await rerender(renderer, f.api);
    expect(alertsOf(renderer)).toContain('مع الميزانية الكاملة تحتاج Google 4 أيام كاملة على الأقل، من 12:00 ص إلى 12:00 ص بتوقيت الرياض. الأيام الكاملة هنا: 3.');
  });

  it('sends exactly 4 and exactly 90 whole days, and a start today, and shows the whole days first', async () => {
    flags.ar = false;
    for (const dates of [
      { start: '2026-11-20T00:00', end: '2026-11-24T00:00', days: '(4 days)' },
      { start: '2026-11-20T00:00', end: '2027-02-18T00:00', days: '(90 days)' },
      { start: '2026-11-19T00:00', end: '2026-11-23T00:00', days: '(4 days)' },
    ]) {
      const f = fixture();
      // The fake answers 'failed' so the form stays open and its whole-days line can be read after sending.
      f.api.create = vi.fn(async () => ({ state: 'failed' as const }));
      const renderer = await render(f.api);
      await fillAndSubmit(renderer, dates);
      expect(f.api.create).toHaveBeenCalledTimes(1);
      expect(textOf(renderer.root.findByProps({ 'data-testid': 'google-whole-days' }) as unknown as Node)).toContain(dates.days);
    }
    const f = fixture();
    f.api.create = vi.fn(async () => ({ state: 'failed' as const }));
    const renderer = await render(f.api);
    await fillAndSubmit(renderer, { start: '2026-11-20T00:00', end: '2026-11-24T00:00' });
    expect(textOf(renderer.root.findByProps({ 'data-testid': 'google-whole-days' }) as unknown as Node))
      .toBe(`Google runs whole days, Riyadh time: ${formatDate('2026-11-20', new Date(), 'en')} to ${formatDate('2026-11-23', new Date(), 'en')} (4 days). With a total budget, Google takes 4 to 90 whole days.`);
  });
});

describe('Google campaign screen when the customer pays Google', () => {
  const clientView = (): GoogleCampaignsView => ({ ...view(), payer: 'client', client_pays_enabled: true, billing: null, fee_notice_enabled: false,
    fee_notice: { ...fee, accepted: false } });

  it('says Google bills the customer’s own account, skips the fee notice, and holds nothing in the wallet', async () => {
    flags.ar = false;
    const summary = vi.fn(async () => walletSummary());
    const f = fixture();
    f.api.campaigns = vi.fn(async () => clientView());
    f.api.activate = vi.fn(async () => ({ state: 'confirmed' as const, status: 'ENABLED', payer: 'client', hold: null }));
    const renderer = await render(f.api, { summary });
    expect(all(renderer)).toContain('When one turns on, Google bills your own Google Ads account; nothing is held in your wallet.');
    expect(textOf(renderer.root.findByProps({ 'data-testid': 'google-client-pays' }) as unknown as Node)).toContain('nothing is held from your wallet');
    expect(all(renderer)).not.toContain('إشعار الرسوم');
    expect(all(renderer)).not.toContain("Turning on needs Wassel's fee notice");
    await act(async () => { button(renderer, 'Turn on').props.onClick(); });
    const dialog = renderer.root.findByProps({ role: 'dialog' });
    expect(textOf(dialog as unknown as Node)).toContain('Google bills your own Google Ads account for this campaign. Nothing is held in your wallet.');
    expect(textOf(dialog as unknown as Node)).not.toContain('Exact amount to be held');
    expect(textOf(dialog as unknown as Node)).not.toContain('Wassel fee');
    expect(renderer.root.findAllByProps({ 'data-testid': 'google-hold-amount' })).toHaveLength(0);
    expect(summary).not.toHaveBeenCalled();
    expect(renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('Hold and turn on'))).toHaveLength(0);
    const turnOn = renderer.root.findAll(node => node.type === 'button' && node.props.className === 'app-btn primary');
    expect(turnOn).toHaveLength(1);
    await act(async () => { turnOn[0]!.props.onClick(); });
    expect(f.api.activate).toHaveBeenCalledWith('42');
    expect(all(renderer)).toContain('Google bills your own Google Ads account; nothing was held in your wallet.');
  });

  it('shows the customer-billing refusal in plain Arabic and English, never the code', async () => {
    for (const ar of [true, false]) {
      flags.ar = ar;
      const f = fixture();
      f.api.campaigns = vi.fn(async () => clientView());
      f.api.activate = vi.fn(async () => { throw new GoogleRequestError(409, 'client_billing_missing', undefined, { payer: 'client' }); });
      const renderer = await render(f.api);
      await act(async () => { button(renderer, ar ? 'تشغيل' : 'Turn on').props.onClick(); });
      const primary = renderer.root.find(node => node.type === 'button' && node.props.className === 'app-btn primary');
      await act(async () => { primary.props.onClick(); });
      expect(all(renderer)).toContain(ar ? 'لا يوجد في حساب Google Ads هذا إعداد دفع معتمد وساري' : 'This Google Ads account has no approved, current billing setup');
      expect(all(renderer)).not.toContain('client_billing_missing');
    }
  });

  it('ends a campaign with no hold without promising money back, and updates its numbers without settlement', async () => {
    flags.ar = false;
    const f = fixture();
    const data = clientView();
    data.campaigns = [{ ...data.campaigns[0]!, status: 'ENABLED', hold: null }];
    f.api.campaigns = vi.fn(async () => data);
    f.api.end = vi.fn(async () => ({ state: 'confirmed' as const, status: 'ENDED', hold_closed: false }));
    f.api.sync = vi.fn(async () => ({ hold_id: null, rows: [] }));
    const renderer = await render(f.api);
    expect(renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('End and return unused money'))).toHaveLength(0);
    await act(async () => { button(renderer, 'Update numbers').props.onClick(); });
    expect(f.api.sync).toHaveBeenCalledWith('42');
    expect(all(renderer)).toContain('Nothing is settled from your wallet; Google bills your own account.');
    await act(async () => { button(renderer, 'End campaign').props.onClick(); });
    const dialog = renderer.root.findByProps({ role: 'dialog' });
    expect(textOf(dialog as unknown as Node)).toContain('Nothing is held in your wallet, so there is nothing to return');
    expect(textOf(dialog as unknown as Node)).not.toContain('Unused money returns');
    await act(async () => { button(renderer, 'Pause and end').props.onClick(); });
    expect(f.api.end).toHaveBeenCalledWith('42');
    expect(all(renderer)).toContain('The campaign has ended. Nothing was held, so there is nothing to return.');
  });

  it('pauses a campaign with no hold without mentioning returned money', async () => {
    flags.ar = false;
    const f = fixture();
    const data = clientView();
    data.campaigns = [{ ...data.campaigns[0]!, status: 'ENABLED', hold: null }];
    f.api.campaigns = vi.fn(async () => data);
    const renderer = await render(f.api);
    await act(async () => { button(renderer, 'Pause').props.onClick(); });
    expect(all(renderer)).toContain('Google confirmed the campaign is paused.');
    expect(all(renderer)).not.toContain('Unused money returns');
  });

  it('offers Update numbers on a paused campaign with no hold when no payer mode is on (2 Dec, E5 stage 1)', async () => {
    flags.ar = false;
    const f = fixture();
    const data: GoogleCampaignsView = { ...view(), payer: 'none', client_pays_enabled: false, fee_notice_enabled: false, billing: null,
      fee_notice: { ...fee, accepted: false } };
    data.campaigns = [{ ...data.campaigns[0]!, status: 'PAUSED', hold: null, google_cost: 0, impressions: 0, clicks: 0 }];
    f.api.campaigns = vi.fn(async () => data);
    f.api.sync = vi.fn(async () => ({ hold_id: null, rows: [] }));
    const renderer = await render(f.api);
    // Turning on stays unavailable: the reason shows instead of a button.
    expect(renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node) === 'Turn on')).toHaveLength(0);
    await act(async () => { button(renderer, 'Update numbers').props.onClick(); });
    expect(f.api.sync).toHaveBeenCalledWith('42');
    expect(all(renderer)).toContain('Nothing is settled from your wallet; Google bills your own account.');
  });

  it('keeps the Create paused button tied to its form, which the dialog draws its footer outside of', () => {
    const footer = standardMarketingFooter(<>
      <button className="app-btn">Cancel</button>
      <button type="submit" form="google-search-campaign-form" className="app-btn primary">Create paused</button>
    </>, false, 'Complete the required fields.');
    const renderer = create(<>{footer}</>);
    const submit = renderer.root.findAll(node => node.type === 'button' && node.props.type === 'submit' && textOf(node as unknown as Node).includes('Create paused'));
    expect(submit).toHaveLength(1);
    expect(submit[0]!.props.form).toBe('google-search-campaign-form');
  });

  it('keeps the Wassel-pays screen unchanged when Wassel pays', async () => {
    flags.ar = false;
    const f = fixture();
    f.api.campaigns = vi.fn(async () => ({ ...view(), payer: 'wassel' as const, client_pays_enabled: true }));
    const renderer = await render(f.api);
    expect(all(renderer)).toContain('Search campaigns are created paused and turn on only after fee, payer and wallet checks.');
    expect(renderer.root.findAllByProps({ 'data-testid': 'google-client-pays' })).toHaveLength(0);
    await act(async () => { button(renderer, 'Turn on').props.onClick(); });
    expect(button(renderer, 'Hold and turn on')).toBeTruthy();
  });
});

describe('Google campaign edits from the list', () => {
  it('offers Edit on a live campaign and opens the edit dialog, which reads Google', async () => {
    const f = fixture();
    const renderer = await render(f.api);
    await act(async () => { button(renderer, 'تعديل').props.onClick(); });
    expect(all(renderer)).toContain('تعديل حملة Google');
    expect(f.api.editView).toHaveBeenCalledWith('42');
  });

  it('offers no Edit on an ended campaign, nor without permission', async () => {
    const f = fixture();
    vi.mocked(f.api.campaigns).mockResolvedValue({ ...view(), campaigns: [{ ...view().campaigns[0]!, status: 'ENDED', hold: null }] });
    const ended = await render(f.api);
    expect(ended.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node) === 'تعديل')).toHaveLength(0);
    flags.can = false;
    const none = await render(fixture().api);
    expect(none.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node) === 'تعديل')).toHaveLength(0);
  });
});
