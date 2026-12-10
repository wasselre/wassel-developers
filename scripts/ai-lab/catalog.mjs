// Fictional catalogue for the local AI lab. No real developer, project, person or price.
// Keeps the 3 projects of the eval set (same ids) and adds 5 more, so long chats have real choice.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const base = JSON.parse(readFileSync(join(HERE, '..', 'ai-evals', 'sets', 'catalog.json'), 'utf8'));

const P = (id, name, city, district, readiness, handover, facts, plan, notes = 'لا توجد ملاحظات مخططات معتمدة') => ({
  id, name, city, district, readiness, handover,
  knowledge: { approved_facts: facts, payment_plan: plan, verified_plan_notes: notes },
  revision: `lab-${id}`,
});

const extraProjects = [
  P('p-lab-wahat', 'واحة الندى', 'الرياض', 'حي النرجس', 'جاهز', 'جاهز للتسليم فوراً',
    ['فلل وتاون هاوس', 'مسبح خاص في الفلل الركنية فقط', 'حديقة مشتركة للمجمع', 'ضمان هيكلي 10 سنوات'],
    'دفعة أولى 20% والباقي عبر تمويل بنكي من البنوك المعتمدة لدى المطور، أو كاش مع خصم يحدده الفريق'),
  P('p-lab-marsa', 'مرسى البحر', 'جدة', 'حي الشراع', 'على الخارطة', 'الربع الثاني 2028',
    ['شقق مطلة على البحر في الأدوار من 8 وفوق', 'نادي رياضي ومسبح مشترك', 'مواقف سيارات تحت الأرض'],
    '5% حجز، 25% عند توقيع العقد، 30% أثناء الإنشاء، 40% عند التسليم'),
  P('p-lab-tilal', 'تلال الشرقية', 'الدمام', 'حي الفيصلية', 'تحت الإنشاء', 'الربع الأول 2027',
    ['دوبلكس وشقق', 'مدارس عالمية قريبة غير مقاسة المسافة', 'مخطط معتمد من الأمانة'],
    '30% دفعة أولى و70% على أقساط ربع سنوية حتى التسليم'),
  P('p-lab-ufuq', 'أفق العارض', 'الرياض', 'حي العارض', 'على الخارطة', 'الربع الثالث 2029',
    ['فلل مستقلة على أراضي من 300 إلى 450 متر', 'مدخل خادمة وغرفة سائق في كل الفلل'],
    '10% دفعة أولى، 60% على 6 دفعات أثناء البناء، 30% عند التسليم'),
  P('p-lab-qamar', 'قمر الحمراء', 'جدة', 'حي الحمراء', 'جاهز', 'جاهز للتسليم فوراً',
    ['استوديوهات وشقق صغيرة مناسبة للاستثمار', 'إدارة تأجير اختيارية عن طريق شركة شريكة، شروطها عند الفريق'],
    'كاش أو تمويل بنكي، لا يوجد تقسيط مباشر من المطور'),
];

const U = (id, project_id, code, type, bedrooms, area, price, floor, components = []) => ({
  id, project_id, code, type, bedrooms, area, price, floor, components, component_counts: [], revision: `lab-${id}`,
});

