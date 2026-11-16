import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { EMPTY_CONDITION, type FieldCondition, type FieldKey } from './lib/salesClientFilters';
import { ConditionFilter, NOT_SET, chosenValues, conditionFromChoice, conditionWords, isPlainCondition, pickerPlaceholder } from './myClientsFilterSheet';

vi.mock('@/components/ui/standard/language', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/standard/language')>();
  return { ...actual, useStandardLanguage: () => language.current };
});
const language = vi.hoisted(() => ({ current: 'ar' as 'ar' | 'en' }));

const UNIT_TYPES = [
  { value: 'فيلا', label: 'فيلا' },
  { value: 'شقة', label: 'شقة' },
  { value: 'دور', label: 'دور' },
];
const PROJECTS = [
  { value: 'p1', label: 'مشروع أ (4)' },
  { value: 'p2', label: 'مشروع ب (2)' },
  { value: NOT_SET, label: 'غير محدد (9)' },
];
const STATUSES = Array.from({ length: 9 }, (_, index) => ({ value: `s${index}`, label: `حالة ${index + 1}` }));
const names: Record<string, string> = { p1: 'مشروع أ', p2: 'مشروع ب', s0: 'حالة 1', s1: 'حالة 2' };
const nameOf = (value: string) => names[value] ?? value;

function draw(fieldKey: FieldKey, label: string, condition: FieldCondition, options: { value: string; label: string }[], lang: 'ar' | 'en' = 'ar') {
  language.current = lang;
  return renderToStaticMarkup(
    <ConditionFilter fieldKey={fieldKey} label={label} condition={condition} options={options} nameOf={nameOf} onChange={() => {}} language={lang} />,
  );
}

/** The words the old sheet put under every field. None of them may come back. */
const OLD_WORDS = ['طريقة المطابقة', 'How it matches', 'يشمل أياً', 'يشمل الكل', 'لا يشمل', 'بدون قيمة', 'له قيمة', 'Includes any', 'Excludes', 'Has a value', 'Has no value'];

