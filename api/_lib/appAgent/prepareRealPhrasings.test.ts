import { describe, expect, it } from 'vitest';
import { readBedrooms, readBudget, readWishes } from './prepare.js';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';

/**
 * Stage 3 (9 Dec 2026): phrasings from real old-CRM customer messages, where the search-first reading was wrong
 * before this fix. Shortened and masked: no names of customers, no numbers that identify anyone.
 */
const project = (id: string, name: string, city: string, district: string) => ({ id, name, city, district, readiness: null, handover: null, knowledge: {}, revision: '1' });
const projects = [
  project('p1', 'صفا 78', 'الرياض', 'النرجس'), project('p2', 'يمام 15', 'الرياض', 'الريان'),
  project('p3', 'بواني 80', 'الرياض', 'التعاون'), project('p4', 'صفا 52', 'الرياض', 'الصفا'),
  project('p5', 'صفا المكيمن', 'المدينة المنورة', 'جماء أم خالد'),
] as unknown as AgentContext['projects'];
const wish = (text: string) => readWishes(text, projects);

describe('search-first reading on real phrasings: budget', () => {
  it('reads spoken hundreds and halves after the million', () => {
    expect(readBudget('بحدود مليون وثلاث مية')).toBe(1_300_000);
    expect(readBudget('ميزانيتي 3 مليون ونص')).toBe(3_500_000);
    expect(readBudget('لا والله ميزانيتي مليون وثلاثمية واحتاج ٣ غرف')).toBe(1_300_000);
    expect(readBudget('شمال الرياض مع ميزانيه مليون واربعمية')).toBe(1_400_000);
    expect(readBudget('دور ارضي لايزيد سعره عن مليون 400 الدفع كاش')).toBe(1_400_000);
    expect(readBudget('ابحث عن تاون هاوس حدود مليون و٨ بالشمال')).toBe(1_800_000);
    expect(readBudget('عندي مليون و٩٠٠')).toBe(1_900_000); // three digits stay thousands
  });

  it('reads a bare number after the customer\'s own limit word as thousands, and a range as its upper end', () => {
    expect(readBudget('شقه المبلغ كاش معي ٧٠٠')).toBe(700_000);
    expect(readBudget('أقولك ميزانيتي ٨٠٠')).toBe(800_000);
    expect(readBudget('حياك ميزانيتي ٥٠٠-٧٥٠')).toBe(750_000);
    expect(readBudget('ميزانيتي من ٨٠٠ الف الى مليون')).toBe(1_000_000);
    expect(readBudget('عندي ٢٠٠ متر')).toBeNull(); // an area, not money
  });

  it('reads the words customers use for their limit', () => {
    expect(readBudget('حول ٣ مليون')).toBe(3_000_000);
    expect(readBudget('حول المليون بس على حسب المنتج')).toBe(1_000_000);
    expect(readBudget('حدي مليون ونص')).toBe(1_500_000);
    expect(readBudget('الشرق هل فيه فلل ميزاينه ٢ مليون')).toBe(2_000_000);
    expect(readBudget('الى ٥ مليون')).toBe(5_000_000);
    expect(readBudget('السعر ١٧٠٠ او اقل')).toBe(1_700_000);
    expect(readBudget('بالقدس دور أوشقة السعر ٨٠٠٠٠٠ ودون')).toBe(800_000);
    expect(readBudget('ابي فيلا في شمال الرياض بـ 500 ألف')).toBe(500_000);
  });

  it('reads the Arabic thousands comma and more limit words (held-out check)', () => {
    expect(readBudget('معايش الميزانية ١،٨٠٠،٠٠٠')).toBe(1_800_000);
    expect(readBudget('بين 150 و 200 سعر مايتعدا 800')).toBe(800_000);
    expect(readBudget('حد الشراء مليون ريال مساحه 90 فأعلى')).toBe(1_000_000);
    expect(readBudget('بس البنك معطيني ٦٠٠ الف')).toBe(600_000);
  });

  it('reads a message that is only an amount, but never a pasted code or a quoted price', () => {
    expect(readBudget('٢ مليون')).toBe(2_000_000);
    expect(readBudget('شقة مليون ريال')).toBe(1_000_000);
    expect(readBudget('912770')).toBeNull();
    expect(readBudget('او مليونين؟')).toBeNull();
    expect(readBudget('فيه وحدة ب ٤ مليون و ٢٠٠ الف')).toBeNull();
    expect(readBudget('الخصومات تصل إلى 416 ألف ريال للفيلا')).toBeNull();
    expect(readBudget('وفي دفعة 300 الف')).toBeNull();
  });
});

