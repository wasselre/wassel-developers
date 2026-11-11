import { useTranslation } from 'react-i18next';
import { EDITIONS } from '@/lib/modules/manifest';
import { useModules } from '@/lib/modules/useModules';
import type { ModuleRow } from '@/lib/modules/state';

export interface ModuleGroups {
  included: ModuleRow[];
  addOns: ModuleRow[];
  available: ModuleRow[];
}

const baseModules = new Set<string>(Object.values(EDITIONS).flatMap((edition) => edition.modules));

function currentEntitlement(row: ModuleRow, now: number): boolean {
  if (row.always_on) return true;
  return row.entitled && (row.paid_until === null || Date.parse(row.paid_until) > now);
}

export function groupModules(rows: readonly ModuleRow[], now = Date.now()): ModuleGroups {
  const groups: ModuleGroups = { included: [], addOns: [], available: [] };
  for (const row of rows) {
    if (!currentEntitlement(row, now)) {
      groups.available.push(row);
      continue;
    }
    const included = baseModules.has(row.key) && (row.always_on || row.source === 'edition' || row.source === 'grandfathered');
    groups[included ? 'included' : 'addOns'].push(row);
  }
  return groups;
}

export function formatPlanDate(value: string, isAr: boolean, now = Date.now()): string {
  const timeZone = 'Asia/Riyadh';
  const year = new Intl.DateTimeFormat('en-CA-u-nu-latn-ca-gregory', { timeZone, year: 'numeric' });
  const withYear = year.format(new Date(value)) !== year.format(now);
  return new Intl.DateTimeFormat(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB-u-nu-latn-ca-gregory', {
    timeZone,
    day: 'numeric',
    month: 'long',
    ...(withYear ? { year: 'numeric' as const } : {}),
  }).format(new Date(value));
}

const words = {
  en: {
    included: 'Included in your plan',
    addOns: 'Add-ons',
    available: 'Available to add',
    paidThrough: 'Paid through',
    noEnd: 'No end date',
    existing: 'Included (existing company)',
    ask: 'Ask Wassel to add it',
    loading: 'Loading your plan…',
    unavailable: 'Plan details could not be loaded. Your current access is unchanged; try again shortly.',
    allIncluded: 'Every available module is already in your plan.',
  },
  ar: {
    included: 'المشمول في باقتك',
    addOns: 'الإضافات',
    available: 'متاح للإضافة',
    paidThrough: 'مدفوع حتى',
    noEnd: 'بلا تاريخ انتهاء',
    existing: 'مشمولة (شركة قائمة)',
    ask: 'اطلب من وصل إضافتها',
    loading: 'جارٍ تحميل باقتك…',
    unavailable: 'تعذّر تحميل تفاصيل الباقة. لم يتغير وصولك الحالي؛ حاول مرة أخرى بعد قليل.',
    allIncluded: 'كل الوحدات المتاحة مشمولة في باقتك.',
  },
} as const;

export default function WhatsInYourPlan() {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const t = words[isAr ? 'ar' : 'en'];
  const { modules, loading } = useModules();

  if (!modules) {
    return (
      <div dir={isAr ? 'rtl' : 'ltr'} aria-busy={loading} className="px-4 py-6 font-tajawal sm:px-0">
        <p role="status" className="rounded-2xl border border-chocolate/20 bg-white p-6 text-lg leading-8 text-chocolate">
          {loading ? t.loading : t.unavailable}
        </p>
      </div>
    );
  }

  const groups = groupModules(modules);
  const section = (key: keyof ModuleGroups, title: string) => (
    <section aria-labelledby={`plan-${key}`} className="rounded-2xl border border-chocolate/20 bg-white p-4 sm:p-6">
      <h2 id={`plan-${key}`} className="text-xl font-bold leading-normal text-charcoal">{title}</h2>
      {groups[key].length === 0 ? (
        <p className="mt-4 text-base leading-7 text-chocolate">{t.allIncluded}</p>
      ) : (
        <ul className="mt-4 divide-y divide-chocolate/10">
          {groups[key].map((module) => (
            <li key={module.key} className="py-4 first:pt-0 last:pb-0">
              <h3 className="text-base font-bold leading-7 text-charcoal">{isAr ? module.name_ar : module.name_en}</h3>
              {key === 'addOns' && (
                <div className="mt-1 grid gap-1 text-sm leading-6 text-chocolate">
                  <p>
                    {module.paid_until
                      ? <>{t.paidThrough} <bdi>{formatPlanDate(module.paid_until, isAr)}</bdi></>
                      : t.noEnd}
                  </p>
                  {module.source === 'grandfathered' && <p>{t.existing}</p>}
                </div>
              )}
              {key === 'available' && <p className="mt-1 text-sm leading-6 text-chocolate">{t.ask}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="grid gap-6 px-4 py-6 font-tajawal sm:px-0">
      {section('included', t.included)}
      {section('addOns', t.addOns)}
      {section('available', t.available)}
    </div>
  );
}

export const planTab = {
  id: 'modules',
  label_en: "What's in your plan",
  label_ar: 'ما تشمله باقتك',
  Component: WhatsInYourPlan,
};
