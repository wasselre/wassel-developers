import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import i18n from '@/lib/i18n';
import { setModuleState } from '@/lib/modules/state';
import { resetModules } from '@/lib/modules/useModules';
import type { ModuleRow } from '@/lib/modules/state';
import WhatsInYourPlan, { formatPlanDate, groupModules, planTab } from './WhatsInYourPlan';

const NOW = Date.parse('2026-11-11T12:00:00Z');

function row(key: string, over: Partial<ModuleRow> = {}): ModuleRow {
  return {
    key,
    kind: key === 'core' ? 'core' : key.startsWith('ai_') || ['calling', 'social_publishing', 'paid_ads', 'whatsapp_line'].includes(key) ? 'service' : 'workspace',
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
  row('ai_writer', { name_en: 'AI writer', source: 'addon', paid_until: '2027-01-16T12:00:00Z' }),
  row('website', { name_en: 'Website', source: 'grandfathered' }),
  row('whatsapp_line', { name_en: 'WhatsApp line', source: 'trial', on: false }),
  row('social_publishing', { name_en: 'Social publishing', entitled: false, source: null }),
  row('paid_ads', { name_en: 'Paid ads', source: 'addon', paid_until: '2026-11-01T12:00:00Z' }),
];

describe("What's in your plan", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    resetModules();
  });

  afterEach(() => {
    resetModules();
    vi.useRealTimers();
  });

  it('groups base entitlements, add-ons, unavailable and expired modules', () => {
    const groups = groupModules(rows, NOW);
    expect(groups.included.map((module) => module.key)).toEqual(['core', 'technical', 'sales']);
    expect(groups.addOns.map((module) => module.key)).toEqual(['ai_writer', 'website', 'whatsapp_line']);
    expect(groups.available.map((module) => module.key)).toEqual(['social_publishing', 'paid_ads']);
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

  it('renders entitled add-ons and ask notes in English', async () => {
    await i18n.changeLanguage('en');
    setModuleState(rows);
    const html = renderToStaticMarkup(<WhatsInYourPlan />);
    expect(html).toContain('Included in your plan');
    expect(html).toContain('Add-ons');
    expect(html).toContain('AI writer');
    expect(html).toContain('Paid through');
    expect(html).toContain('16 January 2027');
    expect(html).toContain('No end date');
    expect(html).toContain('Included (existing company)');
    expect(html).toContain('Available to add');
    expect(html).toContain('Ask Wassel to add it');
    expect(html).toContain('dir="ltr"');
  });

  it('renders Arabic RTL copy without Arabic-Indic digits', async () => {
    await i18n.changeLanguage('ar');
    setModuleState(rows);
    const html = renderToStaticMarkup(<WhatsInYourPlan />);
    expect(html).toContain('المشمول في باقتك');
    expect(html).toContain('اطلب من وصل إضافتها');
    expect(html).toContain('مشمولة (شركة قائمة)');
    expect(html).toContain('dir="rtl"');
    expect(html).not.toMatch(/[٠-٩]/);
  });

  it('omits this year and includes another year with Western digits', () => {
    expect(formatPlanDate('2026-12-20T12:00:00Z', false, NOW)).not.toContain('2026');
    expect(formatPlanDate('2027-01-16T12:00:00Z', false, NOW)).toContain('2027');
    expect(formatPlanDate('2027-01-16T12:00:00Z', true, NOW)).toContain('2027');
    expect(formatPlanDate('2027-01-16T12:00:00Z', true, NOW)).not.toMatch(/[٠-٩]/);
  });

  it('exports the tab the wallet stream mounts', () => {
    expect(planTab).toEqual({ id: 'modules', label_en: "What's in your plan", label_ar: 'ما تشمله باقتك', Component: WhatsInYourPlan });
  });
});
