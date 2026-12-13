import { describe, expect, it } from 'vitest';
import { buildFactsPackage } from '../marketing/script/facts.js';
import { checkCopy } from './core/index.js';
import { factsCatalog, namePaymentPlans, type ProjectFacts } from './facts.js';

const factsOf = (record: Record<string, unknown>): ProjectFacts => {
  const pkg = buildFactsPackage(record);
  const f: ProjectFacts = {
    projectId: 'p', projectName: pkg.project_name, readiness: pkg.readiness, warnings: pkg.warnings,
    facts: pkg.facts.map((x) => ({ id: x.id, key: x.key, rendered: x.rendered_ar, value: x.value, claimable: x.claimable, source_field: x.source_field })),
  };
  namePaymentPlans(f, record.payment_plan_schedule);
  return f;
};
const line = (f: ProjectFacts, key: string) => f.facts.find((x) => x.key === key)?.rendered;

const financing = { plan: 'التمويل العقاري', down: 10, during_construction: 0, on_handover: 90, post_handover: 0, schedule: 'الباقي عبر جهة التمويل' };
const instalments = { plan: 'تقسيط بعد التسليم', down: 10, during_construction: 30, on_handover: 20, post_handover: 40, schedule: 'لمدة 24 شهرًا' };
const record = { project_name: 'مشروع تجريبي', project_status: 'available', construction_status: 'finishing', down_payment_percent: 10, during_construction_percent: 0, on_handover_percent: 90 };

describe('a project with several payment plans', () => {
  const f = factsOf({ ...record, payment_plan_schedule: [financing, instalments] });
  it('gives every plan as one fact, under its name', () => {
    expect(line(f, 'payment_plan_summary:1')).toBe('إحدى خطط الدفع، «التمويل العقاري»: دفعة أولى 10٪، 90٪ عند التسليم');
    expect(line(f, 'payment_plan_summary:2')).toBe('إحدى خطط الدفع، «تقسيط بعد التسليم»: دفعة أولى 10٪، 30٪ أثناء الإنشاء، 20٪ عند التسليم، 40٪ بعد التسليم');
    expect(factsCatalog(f)).toContain('P2 · payment_plan_summary:2');
  });
  it('never hands over a percentage without the plan it belongs to', () => {
    expect(line(f, 'down_payment_percent')).toBe('دفعة أولى 10٪ (من خطة «التمويل العقاري»)');
    expect(line(f, 'on_handover_percent')).toBe('90٪ عند التسليم (من خطة «التمويل العقاري»)');
    const loose = f.facts.filter((x) => x.claimable && /٪/.test(x.rendered) && !/«.+»/.test(x.rendered));
    expect(loose).toEqual([]);
    expect(f.facts.find((x) => x.key === 'on_handover_percent')?.value).toBe(90);
  });
  it('gives the months after handover to the plan that has them', () => {
    const months = factsOf({ ...record, post_handover_months: 24, payment_plan_schedule: [financing, instalments] });
    expect(line(months, 'post_handover_months')).toBe('تقسيط 24 شهر بعد التسليم (من خطة «تقسيط بعد التسليم»)');
  });
  it('lets a post use the numbers of every plan, and still no other', () => {
    const copy = { headline: 'ادفع على مراحل', cta: '', caption: 'خطة «تقسيط بعد التسليم»: دفعة أولى 10٪ و40٪ بعد التسليم' };
    expect(checkCopy(copy, f.facts)).toEqual([]);
    expect(checkCopy({ ...copy, caption: 'دفعة أولى 15٪' }, f.facts).map((p) => p.code)).toEqual(['number_not_in_facts']);
  });
  it('names no plan when the percentages match none of them, or two', () => {
    const other = factsOf({ ...record, on_handover_percent: 70, payment_plan_schedule: [financing, instalments] });
    expect(line(other, 'on_handover_percent')).toBe('70٪ عند التسليم (من إحدى خطط الدفع)');
    const twice = factsOf({ ...record, payment_plan_schedule: [financing, { ...financing, plan: 'عرض آخر' }] });
    expect(line(twice, 'down_payment_percent')).toBe('دفعة أولى 10٪ (من إحدى خطط الدفع)');
  });
});

describe('a project with one payment plan, or none', () => {
  it('keeps its facts as they were', () => {
    const before = buildFactsPackage(record).facts.map((x) => x.rendered_ar);
    for (const schedule of [undefined, null, 'text', [], [financing], [financing, { plan: 'بلا أرقام', down: 0 }, null]]) {
      expect(factsOf({ ...record, payment_plan_schedule: schedule }).facts.map((x) => x.rendered)).toEqual(before);
    }
  });
});
