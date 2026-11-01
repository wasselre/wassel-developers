import { describe, expect, it } from 'vitest';
import {
  CUSTOMER_COLORS, EMPTY_COMPANY_PROFILE, companyDisplayName, companyLegalName, companyMarkHtml, companyNameForText,
  companyPrimaryColor, companyThemeVars, companyWebsiteLabel, companyWebsiteUrl, fillCompany, fillCompanyInDocument, type PublicCompanyProfile,
} from './format';

const profile = (patch: Partial<PublicCompanyProfile> = {}): PublicCompanyProfile => ({ ...EMPTY_COMPANY_PROFILE, ...patch });
const named = profile({ display_name_ar: 'شركة الاختبار', display_name_en: 'Test Developer', legal_name_ar: 'شركة الاختبار المحدودة', legal_name_en: 'Test Developer Ltd' });

describe('company names', () => {
  it('prefers the language asked for, then the other language, then the legal name', () => {
    expect(companyDisplayName(named, 'ar')).toBe('شركة الاختبار');
    expect(companyDisplayName(named, 'en')).toBe('Test Developer');
    expect(companyDisplayName(profile({ display_name_ar: 'شركة الاختبار' }), 'en')).toBe('شركة الاختبار');
    expect(companyDisplayName(profile({ legal_name_en: 'Test Developer Ltd' }), 'ar')).toBe('Test Developer Ltd');
    expect(companyLegalName(named, 'en')).toBe('Test Developer Ltd');
    expect(companyLegalName(profile({ display_name_ar: 'شركة الاختبار' }), 'ar')).toBe('شركة الاختبار');
  });
  it('stays empty until the company has a name, and sentences use a neutral word', () => {
    expect(companyDisplayName(EMPTY_COMPANY_PROFILE, 'ar')).toBe('');
    expect(companyNameForText(EMPTY_COMPANY_PROFILE, 'ar')).toBe('فريقنا');
    expect(companyNameForText(EMPTY_COMPANY_PROFILE, 'en')).toBe('our team');
  });
});

describe('message templates', () => {
  it('fills {{company}} and leaves other placeholders for their own readers', () => {
    expect(fillCompany('معك {{salesperson}} من {{company}}', named, 'ar')).toBe('معك {{salesperson}} من شركة الاختبار');
    expect(fillCompany('from {{ company }}.', named, 'en')).toBe('from Test Developer.');
  });
  it('never leaves a placeholder for a customer to read', () => {
    expect(fillCompany('from {{company}}.', EMPTY_COMPANY_PROFILE, 'en')).toBe('from our team.');
  });
  it('treats a name with $ as plain text', () => {
    expect(fillCompany('{{company}}', profile({ display_name_en: "A$&B$'" }), 'en')).toBe("A$&B$'");
  });
});

describe('customer theme', () => {
  it('uses the company colour and a neutral grey without one, never the Wassel palette', () => {
    expect(companyPrimaryColor(profile({ primary_color: '#1F4E79' }))).toBe('#1F4E79');
    expect(companyPrimaryColor(EMPTY_COMPANY_PROFILE)).toBe(CUSTOMER_COLORS.primary);
    expect(companyPrimaryColor(profile({ primary_color: 'red;background:url(x)' }))).toBe(CUSTOMER_COLORS.primary);
    const palette = JSON.stringify(companyThemeVars(EMPTY_COMPANY_PROFILE)).toLowerCase();
    for (const wassel of ['#f8f5e9', '#e8d9c0', '#b8734f', '#6b4226', '#302820']) expect(palette).not.toContain(wassel);
  });
  it('overrides every colour token a customer page uses', () => {
    const vars = companyThemeVars(profile({ primary_color: '#1F4E79' }));
    expect(vars['--color-copper']).toBe('#1F4E79');
    expect(vars['--color-chocolate']).toBe('#1F4E79');
    expect(vars['--chocolate']).toBe('#1F4E79');
    expect(vars['--color-cream-light']).toBe(CUSTOMER_COLORS.canvas);
  });
});

describe('document marks', () => {
  it('prints the logo when there is one and the name when there is not', () => {
    expect(companyMarkHtml(named, 'https://x.invalid/logo.png', 'ar', 'height:40px')).toContain('src="https://x.invalid/logo.png"');
    expect(companyMarkHtml(named, null, 'en', 'height:40px')).toContain('Test Developer');
    expect(companyMarkHtml(EMPTY_COMPANY_PROFILE, null, 'ar', 'height:40px')).toBe('');
  });
  it('escapes what a company typed before it reaches HTML', () => {
    expect(companyMarkHtml(profile({ display_name_en: '<b>x</b>' }), null, 'en', '')).not.toContain('<b>');
  });
  it('prints a website without its scheme and links it with one', () => {
    expect(companyWebsiteLabel(profile({ website: 'https://example.com/' }))).toBe('example.com');
    expect(companyWebsiteUrl(profile({ website: 'example.com/' }))).toBe('https://example.com');
    expect(companyWebsiteUrl(profile({ website: 'https://example.com' }))).toBe('https://example.com');
    expect(companyWebsiteUrl(EMPTY_COMPANY_PROFILE)).toBe('');
  });
  it('fills a document template through its text nodes', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'تقرير {{company}}' }] }, { type: 'image', attrs: { src: 'x' } }] };
    expect(JSON.stringify(fillCompanyInDocument(doc, named, 'ar'))).toContain('تقرير شركة الاختبار');
    expect(fillCompanyInDocument(doc, named, 'ar').content?.[1]).toEqual(doc.content[1]);
  });
});
