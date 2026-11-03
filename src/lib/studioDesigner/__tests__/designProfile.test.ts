import { describe, expect, it } from 'vitest';
import {
  FORMAT_KEYS, blankStyleParts, cleanDesignSettings, compileDesignProfile, composeAll, DEFAULT_DESIGN_SETTINGS,
  hasErrors, layoutIssues, paletteFromBrand, parseComposition, renderCompositionHtml, type CreativeCopy, type StyleCardDefinition,
} from '../core';

const copy: CreativeCopy = {
  project: 'ستون الملقا', status: 'بيع على الخارطة', location: 'حي الملقا · الرياض', headline: 'ما يناسبك، ويليق بك.',
  sub: 'شقق سكنية في حي الملقا', benefits: ['وحدات ذكية'], priceLabel: 'تبدأ الأسعار من', price: '1,175,323', currency: 'ر.س',
  cta: 'اطلب التفاصيل', caption: 'x',
  facts: [
    { kind: 'area', icon: 'area', value: '85 – 117 م²', label: 'المساحات' },
    { kind: 'bedrooms', icon: 'bedrooms', value: '2 – 3', label: 'غرف نوم' },
    { kind: 'location', icon: 'location', value: 'الملقا', label: 'الرياض' },
  ] as CreativeCopy['facts'],
};
const image = { fileId: 'f1', provenance: 'cgi' as const, plates: {} };

function cardOf(settings: unknown): StyleCardDefinition {
  const s = cleanDesignSettings(settings);
  const c = compileDesignProfile(s, blankStyleParts());
  return { key: 'test', version: 1, status: 'draft', name_ar: 'x', name_en: 'x', summary_ar: '', summary_en: '', examples: [], ...c };
}

describe('design profile settings', () => {
  it('makes any input whole and safe', () => {
    const s = cleanDesignSettings({ words: { at: 9, align: 'diagonal', color: 'purple' }, headline: { size: 400, font: 'Comic' }, details: { pick: ['area', 'nonsense'] } });
    expect(s.words.at).toBe(0.45);
    expect(s.words.align).toBe(DEFAULT_DESIGN_SETTINGS.words.align);
    expect(s.words.color).toBe('light');
    expect(s.headline.size).toBe(130);
    expect(s.headline.font).toBe('Amiri');
    expect(s.details.pick).toEqual(['area']);
    expect(cleanDesignSettings(null)).toEqual(DEFAULT_DESIGN_SETTINGS);
    // A zone that is upside down or too small is no zone.
    expect(cleanDesignSettings({ picture: { zone_feed: [0.8, 0.4] } }).picture.zone_feed).toBeNull();
    expect(cleanDesignSettings({ picture: { zone_feed: [0.45, 0.85] } }).picture.zone_feed).toEqual([0.45, 0.85]);
  });

  it('builds a layout every size draws without a layout error', () => {
    const variants = [
      {},
      { headline: { mode: 'project_name', font: 'Tajawal' }, details: { style: 'row' }, price: { place: 'with_words' } },
      { words: { anchor: 'bottom', at: 0.86, at_tall: 0.74, align: 'right' }, price: { place: 'bottom' }, lines: { benefits: true }, logo: { place: 'top-right' } },
      { details: { style: 'card', max: 4 }, decoration: { divider: 'rule', frame: true }, logo: { place: 'bottom-left' }, footer: { tall_edge: true } },
      { words: { color: 'dark', secondary: 'dark', panel: true, panel_color: 'light' }, shading: { tone: 'light', top: 0.9 }, details: { style: 'pills' } },
    ];
    for (const v of variants) {
      const card = cardOf(v);
      const { compositions } = composeAll(card, card.layouts[0]!.key, FORMAT_KEYS, { copy, images: [image], purpose: 'organic' });
      for (const f of FORMAT_KEYS) {
        const comp = parseComposition(JSON.parse(JSON.stringify(compositions[f])), f);
        const errs = layoutIssues(comp).filter((i) => i.severity === 'error');
        expect(hasErrors(errs), `${JSON.stringify(v)} ${f}: ${errs.map((e) => e.code).join(',')}`).toBe(false);
      }
    }
  });

  it('draws the project name as the headline when asked', () => {
    const card = cardOf({ headline: { mode: 'project_name', size: 110 } });
    const items = card.layouts[0]!.groups[0]!.items;
    const project = items.find((i) => i.kind === 'text' && i.role === 'project');
    const head = items.find((i) => i.kind === 'text' && i.role === 'headline');
    expect(project && project.kind === 'text' && project.props.size).toBe(110);
    expect(head && head.kind === 'text' && Number(head.props.size)).toBeLessThan(50);
  });

  it('carries the picture rules and fixes to where the pipeline reads them', () => {
    const card = cardOf({ picture: { zone_feed: [0.45, 0.85], reframe: true }, fixes: { words_off_building: 'stop', more_sky: false, min_building: 0.7 } });
    const img = card.parts.imagery.settings;
    expect(img.building_zone).toEqual({ '4x5': [0.45, 0.85] });
    expect(String(img.plate_prompt)).toContain('lower part');
    expect([img.words_off_building, img.more_sky, img.min_building]).toEqual(['stop', false, 0.7]);
  });

  it('adds a features slide only when asked', () => {
    expect(cardOf({}).layouts).toHaveLength(1);
    const two = cardOf({ details: { features_slide: true } }).layouts;
    expect(two.map((l) => l.use ?? 'post')).toEqual(['post', 'features_slide']);
  });
});

