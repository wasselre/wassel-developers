import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleRequestError, type GoogleAdsApi, type GoogleCampaignsView, type GoogleFeeNotice } from '@/lib/googleAds/client';

const flags = vi.hoisted(() => ({ enabled: true, ar: true, can: true }));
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
  Field: ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <label>{label}{children}<small>{hint}</small></label>,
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

const fee: GoogleFeeNotice = { route: 'google_ads', version: '2026-11-16', fee_pct: 30, terms_url: 'https://wassel.re/terms', accepted: true, accepted_at: null, accepted_by_name: null };
const view = (): GoogleCampaignsView => ({
  customer: { id: '1234567890', customer_id_dashed: '123-456-7890', display_name: 'حساب العميل', currency: 'SAR', connected: true },
  fee_notice: fee, fee_notice_enabled: true,
  billing: {
    customer_id: '1234567890', manager_id: '1234567890', manager_link_id: '7788', link_status: 'active', billing_setup_id: '8899',
    billing_status: 'approved', payments_account: 'customers/1234567890/paymentsAccounts/1234-5678-9012-3456', detail: null,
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
    recheck: vi.fn(async () => ({ state: 'confirmed' as const, status: 'ENABLED' })), sync: vi.fn(async () => ({ rows: [] })),
    billingLink: vi.fn(), billingSetup: vi.fn(), billingRecheck: vi.fn(), feeNotice: vi.fn(async () => fee), acceptFeeNotice: vi.fn(async () => fee),
  };
  return { api };
}
type Node = { children: Array<Node | string> | null };
const textOf = (node: Node | string | null): string => node === null ? '' : typeof node === 'string' ? node : (node.children ?? []).map(textOf).join('');
const all = (renderer: ReactTestRenderer) => textOf(renderer.toJSON() as unknown as Node);
const button = (renderer: ReactTestRenderer, label: string) => renderer.root.find(node => node.type === 'button' && textOf(node as unknown as Node).includes(label));
async function render(api: GoogleAdsApi) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<MemoryRouter><GoogleCampaigns api={api} /></MemoryRouter>); });
  return renderer;
}

beforeEach(() => { flags.enabled = true; flags.ar = true; flags.can = true; });

describe('Google campaign screen', () => {
  it('renders nothing and makes no request while the service is off', async () => {
    flags.enabled = false;
    const f = fixture();
    expect((await render(f.api)).toJSON()).toBeNull();
    expect(f.api.campaigns).not.toHaveBeenCalled();
  });

  it('shows Arabic with Western digits and the exact two-decimal hold before activation', async () => {
    const f = fixture();
    const renderer = await render(f.api);
    expect(all(renderer)).toContain('حملاتك على Google');
    expect(all(renderer)).toContain('123-456-7890');
    expect(all(renderer)).not.toMatch(/[٠-٩]/);
    await act(async () => { button(renderer, 'تشغيل').props.onClick(); });
    expect(exactGoogleHoldAmount(100.2, 30)).toBe('130.26');
    expect(textOf(renderer.root.findByProps({ 'data-testid': 'google-hold-amount' }) as unknown as Node)).toContain('130.26');
    await act(async () => { button(renderer, 'احجز وشغّل').props.onClick(); });
    expect(f.api.activate).toHaveBeenCalledWith('42');
    expect(f.api.campaigns).toHaveBeenCalledTimes(2);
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

  it('validates the form locally, shows live 30/90 counters, and sends a paused Search input', async () => {
    const f = fixture();
    const renderer = await render(f.api);
    await act(async () => { button(renderer, 'حملة Google Search جديدة').props.onClick(); });
    const form = () => renderer.root.findByProps({ id: 'google-search-campaign-form' });
    await act(async () => { form().props.onSubmit({ preventDefault: vi.fn() }); });
    expect(f.api.create).not.toHaveBeenCalled();
    expect(all(renderer)).toContain('اختر حملة وصل.');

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
});