describe('search-first reading on real phrasings: rooms, type, place', () => {
  it('reads rooms written after the word and as said', () => {
    expect(readBedrooms('عدد الغرف ٣ واكبر مساحة ١١٦')).toBe(3);
    expect(readBedrooms('بدي اقل شي تلت غرف نوم')).toBe(3);
    expect(readBedrooms('المساحه الاجماليه ٢٨٠')).toBeNull();
    expect(readBedrooms('غرف النوم ٣ وايه المساحات المتاحه ؟')).toBe(3);
  });

  it('reads a project by the short name customers use', () => {
    const withSuffix = [...projects, project('p6', 'سديم 52 - النرجس', 'الرياض', 'النرجس'), project('p7', 'بن غاطي فانتوم (Binghatti Phantom)', 'دبي', '')] as unknown as AgentContext['projects'];
    expect(readWishes('مرحباً، أنا مهتم بالوحدة U-0000 (شقة) في مشروع سديم 52 . هل يمكنني معرفة المزيد', withSuffix).project_id).toBe('p6');
    expect(readWishes('any units left in Binghatti Phantom?', withSuffix).project_id).toBe('p7');
    expect(readWishes('سديم 521', withSuffix).project_id).toBeUndefined();
    expect(readWishes('عندكم صور لسديم 52؟', withSuffix).project_id).toBe('p6');
    const oneWord = [...projects, project('p8', 'جزيل', 'الرياض', ''), project('p9', 'مكانة', 'الرياض', '')] as unknown as AgentContext['projects'];
    expect(readWishes('شكرا جزيلا والله', oneWord).project_id).toBeUndefined();
    expect(readWishes('ولكن على مكانه وحجم الارض كأنه اغلى', oneWord).project_id).toBeUndefined();
    expect(readWishes('ابي تفاصيل مشروع مكانة', oneWord).project_id).toBe('p9');
    expect(readWishes('صفا إليت 86', [...projects, project('p10', 'صفا إليت', 'الرياض', '')] as unknown as AgentContext['projects']).project_id).toBeUndefined();
    expect(readBedrooms('أنواع الوحدات: شقة غرف النوم: 2 - 3 المساحة: 138')).toBeNull();
  });

  it('reads «دور» as the unit type only when it is one', () => {
    expect(wish('المهم دور ارضى').unit_type).toBe('دور');
    expect(wish('بس دور يكون محترم مو على شكل شقه').unit_type).toBe('دور');
    expect(wish('بدنا ادوار وليس تاون هاوس').unit_type).toBe('دور');
    expect(wish('الدور الثالث ٣ غرف نوم؟').unit_type).toBeUndefined();
    expect(wish('الفله كم مساحتها وكم دور').unit_type).toBeUndefined(); // «كم دور» asks how many floors
    expect(wish('ثلاث ادوار منفصله').unit_type).toBeUndefined();
  });

  it('skips a type the customer turns down, land in «ارض الواقع» and the sales office', () => {
    expect(wish('معليش مو تاون').unit_type).toBeUndefined();
    expect(wish('فيه صور للمشروع على ارض الواقع؟').unit_type).toBeUndefined();
    expect(wish('بإنتظاركم اليوم في مكتب جنوب الربوة').unit_type).toBeUndefined();
    expect(wish('مرحباً، أنا مهتم بالوحدة (شقة) في مشروع صفا 85').unit_type).toBe('شقة');
  });

  it('reads a city only when it is the wish', () => {
    expect(wish('هل لكم مشاريع خارج منطقه الرياض؟').city).toBeUndefined();
    expect(wish('المدينة: الرياض الحي: النرجس').city).toBe('riyadh');
    expect(wish('ابي شقة في المدينة المنورة').city).toBe('madinah');
  });

  it('reads a district as a word, not from a person\'s name, a project or another word', () => {
    expect(wish('احتاج لوكيشن الموقعين للفلل اخوي ريان').district).toBeUndefined();
    expect(wish('ابي شقة بالريان').district).toBe('الريان');
    expect(wish('ابي فيلا في حي ريان').district).toBe('الريان');
    expect(wish('أنا مهتم بالوحدة في مشروع صفا 85').district).toBeUndefined();
    expect(wish('المواصفات انه يكون فيلا').district).toBeUndefined();
    expect(wish('شكرا على تعاونكم').district).toBeUndefined();
    expect(wish('شرق الصفا الربوه').district).toBe('الصفا');
    expect(wish('ابغى دور في حي النرجس جنوب').district).toBe('النرجس');
  });
});
