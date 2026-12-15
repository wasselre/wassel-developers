import { number } from '@/components/ui/standard/format';
import type { StandardLanguage } from '@/components/ui/standard/language';

/** «وحدة واحدة»، «وحدتان»، «3 وحدات»، «11 وحدة»: the count agrees with its number. */
export function unitsAr(n: number): string {
  if (n === 1) return 'وحدة واحدة';
  if (n === 2) return 'وحدتان';
  const mod = n % 100;
  return mod >= 3 && mod <= 10 ? `${number(n)} وحدات` : `${number(n)} وحدة`;
}

/** Every word of the Projects & Inventory home, Arabic first; the old English strings are kept (PARITY B–F). */
const ar = {
  title: 'المشاريع والمخزون',
  subtitle: 'المشاريع والوحدات والعروض والحجوزات',
  refresh: 'تحديث',
  sections: 'أقسام المخزون',
  tabs: { overview: 'نظرة عامة', projects: 'المشاريع', units: 'الوحدات', partners: 'مخزون الشركاء', material: 'مواد المشاريع' },
  noAccess: 'لا توجد صلاحية لعرض هذا القسم.',
  loading: 'جارٍ تحميل المشاريع والوحدات…',
  backendDown: 'تعذّر الوصول إلى نظام المخزون الآن. السجلات المعروضة للاطلاع فقط، ولا يمكن حفظ حد الخصم أو تغيير الحجوزات والعروض حتى يعود. أعد المحاولة بعد قليل.',
  failed: 'تعذّر الوصول إلى نظام المخزون الآن، فلم تُحمَّل المشاريع والوحدات. لم يتغيّر شيء من بياناتك. أعد المحاولة بعد قليل.',
  // RV-SI-2: the server refused this role the inventory's figures. A refusal, never "cannot be reached"; the empty
  // state names the next step, and the note sits where Refresh would be, beside the held actions (BW-FA-2).
  refused: 'لا يتيح دورك عرض أرقام المخزون. اطلب من مديرك إضافة المشاريع والمخزون في الفريق والصلاحيات.',
  refusedNote: 'للاطلاع فقط: يغيّر موظفو المخزون الحجوزات والعروض',
  empty: 'ستظهر المشاريع ووحداتها هنا عند إضافتها.',
  emptyAdd: 'ابدأ بإضافة مشروع.',
  project: 'المشروع',
  projectFilter: 'تصفية المشروع',
  allProjects: 'جميع المشاريع',
  findProject: 'ابحث عن مشروع',
  // Overview
  attention: 'ما يحتاج متابعتك',
  expiring: 'الحجوزات التي تنتهي خلال 3 أيام',
  offers: 'عروض بانتظار الرد',
  noRecords: 'لا توجد سجلات',
  unit: 'الوحدة',
  openUnit: 'فتح الوحدة',
  openUnitOf: (unit: string) => `فتح الوحدة: ${unit}`,
  endsIn: (left: string) => `ينتهي ${left}`,
  validUntil: 'صالح حتى',
  expiresAt: 'ينتهي',
  unitsHeading: 'الوحدات',
  allUnits: 'عرض كل الوحدات',
  counters: 'أعداد الوحدات',
  totalUnits: 'إجمالي الوحدات',
  openForSale: 'متاحة للبيع',
  reserved: 'محجوزة',
  sold: 'مباعة',
  blocked: 'موقوفة',
  sellableValue: 'قيمة المخزون المتاح',
  valueNote: 'قيمة المخزون من أسعار القائمة للوحدات المتاحة وتحت العرض؛ ليست إيرادات مبيعات.',
  missingPrices: (n: number) => `${unitsAr(n)} دون سعر قائمة.`,
  unknownStatus: (n: number) => `${unitsAr(n)} ${n === 2 ? 'تحتاجان' : 'تحتاج'} مراجعة الحالة.`,
  comparison: 'مقارنة المشاريع',
  total: 'الإجمالي',
  salesProgress: 'تقدم المبيعات',
  projectUnits: 'الوحدات',
  unitsOf: (name: string) => `وحدات ${name}`,
  statusOf: (status: string, name: string) => `وحدات ${name}: ${status}`,
  discount: 'حد الخصم',
  discountLabel: 'حد الخصم دون اعتماد (%)',
  discountHint: 'نسبة من 0 إلى 100. الخصم الأعلى منها يحتاج اعتماداً.',
  discountInvalid: 'اكتب نسبة من 0 إلى 100، مثل 5 أو 2.5.',
  discountWaiting: 'يُتاح الحفظ حين يُحمَّل نظام المخزون.',
  discountFailed: 'لم يُحفظ حد الخصم. القيمة التي كتبتها ما زالت هنا.',
  save: 'حفظ',
  // Projects list
  projectsCount: 'المشاريع',
  addProject: 'إضافة مشروع',
  searchProjects: 'بحث المشاريع',
  searchPlaceholder: 'ابحث عن مشروع أو موقع',
  views: { all: 'كل المشاريع', open: 'متاح للبيع' },
  city: 'المدينة',
  allCities: 'كل المدن',
  construction: 'الإنشاء',
  allStages: 'كل مراحل الإنشاء',
  moreFilters: 'المزيد من التصفية',
  cityChip: (city: string) => `المدينة: ${city}`,
  projectChip: (name: string) => `المشروع: ${name}`,
  location: 'الموقع',
  handover: 'التسليم',
  progress: 'تقدم الإنشاء',
  unitStatuses: 'حالة الوحدات',
  unitsCount: (n: number) => unitsAr(n),
  noProjects: 'ستظهر المشاريع هنا عند إضافتها.',
  noMatch: 'لا توجد مشاريع مطابقة.',
  // Project page
  back: 'العودة للمشاريع',
  backOverview: 'العودة إلى نظرة عامة',
  edit: 'تعديل المشروع',
  projectSections: 'أقسام المشروع',
  projectTabs: { overview: 'نظرة عامة', units: 'الوحدات', files: 'الملفات', marketing: 'التسويق' },
  progressPercent: 'التقدم (%)',
  expectedHandover: 'التسليم المتوقع',
  amenities: 'المرافق',
  openLocation: 'فتح الموقع',
  summary: 'ملخص المخزون',
  // Units
  addUnit: 'إضافة وحدة',
};