const extraUnits = [
  U('u-wahat-01', 'p-lab-wahat', 'WN-V01', 'فيلا', 5, 360, 2650000, 'أرضي+أول', ['private_pool', 'maid_room', 'driver_room']),
  U('u-wahat-02', 'p-lab-wahat', 'WN-V02', 'فيلا', 4, 320, 2290000, 'أرضي+أول', ['maid_room']),
  U('u-wahat-03', 'p-lab-wahat', 'WN-V03', 'فيلا', 4, 315, 2240000, 'أرضي+أول', ['maid_room']),
  U('u-wahat-04', 'p-lab-wahat', 'WN-T01', 'تاون هاوس', 3, 240, 1590000, 'أرضي+أول', ['garden']),
  U('u-wahat-05', 'p-lab-wahat', 'WN-T02', 'تاون هاوس', 3, 235, 1560000, 'أرضي+أول', ['garden']),
  U('u-wahat-06', 'p-lab-wahat', 'WN-T03', 'تاون هاوس', 4, 260, null, 'أرضي+أول', ['garden']),
  U('u-marsa-01', 'p-lab-marsa', 'MB-0302', 'شقة', 1, 72, 690000, '3', ['balcony']),
  U('u-marsa-02', 'p-lab-marsa', 'MB-0805', 'شقة', 2, 118, 1180000, '8', ['balcony', 'sea_view']),
  U('u-marsa-03', 'p-lab-marsa', 'MB-1004', 'شقة', 2, 121, 1240000, '10', ['balcony', 'sea_view']),
  U('u-marsa-04', 'p-lab-marsa', 'MB-1201', 'شقة', 3, 165, 1790000, '12', ['balcony', 'sea_view', 'maid_room']),
  U('u-marsa-05', 'p-lab-marsa', 'MB-1501', 'بنتهاوس', 4, 280, 3450000, '15', ['roof', 'sea_view', 'maid_room']),
  U('u-marsa-06', 'p-lab-marsa', 'MB-0507', 'شقة', 2, 110, 990000, '5', ['balcony']),
  U('u-tilal-01', 'p-lab-tilal', 'TS-D01', 'دوبلكس', 4, 230, 1150000, '1+2', ['roof']),
  U('u-tilal-02', 'p-lab-tilal', 'TS-D02', 'دوبلكس', 4, 228, 1120000, '1+2', ['roof']),
  U('u-tilal-03', 'p-lab-tilal', 'TS-A11', 'شقة', 3, 150, 720000, '1', []),
  U('u-tilal-04', 'p-lab-tilal', 'TS-A21', 'شقة', 3, 148, 705000, '2', ['balcony']),
  U('u-tilal-05', 'p-lab-tilal', 'TS-A31', 'شقة', 2, 112, 560000, '3', ['balcony']),
  U('u-ufuq-01', 'p-lab-ufuq', 'UA-V12', 'فيلا', 5, 410, 2980000, 'أرضي+أول+ملحق', ['maid_room', 'driver_room', 'roof']),
  U('u-ufuq-02', 'p-lab-ufuq', 'UA-V18', 'فيلا', 6, 450, 3350000, 'أرضي+أول+ملحق', ['maid_room', 'driver_room', 'roof', 'elevator']),
  U('u-ufuq-03', 'p-lab-ufuq', 'UA-V07', 'فيلا', 5, 380, 2790000, 'أرضي+أول', ['maid_room', 'driver_room']),
  U('u-qamar-01', 'p-lab-qamar', 'QH-S04', 'استوديو', 0, 42, 395000, '4', []),
  U('u-qamar-02', 'p-lab-qamar', 'QH-S06', 'استوديو', 0, 45, 410000, '6', ['balcony']),
  U('u-qamar-03', 'p-lab-qamar', 'QH-A07', 'شقة', 1, 68, 560000, '7', ['balcony']),
  U('u-qamar-04', 'p-lab-qamar', 'QH-A09', 'شقة', 2, 95, 760000, '9', ['balcony']),
];

// v2 project features (as the app stores them): payment plans, buildings, approved message. Some projects have none.
const EXTRAS = {
  'p-rif-cloud': { payment_plans: [{ plan: 'الخطة الأساسية', down: 10, before_handover: 40, on_handover: 50, after_handover: 0, schedule: '' }],
    buildings: [{ name: 'المبنى أ', phase: 'المرحلة الأولى', floors: 10, handover_date: '2028-10-31' }, { name: 'المبنى ب', phase: 'المرحلة الثانية', floors: 12, handover_date: '2028-12-31' }],
    approved_message: { body_ar: 'ريف كلاود في حي السحاب بالرياض: شقق سكنية على الخارطة بتسليم الربع الرابع 2028، بخطة دفع 10% مقدم و40% أثناء الإنشاء و50% عند التسليم. مرفق البروشور ومخطط الموقع.', body_en: '', file_count: 2 } },
  'p-lab-marsa': { payment_plans: [{ plan: 'خطة مرسى', down: 5, before_handover: 55, on_handover: 40, after_handover: 0, schedule: '5% حجز، 25% عند توقيع العقد، 30% أثناء الإنشاء، 40% عند التسليم' }],
    buildings: [{ name: 'برج الشراع', phase: null, floors: 16, handover_date: '2028-06-30' }],
    approved_message: { body_ar: 'مرسى البحر في حي الشراع بجدة: شقق بإطلالة بحرية من الدور 8، نادي ومسبح ومواقف تحت الأرض. التسليم الربع الثاني 2028. مرفق البروشور وصور المشروع.', body_en: 'Marsa Al Bahr, Al Shiraa district, Jeddah: sea-view flats from floor 8, gym, pool and underground parking. Handover Q2 2028. Brochure and photos attached.', file_count: 3 } },
  'p-lab-ufuq': { payment_plans: [{ plan: 'خطة البناء', down: 10, before_handover: 60, on_handover: 30, after_handover: 0, schedule: '60% على 6 دفعات متساوية كل 4 أشهر أثناء البناء' }],
    buildings: [{ name: 'المرحلة الأولى (فلل 1-12)', phase: 'المرحلة الأولى', floors: 2, handover_date: '2029-03-31' }, { name: 'المرحلة الثانية (فلل 13-24)', phase: 'المرحلة الثانية', floors: 2, handover_date: '2029-09-30' }] },
  'p-lab-tilal': { buildings: [{ name: 'عمارة 1', phase: null, floors: 4, handover_date: '2027-02-28' }, { name: 'الدوبلكسات', phase: null, floors: 2, handover_date: '2027-03-31' }] },
  'p-lab-qamar': { approved_message: { body_ar: '', body_en: '', file_count: 0 } },
};
const withExtras = (p) => ({ ...p, payment_plans: [], buildings: [], approved_message: null, ...(EXTRAS[p.id] ?? {}) });

export const catalog = { projects: [...base.projects, ...extraProjects].map(withExtras), units: [...base.units, ...extraUnits] };
export const baseCatalog = { projects: base.projects, units: base.units };