describe("the company's own identity", () => {
  const palette = paletteFromBrand([{ hex: '#0B3D2E' }, { hex: '#F2EEE3' }, { hex: '#D9822B' }, { hex: '#C9C2B4' }]);

  it('fills the roles from the Brand colours, and keeps neutral ones where no colour fits', () => {
    expect(palette.light).toBe('#F2EEE3');
    expect(palette.dark).toBe('#0B3D2E');
    expect(palette.accent).toBe('#D9822B');
    expect(palette.soft).toBe('#C9C2B4');
    expect(palette.shade).toMatch(/^#[0-9A-F]{6}$/);
    const none = paletteFromBrand([]);
    expect(none.light).toMatch(/^#/);
    // One mid grey suits no role: light and dark stay readable.
    const grey = paletteFromBrand([{ hex: '#808080' }, { hex: 'not a colour' }]);
    expect(grey.light).toBe(none.light);
    expect(grey.dark).toBe(none.dark);
  });

  it("writes every role as the company's colour and draws its own logo at its own shape", () => {
    const card = cardOf({ details: { style: 'card' }, decoration: { divider: 'rule', frame: true } });
    const { compositions } = composeAll(card, card.layouts[0]!.key, ['4x5'], { copy, images: [image], palette, logoAspect: 1 });
    const comp = compositions['4x5']!;
    const colours = JSON.stringify(comp).match(/"(?:color|fill|stroke|labelColor|iconColor|background)":"([^"]+)"/g) ?? [];
    expect(colours.length).toBeGreaterThan(3);
    for (const c of colours) expect(c, c).toMatch(/"#[0-9A-Fa-f]{6}"$/);
    const logo = comp.elements.find((e) => e.kind === 'logo')!;
    expect(logo.kind === 'logo' && logo.aspect).toBe(1);
    expect(logo.h).toBeCloseTo(logo.w, 5);
    const html = renderCompositionHtml(comp, { fontFaceCss: '', logoUrl: () => 'data:image/png;base64,AAAA', imageUrl: () => 'data:image/jpeg;base64,AAAA' });
    expect(html).toContain('data:image/png;base64,AAAA');
    expect(html).not.toMatch(/pattern|wassel/i);
  });

  it('draws an empty box, never another logo, when the company has none', () => {
    const card = cardOf({});
    const { compositions } = composeAll(card, card.layouts[0]!.key, ['4x5'], { copy, images: [image], palette });
    const html = renderCompositionHtml(compositions['4x5']!, { fontFaceCss: '', logoUrl: () => null, imageUrl: () => null });
    expect(html).not.toContain('<img src=""');
  });
});
