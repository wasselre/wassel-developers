import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { moduleByKey } from '@/lib/modules/manifest';
import { loadModules, useModules } from '@/lib/modules/useModules';
import type { ModuleRow } from '@/lib/modules/state';

export interface ModuleGroups {
  included: ModuleRow[];
  addOns: ModuleRow[];
  available: ModuleRow[];
  pilot: ModuleRow[];
}

function currentEntitlement(row: ModuleRow, now: number): boolean {
  if (row.always_on) return true;
  return row.entitled && (row.paid_until === null || Date.parse(row.paid_until) > now);
}

export function groupModules(rows: readonly ModuleRow[], now = Date.now()): ModuleGroups {
  const groups: ModuleGroups = { included: [], addOns: [], available: [], pilot: [] };
  for (const row of rows) {
    const definition = moduleByKey(row.key);
    if (!definition || definition.alwaysOn || definition.sale === 'not_built') continue;
    const expired = row.entitled && row.paid_until !== null && Date.parse(row.paid_until) <= now;
    if (expired || (currentEntitlement(row, now) && definition.sale === 'addon')) {
      groups.addOns.push(row);
    } else if (currentEntitlement(row, now)) {
      groups.included.push(row);
    } else if (definition.sale === 'addon') {
      groups.available.push(row);
    } else if (definition.sale === 'pilot') {
      groups.pilot.push(row);
    }
  }
  return groups;
}

/**
 * paid_until is the first instant NOT covered (a date-only purchase "through 31 December" is stored
 * as midnight Riyadh at the end of that day), so the day shown is the last covered day.
 */
export function formatPlanDate(value: string, isAr: boolean, now = Date.now()): string {
  const timeZone = 'Asia/Riyadh';
  const lastCovered = new Date(Date.parse(value) - 1);
  const year = new Intl.DateTimeFormat('en-CA-u-nu-latn-ca-gregory', { timeZone, year: 'numeric' });
  const withYear = year.format(lastCovered) !== year.format(now);
  return new Intl.DateTimeFormat(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB-u-nu-latn-ca-gregory', {
    timeZone,
    day: 'numeric',
    month: 'long',
    ...(withYear ? { year: 'numeric' as const } : {}),
  }).format(lastCovered);
}

const words = {
  en: {
    included: 'Included in your plan',
    addOns: 'Add-ons',
    available: 'Available to add',
    paidThrough: 'Paid through',
    noEnd: 'No end date',
    existing: 'Included for existing companies',
    ask: 'Ask Wassel to add it',
    needsLine: 'Needs a WhatsApp line',
    switchedOff: 'Switched off by your company',
    pilot: 'Coming after a pilot',
    loading: 'Loading your plan…',
    unavailable: 'Plan details could not be loaded. Your current access is unchanged.',
    retry: 'Try again',
    nothingIncluded: 'Nothing is included yet; ask Wassel to set up your plan.',
    noAddOns: 'No add-ons yet.',
    allIncluded: 'Every add-on is already in your plan.',
    ended: 'Ended on',
    renew: 'ask Wassel to renew',
  },
  ar: {
    included: 'المشمول في باقتك',
    addOns: 'الإضافات',
    available: 'متاح للإضافة',
    paidThrough: 'مدفوع حتى',
    noEnd: 'بلا تاريخ انتهاء',
    existing: 'مشمولة للشركات الحالية',
    ask: 'اطلب من وصل إضافتها',
    needsLine: 'تحتاج خط واتساب',
    switchedOff: 'أوقفتها شركتك',
    pilot: 'قادمة بعد تجربة أولية',
    loading: 'جارٍ تحميل باقتك…',
    unavailable: 'تعذّر تحميل تفاصيل الباقة. لم يتغير وصولك الحالي.',
    retry: 'إعادة المحاولة',
    nothingIncluded: 'لا شيء مشمول بعد؛ اطلب من وصل إعداد باقتك.',
    noAddOns: 'لا توجد إضافات بعد.',
    allIncluded: 'كل الإضافات المتاحة مشمولة في باقتك.',
    ended: 'انتهت في',
    renew: 'اطلب من وصل تجديدها',
  },
} as const;

type SectionKey = 'included' | 'addOns' | 'available';

