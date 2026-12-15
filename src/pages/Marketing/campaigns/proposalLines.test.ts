import { describe, expect, it } from 'vitest';
import type { ProposalMessage, ProposalPlan } from '@/lib/marketingCampaigns/api';
import type { FactNames } from '../workspace/facts';
import { proposalLine } from './proposalLines';

const CITY = '44254a38-ce40-938f-17b7-55814a44e45c', DISTRICT = '97931c92-9993-a625-b14d-05da3488efa0';
const names = { place: (model: string, id: string, ar: boolean) => (id === CITY ? (ar ? 'الرياض' : 'Riyadh') : id === DISTRICT ? (ar ? 'حي الدانة' : 'Al Danah Dist.') : null) } as unknown as FactNames;
const inventory = { available_units: 8, sold_out: false, unit_types: ['villa'], area: { min: 317, max: 480 }, price: { min: 1610000, max: 2615000 } } as ProposalPlan['inventory'];
const msg = (angle: string, line_ar: string, line_en = line_ar): ProposalMessage => ({ angle, title_ar: '', title_en: '', line_ar, line_en, platforms: [] });
const AREA = '{"max": 480, "min": 317}', PRICE = '{"max": 2615000, "min": 1610000}';

describe('a proposal made before the facts were put into words', () => {
  it('words each stored fact as the builder does now', () => {
    expect(proposalLine(msg('space', `مساحات ${AREA} م²`, `Homes of ${AREA} m²`), inventory, true, names)).toBe('مساحات من 317 إلى 480 م²');
    expect(proposalLine(msg('space', `مساحات ${AREA} م²`, `Homes of ${AREA} m²`), inventory, false, names)).toBe('Homes from 317 to 480 m²');
    expect(proposalLine(msg('price', `الأسعار ${PRICE}`, `Prices ${PRICE}`), inventory, true, names)).toBe('الأسعار من 1,610,000 إلى 2,615,000 ريال');
    expect(proposalLine(msg('price', `الأسعار ${PRICE}`, `Prices ${PRICE}`), inventory, false, names)).toBe('Prices from SAR 1,610,000 to 2,615,000');
    const place = `{"city": "${CITY}", "district": "${DISTRICT}"}`;
    expect(proposalLine(msg('location', place), inventory, true, names)).toBe('في حي الدانة، الرياض');
    expect(proposalLine(msg('location', place), inventory, false, names)).toBe('In Al Danah Dist., Riyadh');
    expect(proposalLine(msg('search', `نخيل الدانة | ${AREA} | ${PRICE}`), inventory, true, names)).toBe('نخيل الدانة | مساحات من 317 إلى 480 م² | الأسعار من 1,610,000 إلى 2,615,000 ريال');
    expect(proposalLine(msg('search', `نخيل الدانة | ${AREA} | ${PRICE}`), inventory, false, names)).toBe('نخيل الدانة | Homes from 317 to 480 m² | Prices from SAR 1,610,000 to 2,615,000');
  });

  it('tells a price from an area by the proposal\'s inventory, even when the area is missing', () => {
    expect(proposalLine(msg('search', `نخيل | ${PRICE}`), inventory, false, names)).toBe('نخيل | Prices from SAR 1,610,000 to 2,615,000');
  });

  it('leaves a line in words, and text that only looks like a brace, as it is', () => {
    expect(proposalLine(msg('space', 'مساحات من 317 إلى 480 م²'), inventory, true, names)).toBe('مساحات من 317 إلى 480 م²');
    expect(proposalLine(msg('payment', 'دفعة {أولى} 10٪'), inventory, true, names)).toBe('دفعة {أولى} 10٪');
  });

  it('words an old location line that kept the city as an id or as typed', () => {
    expect(proposalLine(msg('location', CITY), inventory, true, names)).toBe('في الرياض');
    expect(proposalLine(msg('location', CITY), inventory, false, names)).toBe('In Riyadh');
    expect(proposalLine(msg('location', '00000000-0000-0000-0000-000000000000'), inventory, true, names)).toBe('غير محدد');
    expect(proposalLine(msg('location', 'الرياض'), inventory, true, names)).toBe('في الرياض');
    expect(proposalLine(msg('location', 'Riyadh'), inventory, false, names)).toBe('In Riyadh');
    // A line the builder already wrote is left as it is.
    expect(proposalLine(msg('location', 'في حي الدانة، الرياض', 'In Al Danah Dist., Riyadh'), inventory, true, names)).toBe('في حي الدانة، الرياض');
    expect(proposalLine(msg('location', 'في حي الدانة، الرياض', 'In Al Danah Dist., Riyadh'), inventory, false, names)).toBe('In Al Danah Dist., Riyadh');
  });

  it('says a place it cannot name is not stated, never an id', () => {
    expect(proposalLine(msg('location', '{"city": "00000000-0000-0000-0000-000000000000"}'), inventory, false, names)).toBe('not stated');
  });
});
