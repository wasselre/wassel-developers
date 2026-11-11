import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create } from 'react-test-renderer';
import { accessRpc } from '@/lib/access/client';
import i18n from '@/lib/i18n';
import { setModuleSettled, setModuleState } from '@/lib/modules/state';
import { loadModules, resetModules } from '@/lib/modules/useModules';
import type { ModuleRow } from '@/lib/modules/state';
import WhatsInYourPlan, { formatPlanDate, groupModules, planTab } from './WhatsInYourPlan';

vi.mock('@/lib/access/client', () => ({ accessRpc: vi.fn() }));

const NOW = Date.parse('2026-11-11T12:00:00Z');
const mounted: Array<ReturnType<typeof create>> = [];

function row(key: string, over: Partial<ModuleRow> = {}): ModuleRow {
  return {
    key,
    kind: key === 'core' ? 'core' : key.startsWith('ai_') || ['calling', 'social_publishing', 'paid_ads', 'whatsapp_line', 'whatsapp_official'].includes(key) ? 'service' : 'workspace',
    workspace_kind: null,
    name_en: key,
    name_ar: `اسم ${key}`,
    always_on: key === 'core' || key === 'technical',
    entitled: true,
    source: 'edition',
    paid_until: null,
    on: true,
    ...over,
  };
}

const rows = [
  row('core', { source: 'grandfathered' }),
  row('technical'),
  row('sales'),
  row('ai_writer', { source: 'addon', paid_until: '2027-01-16T12:00:00Z' }),
  row('website', { name_en: 'Stale database name', source: 'grandfathered' }),
  row('whatsapp_line', { source: 'trial', paid_until: '2027-01-16T12:00:00Z', on: false }),
  row('whatsapp_official', { entitled: false, source: null }),
  row('property', { entitled: false, source: null }),
  row('social_publishing', { entitled: false, source: null }),
  row('paid_ads', { source: 'addon', paid_until: '2026-11-01T12:00:00Z' }),
];

async function mount() {
  await act(async () => { mounted.push(create(<WhatsInYourPlan />)); });
  return mounted[mounted.length - 1];
}

