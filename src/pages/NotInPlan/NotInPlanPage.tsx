import { PackageX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { moduleByKey } from '@/lib/modules/manifest';
import { getModuleState } from '@/lib/modules/state';
import { formatPlanDate } from '@/pages/Settings/Plan/WhatsInYourPlan';

export default function NotInPlanPage({ moduleKey = null }: { moduleKey?: string | null }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const definition = moduleKey ? moduleByKey(moduleKey) : undefined;
  const name = definition ? (isAr ? definition.name_ar : definition.name_en) : (isAr ? 'هذه الميزة' : 'This feature');
  const row = moduleKey ? getModuleState()?.find((module) => module.key === moduleKey) : undefined;
  const expired = row?.entitled && row.paid_until !== null && Date.parse(row.paid_until) <= Date.now();
  const title = expired && row.paid_until
    ? isAr
      ? `انتهى اشتراك شركتك في ${name} بتاريخ ${formatPlanDate(row.paid_until, true)}.`
      : `Your company's ${name} add-on ended on ${formatPlanDate(row.paid_until, false)}.`
    : isAr ? `لا تشمل باقة شركتك ${name}.` : `${name} isn't in your company's plan.`;
  return (
    <section dir={isAr ? 'rtl' : 'ltr'} className="py-8 font-tajawal text-charcoal sm:py-12">
      <div className="mx-auto max-w-lg rounded-2xl border border-chocolate/20 bg-white p-6 sm:p-8">
        <PackageX aria-hidden="true" className="mb-4 h-6 w-6 text-brand-copper" strokeWidth={2} />
        <h1 className="text-2xl font-bold leading-normal sm:text-[28px]">{title}</h1>
        <p className="mt-4 text-lg leading-8 text-chocolate">
          {expired
            ? isAr ? 'اطلب من مالك النظام في شركتك التواصل مع وصل لتجديدها.' : "Ask your company's system owner to contact Wassel to renew it."
            : isAr ? 'اطلب من مالك النظام في شركتك التواصل مع وصل لإضافتها.' : "Ask your company's system owner to contact Wassel to add it."}
        </p>
        <Link to="/" className="mt-6 inline-flex min-h-11 items-center justify-center rounded-xl bg-chocolate px-4 text-base font-bold text-cream">
          {isAr ? 'العودة إلى الرئيسية' : 'Back to home'}
        </Link>
      </div>
    </section>
  );
}
