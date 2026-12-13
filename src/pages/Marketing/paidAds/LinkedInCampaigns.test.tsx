import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LinkedinAdsApi, LinkedinCampaignsView } from '@/lib/linkedinAds/client';
import type { GoogleFeeNotice } from '@/lib/googleAds/client';
import type { WalletSummary } from '@/pages/Settings/Plan/planApi';

const flags = vi.hoisted(() => ({ enabled: true, ar: true, can: true, project: '' }));
vi.mock('@/components/ui/standard/HelpButton', async () => (await import('./listTestKit')).helpMock);
vi.mock('@/components/ui/standard/ActionsMenu', async () => (await import('./listTestKit')).menuMock);
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/linkedin-ads' ? flags.enabled : true }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => flags.can }));
vi.mock('../StudioWorkspace', () => ({
  useStudio: () => ({
    ar: flags.ar, text: (arabic: string, english: string) => flags.ar ? arabic : english, project: flags.project, href: (path: string) => flags.project ? `${path}${path.includes('?') ? '&' : '?'}project=${flags.project}` : path,
    data: { campaigns: [{ id: '00000000-0000-4000-8000-000000000001', name: 'حملة وصل التجريبية', project_id: null }] },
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
vi.mock('@/components/ui/standard/States', () => ({ LoadingShapes: ({ label }: { label: string }) => <p role="status">{label}</p> }));
const feeRoutes = vi.hoisted(() => [] as string[]);
vi.mock('./FeeNotice', () => ({ default: ({ route }: { route: string }) => { feeRoutes.push(route); return <div>إشعار الرسوم</div>; } }));

import LinkedInCampaigns, { linkedinPostUrn, riyadhWallTimeMs } from './LinkedInCampaigns';
import { LinkedinRequestError } from '@/lib/linkedinAds/client';
import { linkedinAdsErrorText } from '@/lib/linkedinAds/errors';

const fee: GoogleFeeNotice = { route: 'linkedin', version: '2026-11-17', fee_pct: 30, terms_url: 'https://wassel.re/terms', accepted: true, accepted_at: null, accepted_by_name: null };
const view = (change: Partial<LinkedinCampaignsView> = {}): LinkedinCampaignsView => ({
  account: { ad_account_id: '516986977', name: 'حساب لينكدإن', currency: 'SAR', status: 'ACTIVE', connected: true, ads_scopes: true },
  fee_notice: fee, fee_notice_enabled: true, billing_enabled: true,
  billing_admin: { ad_account_id: '516986977', status: 'wassel', serving_statuses: ['RUNNABLE'], detail: null, checked_at: '2026-11-17T09:00:00Z', wassel_since: '2026-11-17T09:00:00Z', stop_requested_at: null },
  outside_spend_events: [],
  campaigns: [{
    external_id: '360035215', campaign_id: '00000000-0000-4000-8000-000000000001', name: 'حملة لينكدإن', status: 'PAUSED', lifetime_budget: 100.2,
    ends_at: '2099-01-01T00:00:00Z', hold: null, linkedin_cost: 14.68, impressions: 1079, clicks: 42,
  }],
  ...change,
});
function fixture(data = view()) {
  const api: LinkedinAdsApi = {
    campaigns: vi.fn(async () => data), accounts: vi.fn(), billingAdmin: vi.fn(), chooseAccount: vi.fn(), checkBillingAdmin: vi.fn(), stopBilling: vi.fn(),
    locations: vi.fn(async () => ({ locations: [{ urn: 'urn:li:geo:104739033', name: 'Synthetic location' }] })),
    create: vi.fn(async () => ({ state: 'confirmed' as const })),
    activate: vi.fn(async () => ({ state: 'confirmed' as const })), pause: vi.fn(async () => ({ state: 'confirmed' as const })),
    end: vi.fn(async () => ({ state: 'confirmed' as const, status: 'ending' })),
    recheck: vi.fn(async () => ({ state: 'confirmed' as const, status: 'ENABLED' })), sync: vi.fn(async () => ({})),
  };
  return api;
}
const wallet = (available = 1000) => ({ summary: async (): Promise<WalletSummary> => ({
  mode: 'wallet', shadow: false, state: 'active', balance_sar: available, included_sar: 0, included_month: null,
  held_sar: 0, floor_sar: 0, available_sar: available, owed_sar: 0, grace_since: null, read_only_on: null,
  runway_days: null, today_spend_sar: 0, alarm_sar: 0, low_balance_sar: 0, low: false,
}) });
type Node = { children: Array<Node | string> | null };
const textOf = (node: Node | string | null): string => node === null ? '' : typeof node === 'string' ? node : (node.children ?? []).map(textOf).join('');
const all = (renderer: ReactTestRenderer) => textOf(renderer.toJSON() as unknown as Node);
const button = (renderer: ReactTestRenderer, label: string) => renderer.root.find(node => node.type === 'button' && textOf(node as unknown as Node).includes(label));
const input = (renderer: ReactTestRenderer, label: string) => renderer.root.find(node => node.type === 'input' && node.props['aria-label'] === label);
async function render(api: LinkedinAdsApi, summary = wallet(), onNewLocalCampaign?: () => void) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<MemoryRouter><LinkedInCampaigns api={api} wallet={summary} onNewLocalCampaign={onNewLocalCampaign} /></MemoryRouter>, {
    createNodeMock: () => ({ focus() {}, querySelector: () => null }),
  }); });
  return renderer;
}

beforeEach(() => { flags.enabled = true; flags.ar = true; flags.can = true; flags.project = ''; feeRoutes.length = 0; });

describe('LinkedIn campaign screen', () => {
  it('renders nothing and makes no request while the service is off', async () => {
    flags.enabled = false;
    const api = fixture();
    expect((await render(api)).toJSON()).toBeNull();
    expect(api.campaigns).not.toHaveBeenCalled();
  });

  it('shows the title, Latin digits and the exact hold before turning on', async () => {
    const api = fixture();
    const renderer = await render(api);
    const text = all(renderer);
    expect(text).toContain('حملاتك على لينكدإن');
    expect(text).not.toMatch(/[٠-٩]/);
    await act(async () => { button(renderer, 'تشغيل').props.onClick(); });
    expect(textOf(renderer.root.find(node => node.props['data-testid'] === 'linkedin-hold-amount') as unknown as Node)).toContain('130.26');
    await act(async () => { button(renderer, 'احجز وشغّل').props.onClick(); });
    expect(api.activate).toHaveBeenCalledWith('360035215');
  });

  it('blocks turn-on until Wassel is billing admin and the account is off billing hold', async () => {
    const notAdmin = await render(fixture(view({ billing_admin: { ad_account_id: '516986977', status: 'not_wassel', serving_statuses: [], detail: null, checked_at: null, wassel_since: null, stop_requested_at: null } })));
    expect(all(notAdmin)).toContain('وصل ليست مسؤولة الفوترة بعد');
    expect(notAdmin.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node) === 'تشغيل')).toHaveLength(0);
    const hold = await render(fixture(view({ billing_admin: { ad_account_id: '516986977', status: 'wassel', serving_statuses: ['BILLING_HOLD'], detail: null, checked_at: null, wassel_since: '2026-11-17T09:00:00Z', stop_requested_at: null } })));
    expect(all(hold)).toContain('أوقف لينكدإن الحساب للفوترة');
  });

  it('shows the LinkedIn fee notice while it is not accepted', async () => {
    await render(fixture(view({ fee_notice: { ...fee, accepted: false } })));
    expect(feeRoutes).toContain('linkedin');
  });

  it('asks a Page-only connection to reconnect for ads', async () => {
    const renderer = await render(fixture(view({ account: { ad_account_id: '1', name: 'x', currency: 'SAR', status: 'ACTIVE', connected: true, ads_scopes: false } })));
    expect(all(renderer)).toContain('أعد ربط لينكدإن ووافق على صلاحيات الإعلانات');
  });

  it('creates a paused campaign with a searched location and a post link, and shows the targeting notice', async () => {
    flags.ar = false;
    const api = fixture(view({ campaigns: [] }));
    const renderer = await render(api);
    await act(async () => { button(renderer, 'New LinkedIn campaign').props.onClick(); });
    expect(all(renderer)).toContain('LinkedIn tools may not be used to discriminate based on personal characteristics');
    await act(async () => {
      input(renderer, 'Wassel campaign').props.onChange({ target: { value: '00000000-0000-4000-8000-000000000001' } });
      input(renderer, 'Lifetime budget (SAR)').props.onChange({ target: { value: '1500' } });
      input(renderer, 'Start (Riyadh time)').props.onChange({ target: { value: '2099-01-01T09:00' } });
      input(renderer, 'End (Riyadh time)').props.onChange({ target: { value: '2099-01-31T09:00' } });
      input(renderer, 'Search for a location').props.onChange({ target: { value: 'Riyadh' } });
      input(renderer, 'Your LinkedIn Page post').props.onChange({ target: { value: 'https://www.linkedin.com/feed/update/urn:li:share:6778045555198214144/' } });
    });
    await act(async () => { button(renderer, 'Search').props.onClick(); });
    await act(async () => { button(renderer, 'Synthetic location').props.onClick(); });
    await act(async () => { renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }); });
    expect(api.create).toHaveBeenCalledWith({
      campaign_id: '00000000-0000-4000-8000-000000000001', lifetime_budget: 1500,
      start_ms: Date.parse('2099-01-01T06:00:00Z'), end_ms: Date.parse('2099-01-31T06:00:00Z'), locale: 'en',
      location_urns: ['urn:li:geo:104739033'], post_urn: 'urn:li:share:6778045555198214144',
    });
  });
});