export default function WhatsInYourPlan() {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const t = words[isAr ? 'ar' : 'en'];
  const { modules, loading, error } = useModules();

  useEffect(() => { void loadModules(); }, []);

  const hasRows = (modules?.length ?? 0) > 0;
  const failureBanner = (
    <div role="alert" className="rounded-2xl border border-chocolate/20 bg-[#F6DED8] p-4 text-[#8E2F22]">
      <p className="text-base leading-7">{t.unavailable}</p>
      <button type="button" onClick={() => { void loadModules(true); }} className="mt-3 inline-flex min-h-11 items-center justify-center rounded-xl bg-chocolate px-4 text-base font-bold text-cream">
        {t.retry}
      </button>
    </div>
  );

  if (!hasRows && loading) {
    return (
      <div dir={isAr ? 'rtl' : 'ltr'} aria-busy="true" role="status" aria-label={t.loading} className="grid gap-6 px-4 py-6 font-tajawal sm:px-0">
        <span className="sr-only">{t.loading}</span>
        {[0, 1, 2].map((card) => <span key={card} aria-hidden="true" className="block h-24 animate-pulse rounded-2xl bg-sand" />)}
      </div>
    );
  }
  if (!hasRows && error) {
    return <div dir={isAr ? 'rtl' : 'ltr'} className="px-4 py-6 font-tajawal sm:px-0">{failureBanner}</div>;
  }

  const groups = groupModules(modules ?? []);
  const hasGrandfathered = [...groups.included, ...groups.addOns].some((module) => module.source === 'grandfathered');
  const needsWhatsApp = (module: ModuleRow) => {
    const requirements = moduleByKey(module.key)?.requires ?? [];
    return requirements.length > 0 && !requirements.some((key) => {
      const required = modules?.find((candidate) => candidate.key === key);
      return required && currentEntitlement(required, Date.now());
    });
  };
  const empty: Record<SectionKey, string> = {
    included: t.nothingIncluded,
    addOns: t.noAddOns,
    available: t.allIncluded,
  };
  const section = (key: SectionKey, title: string) => (
    <section aria-labelledby={`plan-${key}`} className="rounded-2xl border border-chocolate/20 bg-white p-4 sm:p-6">
      <h2 id={`plan-${key}`} className="text-xl font-bold leading-normal text-charcoal">{title}</h2>
      {groups[key].length === 0 ? (
        <p className="mt-4 text-base leading-7 text-chocolate">{empty[key]}</p>
      ) : (
        <ul className="mt-4 divide-y divide-chocolate/10">
          {groups[key].map((module) => {
            const definition = moduleByKey(module.key);
            const expired = module.entitled && module.paid_until !== null && Date.parse(module.paid_until) <= Date.now();
            return (
              <li key={module.key} className="py-4 first:pt-0 last:pb-0">
                <h3 className="text-base font-bold leading-7 text-charcoal">{isAr ? definition?.name_ar : definition?.name_en}</h3>
                {key === 'addOns' && (
                  <p className="mt-1 text-base leading-7 text-chocolate">
                    {expired && module.paid_until ? (
                      <>{t.ended} <bdi>{formatPlanDate(module.paid_until, isAr)}</bdi> — {t.renew}</>
                    ) : module.paid_until ? (
                      <>{t.paidThrough} <bdi>{formatPlanDate(module.paid_until, isAr)}</bdi></>
                    ) : t.noEnd}
                  </p>
                )}
                {key === 'available' && <p className="mt-1 text-base leading-7 text-chocolate">{t.ask}</p>}
                {module.kind === 'workspace' && !module.on && currentEntitlement(module, Date.now()) && (
                  <p className="mt-1 text-base leading-7 text-chocolate">{t.switchedOff}</p>
                )}
                {needsWhatsApp(module) && <p className="mt-1 text-base leading-7 text-chocolate">{t.needsLine}</p>}
              </li>
            );
          })}
        </ul>
      )}
      {key === 'available' && groups.pilot.length > 0 && (
        <div className="mt-4 border-t border-chocolate/10 pt-4">
          <p className="text-base leading-7 text-chocolate">{t.pilot}</p>
          <ul className="mt-2 grid gap-2 text-base leading-7 text-charcoal">
            {groups.pilot.map((module) => {
              const definition = moduleByKey(module.key);
              return <li key={module.key}>{isAr ? definition?.name_ar : definition?.name_en}</li>;
            })}
          </ul>
        </div>
      )}
    </section>
  );

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} aria-busy={loading} className="grid gap-6 px-4 py-6 font-tajawal sm:px-0">
      {error && failureBanner}
      {hasGrandfathered && <p className="text-base leading-7 text-chocolate">{t.existing}</p>}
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