describe("What's in your plan", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    resetModules();
    vi.mocked(accessRpc).mockReset();
  });

  afterEach(() => {
    for (const renderer of mounted.splice(0)) act(() => { renderer.unmount(); });
    resetModules();
    vi.useRealTimers();
  });

  it('groups by sale category and keeps expired entitlements out of available add-ons', () => {
    const groups = groupModules(rows, NOW);
    expect(groups.included.map((module) => module.key)).toEqual(['sales', 'ai_writer']);
    expect(groups.addOns.map((module) => module.key)).toEqual(['website', 'whatsapp_line', 'paid_ads']);
    expect(groups.available.map((module) => module.key)).toEqual(['whatsapp_official']);
    expect(groups.pilot.map((module) => module.key)).toEqual(['property']);
  });

  it('keeps entitled workspaces in the plan when the company switch is off', () => {
    const groups = groupModules([
      row('sales', { on: false }),
      row('website', { source: 'addon', on: false }),
    ], NOW);
    expect(groups.included.map((module) => module.key)).toEqual(['sales']);
    expect(groups.addOns.map((module) => module.key)).toEqual(['website']);
    expect(groups.available).toEqual([]);
  });

  it('hides every unfinished feature for a grandfathered company', async () => {
    const unfinished = ['sales_marketer', 'ai_brochures', 'calling', 'recovery'].map((key) => row(key, { source: 'grandfathered' }));
    const groups = groupModules(unfinished, NOW);
    expect(groups).toEqual({ included: [], addOns: [], available: [], pilot: [] });
    await i18n.changeLanguage('en');
    setModuleState([...unfinished, row('sales', { source: 'grandfathered' })]);
    setModuleSettled(true);
    const html = renderToStaticMarkup(<WhatsInYourPlan />);
    for (const name of ['Marketer sales', 'AI brochures', 'Calling', 'Restore to an earlier time']) {
      expect(html).not.toContain(name);
    }
  });

  it('renders plain names, entitled add-ons, expiry, and available add-ons in English', async () => {
    await i18n.changeLanguage('en');
    setModuleState(rows);
    setModuleSettled(true);
    const html = renderToStaticMarkup(<WhatsInYourPlan />);
    expect(html).toContain('Included in your plan');
    expect(html).toContain('Add-ons');
    expect(html).toContain('AI writer');
    expect(html).toContain('Website');
    expect(html).not.toContain('Stale database name');
    expect(html).not.toContain('Basics');
    expect(html).not.toContain('Technical settings');
    expect(html).toContain('Paid through');
    expect(html).toContain('16 January 2027');
    expect(html).toContain('No end date');
    expect(html).toContain('Included for existing companies');
    expect(html.match(/Included for existing companies/g)).toHaveLength(1);
    expect(html).toContain('Ended on');
    expect(html).toContain('1 November');
    expect(html).toContain('ask Wassel to renew');
    expect(html).toContain('Available to add');
    expect(html).toContain('Official WhatsApp line');
    expect(html).toContain('Ask Wassel to add it');
    expect(html).toContain('Coming after a pilot');
    expect(html).toContain('Property management');
    expect(html).not.toContain('Social publishing');
    expect(html).toContain('dir="ltr"');
  });

  it('renders Arabic RTL copy without Arabic-Indic digits or the old modules wording', async () => {
    await i18n.changeLanguage('ar');
    setModuleState(rows);
    setModuleSettled(true);
    const html = renderToStaticMarkup(<WhatsInYourPlan />);
    expect(html).toContain('المشمول في باقتك');
    expect(html).toContain('اطلب من وصل إضافتها');
    expect(html).toContain('مشمولة للشركات الحالية');
    expect(html).toContain('انتهت في');
    expect(html).toContain('اطلب من وصل تجديدها');
    expect(html).not.toContain('الوحدات');
    expect(html).toContain('dir="rtl"');
    expect(html).not.toMatch(/[٠-٩]/);
  });

  it('has section-specific empty text, including the empty add-ons case', async () => {
    await i18n.changeLanguage('en');
    setModuleState([
      row('sales'),
      row('website', { entitled: false, source: null }),
      row('property', { entitled: false, source: null }),
    ]);
    setModuleSettled(true);
    const html = renderToStaticMarkup(<WhatsInYourPlan />);
    expect(html).toContain('No add-ons yet.');
    expect(html).not.toContain('Nothing is included yet; ask Wassel to set up your plan.');
    expect(html).not.toContain('Every add-on is already in your plan.');
  });

  it('shows a requirement only when neither WhatsApp line has a current entitlement', async () => {
    await i18n.changeLanguage('en');
    setModuleState([
      row('ai_agent'),
      row('whatsapp_line', { entitled: false, source: null }),
      row('whatsapp_official', { entitled: false, source: null }),
    ]);
    setModuleSettled(true);
    expect(renderToStaticMarkup(<WhatsInYourPlan />)).toContain('Needs a WhatsApp line');
    setModuleState([
      row('ai_agent'),
      row('whatsapp_line'),
      row('whatsapp_official', { entitled: false, source: null }),
    ]);
    expect(renderToStaticMarkup(<WhatsInYourPlan />)).not.toContain('Needs a WhatsApp line');
  });

  it('loads on mount and shows three skeleton cards before the first answer', async () => {
    vi.mocked(accessRpc).mockReturnValue(new Promise(() => {}));
    const renderer = await mount();
    expect(accessRpc).toHaveBeenCalledWith('app_modules_me');
    expect(renderer.root.findAll((node) => node.type === 'span' && node.props['aria-hidden'] === 'true' && node.props.className.includes('bg-sand'))).toHaveLength(3);
    expect(renderer.root.findByProps({ role: 'status' }).props['aria-busy']).toBe('true');
  });

  it('shows only the failure banner and retry when no rows are available', async () => {
    await i18n.changeLanguage('en');
    vi.mocked(accessRpc).mockRejectedValueOnce(new Error('offline'));
    const renderer = await mount();
    expect(renderer.root.findByProps({ role: 'alert' })).toBeDefined();
    expect(renderer.root.findAll((node) => node.type === 'section')).toHaveLength(0);
    expect(JSON.stringify(renderer.toJSON())).not.toContain('Included in your plan');
    const retry = renderer.root.findByProps({ type: 'button' });
    expect(retry.children.join('')).toContain('Try again');
    vi.mocked(accessRpc).mockResolvedValueOnce([row('sales')]);
    await act(async () => { retry.props.onClick(); });
    expect(accessRpc).toHaveBeenCalledTimes(2);
    expect(renderer.root.findAllByProps({ role: 'alert' })).toHaveLength(0);
    expect(JSON.stringify(renderer.toJSON())).toContain('Sales');
  });

  it('keeps older rows visible below the banner when a refresh fails', async () => {
    await i18n.changeLanguage('en');
    setModuleState([row('sales'), row('website')]);
    setModuleSettled(true);
    vi.mocked(accessRpc).mockRejectedValueOnce(new Error('offline'));
    const renderer = await mount();
    await act(async () => { await loadModules(true); });
    const markup = JSON.stringify(renderer.toJSON());
    expect(renderer.root.findAllByProps({ role: 'alert' })).toHaveLength(1);
    expect(renderer.root.findAll((node) => node.type === 'section')).toHaveLength(3);
    expect(markup).toContain('Sales');
    expect(markup).toContain('Website');
    expect(markup.indexOf('Plan details could not be loaded')).toBeLessThan(markup.indexOf('Included in your plan'));
  });

  it('omits this year and includes another year with Western digits', () => {
    expect(formatPlanDate('2026-12-20T12:00:00Z', false, NOW)).not.toContain('2026');
    expect(formatPlanDate('2027-01-16T12:00:00Z', false, NOW)).toContain('2027');
    expect(formatPlanDate('2027-01-16T12:00:00Z', true, NOW)).toContain('2027');
    expect(formatPlanDate('2027-01-16T12:00:00Z', true, NOW)).not.toMatch(/[٠-٩]/);
  });

  it('shows the last covered day for an end stored as midnight Riyadh (BW-18)', () => {
    // A purchase paid through 31 December is stored as 2026-12-31T21:00:00Z (midnight Riyadh, 1 January).
    const en = formatPlanDate('2026-12-31T21:00:00Z', false, NOW);
    const ar = formatPlanDate('2026-12-31T21:00:00Z', true, NOW);
    expect(en).toContain('31');
    expect(en).toContain('December');
    expect(en).not.toContain('2027');
    expect(ar).toContain('31');
    expect(ar).toContain('ديسمبر');
    expect(ar).not.toMatch(/[٠-٩]/);
  });

  it('exports the tab the wallet stream mounts', () => {
    expect(planTab).toEqual({ id: 'modules', label_en: "What's in your plan", label_ar: 'ما تشمله باقتك', Component: WhatsInYourPlan });
  });
});