describe('the «المزيد من التصفية» sheet, simple by default (fix-filter)', () => {
  it('draws a field as its values only: no matching method, no operator list', () => {
    for (const lang of ['ar', 'en'] as const) {
      const html = draw('unitType', lang === 'ar' ? 'نوع الوحدة المفضل' : 'Preferred unit type', { op: 'any', values: ['فيلا'] }, UNIT_TYPES, lang);
      for (const word of OLD_WORDS) expect(html).not.toContain(word);
      expect(html).toContain('<h3');
      expect(html).toMatch(/aria-pressed="true"[^>]*>(?:<[^>]+>)*فيلا</);
      expect(html.match(/<button/g)?.length).toBe(UNIT_TYPES.length);
    }
  });

  it('offers «غير محدد» as one more value, chosen when the condition is "has no value"', () => {
    const html = draw('projects', 'المشاريع', { op: 'empty', values: [] }, PROJECTS);
    expect(html).toMatch(/aria-pressed="true"[^>]*>(?:<[^>]+>)*غير محدد \(9\)</);
    expect(html).not.toMatch(/data-sheet-note/);
    expect(chosenValues({ op: 'empty', values: [] }, 'projects')).toEqual([NOT_SET]);
    // A field that does not offer it keeps an older "has no value" as a named chip instead.
    expect(isPlainCondition({ op: 'empty', values: [] }, 'unitType')).toBe(false);
  });

  it('names an older condition plainly as its own chip with a ✕, and leaves the values unchosen', () => {
    const html = draw('unitType', 'نوع الوحدة المفضل', { op: 'none', values: ['فيلا'] }, UNIT_TYPES);
    expect(html).toContain('<span>ليس فيلا</span>');
    expect(html).toContain('aria-label="إزالة ليس فيلا"');
    expect(html).not.toMatch(/aria-pressed="true"/);
    const english = draw('unitType', 'Preferred unit type', { op: 'none', values: ['فيلا'] }, UNIT_TYPES, 'en');
    expect(english).toContain('<span>Not فيلا</span>');
    expect(english).toContain('aria-label="Remove Not فيلا"');
    // A field whose values are all gone still shows the condition, so it can be removed.
    expect(draw('city', 'المدينة المفضلة', { op: 'not_empty', values: [] }, [])).toContain('<span>أي قيمة مسجلة</span>');
    expect(draw('city', 'المدينة المفضلة', EMPTY_CONDITION, [])).toBe('');
  });

  it('names a picker once: the heading names its box, which shows only «الكل» until a value is chosen (FF-UI-1)', () => {
    const empty = draw('status', 'الحالة', EMPTY_CONDITION, STATUSES);
    // The field's name is drawn once, as the heading; the box's own label is for screen readers only.
    expect(empty.match(/>الحالة</g)?.length).toBe(2);
    expect(empty).toContain('standard-picker-trigger__label standard-picker-trigger__label--hidden">الحالة<');
    const heading = empty.match(/<h3 id="([^"]+)"[^>]*>الحالة<\/h3>/)?.[1];
    expect(heading).toBeTruthy();
    const valueId = empty.match(/<span id="([^"]+)" class="standard-picker-trigger__value/)?.[1];
    expect(empty).toContain(`aria-labelledby="${heading} ${valueId}"`);
    expect(empty).toMatch(/standard-picker-trigger__value--empty"><bdi>الكل<\/bdi>/);
    expect(empty).not.toContain('اختر');
    const chosen = draw('status', 'الحالة', { op: 'any', values: ['s0', 's1'] }, STATUSES);
    expect(chosen).toContain('<bdi>أضف قيمة أخرى</bdi>');
    expect(chosen).toContain('<span>حالة 1</span>');
    expect(chosen).toContain('aria-label="إزالة حالة 2"');
    const english = draw('status', 'Status', EMPTY_CONDITION, STATUSES, 'en');
    expect(english).toContain('<bdi>Any</bdi>');
    expect(english).not.toMatch(/Choose/);
  });

  it('offers to replace an older condition instead of claiming «الكل» under it (FF-UI-2)', () => {
    const older = draw('status', 'الحالة', { op: 'not_empty', values: [] }, STATUSES);
    expect(older).toContain('<span>أي قيمة مسجلة</span>');
    expect(older).toContain('<bdi>استبدال بقيمة</bdi>');
    expect(older).not.toContain('<bdi>الكل</bdi>');
    expect(draw('status', 'Status', { op: 'none', values: ['s0'] }, STATUSES, 'en')).toContain('<bdi>Replace with a value</bdi>');
    expect(pickerPlaceholder(true, 0, 'ar')).toBe('الكل');
    expect(pickerPlaceholder(true, 2, 'en')).toBe('Add another value');
    expect(pickerPlaceholder(false, 0, 'ar')).toBe('استبدال بقيمة');
  });

  it('keeps «غير محدد» and real values apart, and replaces an older condition when values are chosen', () => {
    expect(conditionFromChoice([], ['p1'])).toEqual({ op: 'any', values: ['p1'] });
    expect(conditionFromChoice(['p1'], ['p1', NOT_SET])).toEqual({ op: 'empty', values: [] });
    expect(conditionFromChoice([NOT_SET], [NOT_SET, 'p2'])).toEqual({ op: 'any', values: ['p2'] });
    expect(conditionFromChoice([NOT_SET], [])).toEqual(EMPTY_CONDITION);
    expect(conditionFromChoice(['p1'], [])).toEqual(EMPTY_CONDITION);
    // An older "excludes" chooses nothing in the chips; picking a value starts a plain "any of".
    expect(conditionFromChoice(chosenValues({ op: 'none', values: ['p1'] }, 'projects'), ['p2'])).toEqual({ op: 'any', values: ['p2'] });
  });

  it('says every condition in plain words in both languages', () => {
    const say = (c: FieldCondition, lang: 'ar' | 'en') => conditionWords(c, nameOf, lang);
    expect(say({ op: 'any', values: ['p1', 'p2'] }, 'ar')).toBe('مشروع أ، مشروع ب');
    expect(say({ op: 'any', values: ['p1', 'p2', 's0', 's1'] }, 'en')).toBe('مشروع أ, مشروع ب +2');
    expect(say({ op: 'none', values: ['p1'] }, 'ar')).toBe('ليس مشروع أ');
    expect(say({ op: 'none', values: ['p1'] }, 'en')).toBe('not مشروع أ');
    expect(say({ op: 'all', values: ['p1', 'p2'] }, 'ar')).toBe('كل من مشروع أ، مشروع ب');
    expect(say({ op: 'all', values: ['p1', 'p2'] }, 'en')).toBe('all of مشروع أ, مشروع ب');
    expect(say({ op: 'empty', values: [] }, 'ar')).toBe('غير محدد');
    expect(say({ op: 'empty', values: [] }, 'en')).toBe('not set');
    expect(say({ op: 'not_empty', values: [] }, 'ar')).toBe('أي قيمة مسجلة');
    expect(say({ op: 'not_empty', values: [] }, 'en')).toBe('any value set');
  });
});