describe('form helpers', () => {
  it('reads Riyadh wall time as UTC+3 and post links as URNs', () => {
    expect(riyadhWallTimeMs('2026-11-17T09:00')).toBe(Date.parse('2026-11-17T06:00:00Z'));
    expect(riyadhWallTimeMs('2026-02-30T09:00')).toBeNull();
    expect(linkedinPostUrn('urn:li:ugcPost:7096759617162018816')).toBe('urn:li:ugcPost:7096759617162018816');
    expect(linkedinPostUrn('https://www.linkedin.com/feed/update/urn:li:activity:1/')).toBeNull();
  });
});

describe('fix round 1', () => {
  const ended = (change: Partial<LinkedinCampaignsView['campaigns'][number]>) => ({ ...view().campaigns[0]!, ...change });

  it('uses the standard status chip: On is success, Paused is sand (U-M1)', async () => {
    const renderer = await render(fixture(view({ campaigns: [ended({ status: 'ENABLED' }), ended({ external_id: '2', status: 'PAUSED' })] })));
    const chips = renderer.root.findAll(node => typeof node.props.className === 'string' && node.props.className.includes('standard-status-chip--'));
    expect(chips.map(chip => chip.props['data-tone'])).toEqual(['success', 'sand']);
  });

  it('does not offer a Wassel campaign that already has a live LinkedIn campaign, and says why Create is off (W-M1, minor 5)', async () => {
    flags.ar = false;
    const onNew = vi.fn();
    const renderer = await render(fixture(), wallet(), onNew);
    await act(async () => { button(renderer, 'New LinkedIn campaign').props.onClick(); });
    expect(all(renderer)).toContain('No Wassel campaign is free');
    expect(button(renderer, 'Create paused').props.disabled).toBe(true);
    await act(async () => { button(renderer, 'New Wassel campaign').props.onClick(); });
    expect(onNew).toHaveBeenCalledOnce();
    const endedOnly = await render(fixture(view({ campaigns: [ended({ status: 'ENDED' })] })));
    await act(async () => { button(endedOnly, 'New LinkedIn campaign').props.onClick(); });
    expect(all(endedOnly)).not.toContain('No Wassel campaign is free');
  });

  it('says why New LinkedIn campaign is off when the account is not ready (m3)', async () => {
    flags.ar = false;
    const renderer = await render(fixture(view({ account: { ad_account_id: '1', name: 'x', currency: 'USD', status: 'ACTIVE', connected: true, ads_scopes: true } })));
    expect(button(renderer, 'New LinkedIn campaign').props.disabled).toBe(true);
    expect(all(renderer)).toContain('Choose a ready LinkedIn ad account first.');
  });

  it('shows errors as errors and focuses the first invalid box (U-M2)', async () => {
    flags.ar = false;
    const focused: string[] = [];
    const api = fixture(view({ campaigns: [] }));
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<MemoryRouter><LinkedInCampaigns api={api} wallet={wallet()} /></MemoryRouter>, {
      createNodeMock: element => element.type === 'form'
        ? { querySelector: (selector: string) => ({ matches: () => true, focus: () => focused.push(selector), querySelector: () => null }) }
        : { focus() {} },
    }); });
    await act(async () => { button(renderer, 'New LinkedIn campaign').props.onClick(); });
    await act(async () => { renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }); });
    const alerts = renderer.root.findAll(node => node.type === 'small' && node.props.role === 'alert');
    expect(alerts.length).toBeGreaterThanOrEqual(5);
    expect(focused[0]).toBe('[data-field="campaign"]');
    expect(api.create).not.toHaveBeenCalled();
  });

  it('hides the fee line in the turn-on dialog at 0% (minor 3)', async () => {
    flags.ar = false;
    const renderer = await render(fixture(view({ fee_notice: { ...fee, fee_pct: 0 } })));
    await act(async () => { button(renderer, 'Turn on').props.onClick(); });
    expect(all(renderer)).not.toContain('Wassel fee');
    expect(textOf(renderer.root.find(node => node.props['data-testid'] === 'linkedin-hold-amount') as unknown as Node)).toContain('100.20');
  });

  it('names the Wassel campaign in already_created, and the outside-spend fallback says when it clears', () => {
    expect(linkedinAdsErrorText(new LinkedinRequestError(409, 'already_created', undefined, { name: 'Spring launch' }), false)).toContain('“Spring launch” already has a LinkedIn campaign');
    expect(linkedinAdsErrorText(new LinkedinRequestError(409, 'outside_spend'), false)).toContain('until 30 days after that spend');
  });

  it('links to the B24 card with the project filter before the hash (m8)', async () => {
    flags.project = 'p1';
    const renderer = await render(fixture(view({ account: null })));
    const links = renderer.root.findAll(node => typeof node.props.to === 'string' && node.props.to.includes('/m/connections'));
    expect(links.length).toBeGreaterThan(0);
    expect(links[0]!.props.to).toBe('/m/connections?project=p1#linkedin-ads-billing-admin');
  });

  it('leaves Wassel campaigns that already ran on LinkedIn out of the picker (campaign_used)', async () => {
    flags.ar = false;
    const renderer = await render(fixture(view({ campaigns: [{ ...view().campaigns[0]!, status: 'ENDED', hold: { amount_held: 130, amount_settled: 20, status: 'closed' } }] })));
    await act(async () => { button(renderer, 'New LinkedIn campaign').props.onClick(); });
    expect(all(renderer)).toContain('No Wassel campaign is free');
    expect(linkedinAdsErrorText(new LinkedinRequestError(409, 'campaign_used'), false)).toBe('This Wassel campaign was already used on LinkedIn. Create a new Wassel campaign for another LinkedIn run.');
  });
});