type InventoryText = typeof ar;

const en: InventoryText = {
  title: 'Projects & Inventory',
  subtitle: 'Projects, units, offers and reservations',
  refresh: 'Refresh',
  sections: 'Inventory sections',
  tabs: { overview: 'Overview', projects: 'Projects', units: 'Units', partners: 'Partner inventory', material: 'Project material' },
  noAccess: 'You do not have access to this section.',
  loading: 'Loading projects and units…',
  backendDown: 'The inventory system cannot be reached right now. The records shown are view-only, and the discount threshold, reservations and offers cannot be changed until it is back. Try again in a moment.',
  failed: 'The inventory system cannot be reached right now, so projects and units did not load. None of your data changed. Try again in a moment.',
  refused: 'Your role does not include viewing the inventory figures. Ask your manager to add Projects & Inventory in Team & Access.',
  refusedNote: 'View only: reservations and offers are changed by inventory staff',
  empty: 'Projects and their units will appear here once they are added.',
  emptyAdd: 'Start by adding a project.',
  project: 'Project',
  projectFilter: 'Project filter',
  allProjects: 'All projects',
  findProject: 'Find a project',
  attention: 'Needs your follow-up',
  expiring: 'Reservations expiring within 3 days',
  offers: 'Offers awaiting response',
  noRecords: 'No records',
  unit: 'Unit',
  openUnit: 'Open unit',
  openUnitOf: (unit: string) => `Open unit: ${unit}`,
  endsIn: (left: string) => `Ends ${left}`,
  validUntil: 'Valid until',
  expiresAt: 'Ends',
  unitsHeading: 'Units',
  allUnits: 'Show all units',
  counters: 'Unit counts',
  totalUnits: 'Total units',
  openForSale: 'Open for sale',
  reserved: 'Reserved',
  sold: 'Sold',
  blocked: 'Blocked',
  sellableValue: 'Sellable inventory value',
  valueNote: 'Inventory value uses list prices of Available and Under Offer units; it is not sales revenue.',
  missingPrices: (n: number) => (n === 1 ? '1 unit has no list price.' : `${n} units have no list price.`),
  unknownStatus: (n: number) => (n === 1 ? '1 unit needs status review.' : `${n} units need status review.`),
  comparison: 'Project comparison',
  total: 'Total',
  salesProgress: 'Sales progress',
  projectUnits: 'Units',
  unitsOf: (name: string) => `Units of ${name}`,
  statusOf: (status: string, name: string) => `${name} units: ${status}`,
  discount: 'Discount threshold',
  discountLabel: 'Discount approval threshold (%)',
  discountHint: 'A percentage from 0 to 100. A larger discount needs approval.',
  discountInvalid: 'Type a percentage from 0 to 100, such as 5 or 2.5.',
  discountWaiting: 'Saving opens once the inventory system has loaded.',
  discountFailed: 'The discount threshold was not saved. What you typed is still here.',
  save: 'Save',
  projectsCount: 'Projects',
  addProject: 'Add Project',
  searchProjects: 'Search projects',
  searchPlaceholder: 'Search project or location',
  views: { all: 'All projects', open: 'Open for sale' },
  city: 'City',
  allCities: 'All cities',
  construction: 'Construction',
  allStages: 'All construction stages',
  moreFilters: 'More filters',
  cityChip: (city: string) => `City: ${city}`,
  projectChip: (name: string) => `Project: ${name}`,
  location: 'Location',
  handover: 'Handover',
  progress: 'Construction progress',
  unitStatuses: 'Unit statuses',
  unitsCount: (n: number) => (n === 1 ? '1 unit' : `${number(n)} units`),
  noProjects: 'Projects will appear here once they are added.',
  noMatch: 'No matching projects.',
  back: 'Back to projects',
  backOverview: 'Back to overview',
  edit: 'Edit Project',
  projectSections: 'Project sections',
  projectTabs: { overview: 'Overview', units: 'Units', files: 'Files', marketing: 'Marketing' },
  progressPercent: 'Progress (%)',
  expectedHandover: 'Expected handover',
  amenities: 'Amenities',
  openLocation: 'Open location',
  summary: 'Inventory summary',
  addUnit: 'Add Unit',
};

export function inventoryText(language: StandardLanguage): InventoryText {
  return language === 'ar' ? ar : en;
}

/** «بعد 5 ساعات» / "in 5 hours": how long a reservation has left, in whole hours under two days, else days. */
export function timeLeft(milliseconds: number, language: StandardLanguage): string {
  const hours = Math.max(1, Math.floor(milliseconds / 3_600_000));
  if (hours < 48) {
    if (language === 'en') return `in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
    if (hours === 1) return 'بعد ساعة';
    if (hours === 2) return 'بعد ساعتين';
    return `بعد ${hours} ${hours <= 10 ? 'ساعات' : 'ساعة'}`;
  }
  const days = Math.floor(hours / 24);
  if (language === 'en') return `in ${days} days`;
  if (days === 2) return 'بعد يومين';
  return `بعد ${days} ${days <= 10 ? 'أيام' : 'يوماً'}`;
}
