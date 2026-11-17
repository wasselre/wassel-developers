import { describe, expect, it } from 'vitest';
import { guessMapping, sheetRows } from './sheet';
import { matchDeveloper, projectPrefill, type ProjectRead } from './projectInfo';
import type { AppModel, AppRecord } from '@/types';

describe('importing a table without the AI', () => {
  it('guesses the columns from the header row', () => {
    const sheets = { Prices: [['قائمة الأسعار'], ['رقم الوحدة', 'الدور', 'المساحة', 'غرف النوم', 'السعر شامل الضريبة', 'الحالة'], ['101', 'الأول', '120', '3', '1,050,000', 'متاح'], ['102', 'الأول', '98', '2', '900,000', 'مباع']] };
    const m = guessMapping(sheets);
    expect(m.header_row).toBe(1);
    expect(m.columns).toMatchObject({ unit_code: 0, floor: 1, area: 2, bedrooms: 3, price_with_tax: 4, status: 5, price_before_tax: null });
    expect(m.status_values).toEqual([{ printed: 'متاح', meaning: 'available' }, { printed: 'مباع', meaning: 'sold' }]);
    expect(sheetRows('p.xlsx', sheets, m).map((r) => [r.values.code, r.values.priceWithTax, r.values.status])).toEqual([['101', 1050000, 'available'], ['102', 900000, 'sold']]);
  });
});

const model = { id: 'm', schema: { sections: [{ fields: [
  { name: 'project_name', label_ar: 'اسم المشروع', label_en: 'Project name' },
  { name: 'developer', label_ar: 'المطور', label_en: 'Developer', lookup_model_id: 'c' },
  { name: 'project_status', label_ar: 'حالة المشروع', label_en: 'Status', options: [{ id: '1', value: 'under_construction', label_ar: 'تحت الإنشاء', label_en: 'Under Construction' }] },
  { name: 'down_payment_percent', label_ar: 'الدفعة الأولى %', label_en: 'Down %' },
  { name: 'source_notes', label_ar: 'ملاحظات المصدر', label_en: 'Source notes' },
] }] } } as unknown as AppModel;
const company = (id: string, name: string) => ({ id, model_id: 'c', data: { name, company_type: 'developer' } }) as unknown as AppRecord;
const read = (over: Partial<ProjectRead>): ProjectRead => ({ project_name: null, developer_name: null, city: null, district: null, maps_url: null, project_status: null, construction_status: null, unit_types: [], amenities: [], unit_count: null, handover_date: null, payment_plan_summary: null, down_payment_percent: null, during_construction_percent: null, on_handover_percent: null, post_handover_months: null, offplan_license_number: null, ad_license_number: null, escrow_bank: null, project_consultant: null, evidence: [], ...over });

describe('a new project from what the reader found', () => {
  it('fills only fields the model has, with options and companies it knows', () => {
    const out = projectPrefill(read({ project_name: 'ستون الملقا', developer_name: 'شركة الرمز', project_status: 'تحت الإنشاء', down_payment_percent: 10, district: 'الملقا', city: 'الرياض',
      evidence: [{ field: 'project_name', file: 'b.pdf', page: 1, printed: 'ستون الملقا' }] }), model, [company('c1', 'الرمز'), company('c2', 'دار الأركان')], true, ['b.pdf']);
    expect(out.prefill).toMatchObject({ project_name: 'ستون الملقا', developer: 'c1', project_status: 'under_construction', down_payment_percent: 10 });
    expect(String(out.prefill.source_notes)).toContain('الملقا، الرياض');
    expect(out.found.find((f) => f.field === 'project_name')?.source).toContain('b.pdf');
    expect(out.developerUnmatched).toBeNull();
  });
  it('never guesses a developer that matches none or several', () => {
    expect(matchDeveloper('مطور غير موجود', [company('c1', 'الرمز')])).toBeNull();
    expect(matchDeveloper('الرمز', [company('c1', 'الرمز'), company('c3', 'الرمز العقارية')])).toBeNull();
  });
});
